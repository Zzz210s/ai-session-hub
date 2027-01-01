/**
 * DSH 工作区清单与项目 slug 编码(从 scan/dsh.ts 拆出)。
 *
 * cwd 的权威来源是 `~/.dsh/storages/workspace.json`:
 *   - 旧版:`tables.workspaces[id].path`
 *   - 新版:`tables.workspaces[id].defaultEnvironmentId` → `tables.environments[envId].resources[].path`
 * 会话目录名是路径的**有损**编码(分隔符与连字符都写成 `-`),反解会让
 * `deepseek-harness` 变成 `deepseek/harness`。所以先按编码后的 slug 精确匹配清单,
 * 匹配不到才退回 decodeSlug + 默认工作区。
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface WorkspaceInfo {
	archived: Set<string>;
	pinned: Set<string>;
	/** 默认工作区路径(decodeSlug 失败时的 cwd 兜底) */
	defaultPath?: string;
	/** DSH 编码后的项目 slug -> 权威工作区路径 */
	paths: Map<string, string>;
}

interface WorkspaceEntry {
	path?: unknown;
	defaultEnvironmentId?: unknown;
}

interface EnvironmentEntry {
	resources?: unknown;
}

interface DshWorkspaceFile {
	global?: { archivedSessionIds?: unknown; pinnedSessionIds?: unknown; defaultWorkspaceId?: unknown };
	tables?: {
		workspaces?: Record<string, WorkspaceEntry>;
		environments?: Record<string, EnvironmentEntry>;
	};
}

function idList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** 从工作区条目解析路径:优先显式 path,否则取默认环境里第一个目录资源 */
function workspacePath(ws: WorkspaceEntry | undefined, environments: Record<string, EnvironmentEntry>): string | undefined {
	if (typeof ws?.path === "string" && ws.path.length > 0) return ws.path;
	const envId = typeof ws?.defaultEnvironmentId === "string" ? ws.defaultEnvironmentId : undefined;
	if (!envId) return undefined;
	const resources = environments[envId]?.resources;
	if (!Array.isArray(resources)) return undefined;
	let fallback: string | undefined;
	for (const raw of resources) {
		if (!raw || typeof raw !== "object") continue;
		const res = raw as { kind?: unknown; path?: unknown };
		if (typeof res.path !== "string" || res.path.length === 0) continue;
		if (res.kind === "dir") return res.path;
		if (!fallback) fallback = res.path;
	}
	return fallback;
}

/**
 * 按 DSH 规则把工作区路径编码成会话目录名:
 * 连续的路径分隔符(`:` `\` `/`)折叠成一个 `-`(如 `C:\Users` -> `C-Users`),
 * 路径自带的连字符保持原样,整串再包一层 `--`。
 * 例:`C:\Users\<user>\deepseek-harness\ws` -> `--C-Users-<user>-deepseek-harness-ws--`
 */
export function encodeSlug(path: string): string | undefined {
	const trimmed = path.trim();
	if (trimmed.length === 0) return undefined;
	return `--${trimmed.replace(/[:\\/]+/g, "-")}--`;
}

export async function readWorkspace(home: string): Promise<WorkspaceInfo> {
	try {
		const raw = JSON.parse(await readFile(join(home, "storages", "workspace.json"), "utf8")) as DshWorkspaceFile;
		const workspaces = raw.tables?.workspaces ?? {};
		const environments = raw.tables?.environments ?? {};
		const paths = new Map<string, string>();
		for (const ws of Object.values(workspaces)) {
			const resolved = workspacePath(ws, environments);
			if (!resolved) continue;
			const slug = encodeSlug(resolved);
			if (!slug) continue;
			// 编码有损:`C:\proj\a-b` 与 `C:\proj\a\b` 折叠成同一个 slug。
			// 碰撞时保留先出现的工作区(JSON 键序稳定),不覆盖 —— 否则会话会挂到错误的项目路径。
			if (paths.has(slug)) continue;
			paths.set(slug, resolved);
		}
		const wsId = typeof raw.global?.defaultWorkspaceId === "string" ? raw.global.defaultWorkspaceId : undefined;
		const defaultPath = wsId ? workspacePath(workspaces[wsId], environments) : undefined;
		return {
			archived: new Set(idList(raw.global?.archivedSessionIds)),
			pinned: new Set(idList(raw.global?.pinnedSessionIds)),
			defaultPath,
			paths,
		};
	} catch {
		return { archived: new Set(), pinned: new Set(), paths: new Map() };
	}
}
