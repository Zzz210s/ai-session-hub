/**
 * DeepSeek Harness(DSH)会话采集:$DSH_HOME(默认 ~/.dsh)下的元数据。
 *
 * 来源(全部只读;正文只拿前缀解首条消息与消息条数,见 gui-content.ts):
 *   storages/session_projcache/sessions/<id>.json   标题、lastPromptAt
 *   storages/workspace.json                          归档/置顶清单、各工作区路径(逐 slug 匹配 cwd)
 *   sessions/<项目slug>/<id>/session.v4.jsonl.zstd   存在性、大小、mtime
 */

import { existsSync } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SessionRecord } from "../model.ts";
import { readWorkspace } from "./dsh-workspace.ts";
import { entryKind } from "./entries.ts";
import { dshSessionContent } from "./gui-content.ts";
import { toSnippet } from "./io.ts";

/** 正文只读前 8MB(覆盖本机最大会话);被截断时不报消息条数,免得给出偏小的数字 */
const DSH_CONTENT_BYTES = 8 * 1024 * 1024;

async function readPrefix(path: string, limit: number): Promise<Buffer> {
	const handle = await open(path, "r");
	try {
		const { size } = await handle.stat();
		const buf = Buffer.alloc(Math.min(size, limit));
		if (buf.length > 0) await handle.read(buf, 0, buf.length, 0);
		return buf;
	} finally {
		await handle.close();
	}
}

export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
	const explicit = (env.DSH_HOME ?? "").trim();
	return explicit.length > 0 ? explicit : join(homedir(), ".dsh");
}

/**
 * DSH 的项目 slug:Windows `--C-Users-<user>-Documents-demo--` -> `C:\Users\<user>\Documents\demo`;
 * 无盘符 POSIX 项目目录 `---private-tmp-demo--` -> `/private/tmp/demo`。
 */
export function decodeSlug(slug: string): string | undefined {
	if (!slug.startsWith("--") || !slug.endsWith("--")) return undefined;
	const inner = slug.slice(2, -2);
	if (inner.length === 0) return undefined;
	const parts = inner.split("-");
	// 首段是单字母盘符 → Windows
	if (parts[0].length === 1) return `${parts[0]}:\\${parts.slice(1).join("\\")}`;
	// 其余按 POSIX 绝对路径还原(路径里真含 - 时会失真,与 pi 的 slug 同限制)
	const rest = inner.startsWith("-") ? inner.slice(1) : inner;
	return `/${rest.split("-").join("/")}`;
}

/** 合法时间戳(毫秒);坏数据返回 undefined,交给文件 mtime 兜底 */
function validTime(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

interface DshMeta {
	title?: string;
	lastPromptAt?: number;
}

function readMeta(json: unknown): DshMeta | undefined {
	const rows = (json as { record?: { rows?: Record<string, { val?: unknown }> } })?.record?.rows;
	if (!rows) return undefined;
	const rawTitle = rows.title?.val;
	const listMeta = rows.sessionListMetadata?.val as { lastPromptAt?: unknown } | undefined;
	// 坏数据只丢该字段,不丢整条会话
	return {
		title: typeof rawTitle === "string" ? rawTitle.trim() : undefined,
		lastPromptAt: validTime(listMeta?.lastPromptAt),
	};
}

export async function scanDshSessions(home: string = dshHome()): Promise<SessionRecord[]> {
	const metaDir = join(home, "storages", "session_projcache", "sessions");
	const sessionsRoot = join(home, "sessions");
	if (!existsSync(metaDir)) return [];
	const { archived, pinned, defaultPath, paths } = await readWorkspace(home);

	// 1) 元数据:每文件一条会话
	const metas = new Map<string, { file: string; meta: DshMeta }>();
	let names: string[] = [];
	try {
		names = await readdir(metaDir);
	} catch {
		return [];
	}
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const id = name.slice(0, -".json".length);
		try {
			const meta = readMeta(JSON.parse(await readFile(join(metaDir, name), "utf8")));
			if (meta) metas.set(id, { file: join(metaDir, name), meta });
		} catch {
			/* 坏 JSON 只跳过这一条 */
		}
	}

	// 2) 正文目录:补 cwd(由 slug 反解)、大小、时间
	const records: SessionRecord[] = [];
	const slugs = await listDirs(sessionsRoot);
	const seen = new Set<string>();
	for (const slug of slugs) {
		// 权威路径优先(清单里的 path 编码后与会话目录名精确相等),反解只在路径真实存在时采用,
		// 否则会向详情/搜索里塞一个磁盘上不存在的编造路径;默认工作区只作最后兜底
		const derived = decodeSlug(slug);
		const cwd = paths.get(slug) ?? (derived && existsSync(derived) ? derived : undefined) ?? defaultPath;
		const ids = await listDirs(join(sessionsRoot, slug));
		for (const id of ids) {
			seen.add(id);
			records.push(await buildRecord(id, join(sessionsRoot, slug, id), cwd, metas, archived, pinned));
		}
	}
	// 3) 只有元数据、正文目录缺失的会话也要列出来(时间用元数据文件 mtime 兜底)
	for (const [id, entry] of metas) {
		if (seen.has(id)) continue;
		const at = (await stat(entry.file).catch(() => null))?.mtime ?? new Date(0);
		const title = entry.meta.title;
		records.push({
			tool: "dsh",
			id,
			file: "",
			metaFile: entry.file,
			cwd: defaultPath ?? "",
			name: title || undefined,
			named: false,
			topic: title || "(未命名会话)",
			firstMessage: title || "",
			createdAt: at,
			updatedAt: at,
			dshArchived: archived.has(id),
			pinned: pinned.has(id),
		});
	}
	return records.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** 列子目录:与 scan/entries.ts 一致,符号链接/junction 也跟随(返回可能为空) */
async function listDirs(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		const out: string[] = [];
		for (const entry of entries) if ((await entryKind(dir, entry)) === "dir") out.push(entry.name);
		return out;
	} catch {
		return [];
	}
}

async function buildRecord(
	id: string,
	dir: string,
	cwd: string | undefined,
	metas: Map<string, { file: string; meta: DshMeta }>,
	archived: Set<string>,
	pinned: Set<string>,
): Promise<SessionRecord> {
	const entry = metas.get(id);
	const title = entry?.meta.title ?? "";
	const lastPromptAt = entry?.meta.lastPromptAt;
	let size: number | undefined;
	let updated = lastPromptAt ? new Date(lastPromptAt) : undefined;
	let created: Date | undefined;
	let body = "";
	let messageCount: number | undefined;
	try {
		const bodyPath = join(dir, "session.v4.jsonl.zstd");
		const fileStat = await stat(bodyPath);
		size = fileStat.size;
		const content = dshSessionContent(await readPrefix(bodyPath, DSH_CONTENT_BYTES));
		body = content.firstMessage;
		messageCount = fileStat.size > DSH_CONTENT_BYTES ? undefined : content.messageCount || undefined;
		updated = updated ?? fileStat.mtime;
		created = fileStat.birthtime?.getTime() ? fileStat.birthtime : fileStat.ctime;
	} catch {
		/* 正文缺失,用元数据兜底 */
	}
	return {
		tool: "dsh",
		id,
		file: dir,
		metaFile: entry?.file,
		cwd: cwd ?? "",
		name: title || undefined,
		// 与 zed/opencode 一致:标题是自动生成,不算“用户命名”
		named: false,
		topic: title || toSnippet(body) || "(未命名会话)",
		firstMessage: body || title,
		messageCount,
		createdAt: created ?? updated ?? new Date(0),
		updatedAt: updated ?? created ?? new Date(0),
		dshArchived: archived.has(id),
		pinned: pinned.has(id),
		sizeBytes: size,
	};
}
