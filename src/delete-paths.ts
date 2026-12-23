/**
 * 删除源路径的边界校验。
 *
 * 删除是不可逆的破坏性操作,而会话路径来自扫描结果/调用方参数;不能因为
 * 路径拼错、符号链接指向别处或伪造的 view 就删到数据根之外。这里只做纯路径
 * 校验:先按字面规范化,再解析真实路径,确认都落在所属工具的允许根内。
 *
 * 单测用临时目录造会话,可通过 DeleteOptions.allowedRoots / roots 显式注入根;
 * 生产环境不传时按工具数据根收紧到最小范围。
 */

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Tool } from "./model.ts";
import { claudeProjectsRoot } from "./scan/claude.ts";
import { dshHome } from "./scan/dsh.ts";
import { piSessionsRoot } from "./scan/pi.ts";
import { zedThreadsDbPath } from "./scan/zed.ts";

export interface DeletePathOptions {
	/** 测试/特殊部署注入允许根:覆盖默认根(也接受 roots 别名) */
	allowedRoots?: string[];
	roots?: string[];
}

export class DeletePathError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DeletePathError";
	}
}

/** 各工具默认允许删除的源路径根(尽量窄,只覆盖扫描器实际读的会话文件) */
export function defaultDeleteRoots(tool: Tool): string[] {
	switch (tool) {
		case "pi":
			return [piSessionsRoot()];
		case "claude":
			return [claudeProjectsRoot()];
		case "dsh": {
			const home = dshHome();
			return [join(home, "sessions"), join(home, "storages", "session_projcache", "sessions")];
		}
		case "zed": {
			return [dirname(zedThreadsDbPath())];
		}
		case "opencode": {
			// opencode 会话在 SQLite 内,由官方 CLI 删除;这里只用于极少数需要校验文件路径的场景
			const local = process.env.LOCALAPPDATA?.trim() || join(homedir(), "AppData", "Local");
			if (process.platform === "win32") return [join(local, "opencode")];
			if (process.platform === "darwin") return [join(homedir(), "Library", "Application Support", "opencode")];
			const dataHome = process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
			return [join(dataHome, "opencode")];
		}
		default:
			return [];
	}
}

function rootsFor(tool: Tool, options: DeletePathOptions): string[] {
	const hasCustom = options.allowedRoots !== undefined || options.roots !== undefined;
	if (!hasCustom) return defaultDeleteRoots(tool);
	return [...(options.allowedRoots ?? []), ...(options.roots ?? [])];
}

function canonical(root: string): string {
	const abs = resolve(root);
	if (!existsSync(abs)) return abs;
	try {
		return realpathSync(abs);
	} catch {
		return abs;
	}
}

function comparable(path: string): string {
	// Windows 路径大小写不敏感;统一小写再比较,避免同盘不同大小写被误判为越界
	return process.platform === "win32" ? path.toLowerCase() : path;
}

function strictlyInside(root: string, candidate: string): boolean {
	const rel = relative(comparable(root), comparable(candidate));
	return rel.length > 0 && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function withinAny(roots: string[], candidate: string): boolean {
	const target = comparable(candidate);
	return roots.some((root) => strictlyInside(comparable(root), target));
}

/**
 * 校验一个源路径,返回它的真实路径。拒绝:
 *  - 根之外的路径
 *  - 根内的符号链接指向根外(realpath 逃逸)
 *  - 根自身(不允许把整个数据根删掉)
 */
export function validateDeletePath(source: string, allowedRoots: string[]): string {
	if (!source || !source.trim()) throw new DeletePathError("删除路径为空");
	const lexical = resolve(source);
	const roots = allowedRoots.filter((root) => typeof root === "string" && root.trim().length > 0).map((root) => resolve(root));
	if (roots.length === 0) throw new DeletePathError(`没有配置允许删除的数据根: ${source}`);

	let real: string;
	try {
		real = realpathSync(lexical);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new DeletePathError(`无法解析删除路径的真实位置: ${source} (${message})`);
	}

	const realRoots = roots.map(canonical);
	if (!withinAny(realRoots, real)) {
		if (withinAny(roots, lexical)) {
			throw new DeletePathError(`路径越界:符号链接指向允许的数据根之外: ${source}`);
		}
		throw new DeletePathError(`路径越界:不在允许的数据根范围内: ${source}`);
	}
	return real;
}

export interface DeletePathValidation {
	ok: boolean;
	reason?: string;
}

/** 校验一批路径(先全部通过才允许进入执行阶段) */
export function validateDeletePaths(tool: Tool, paths: string[], options: DeletePathOptions = {}): DeletePathValidation {
	const roots = rootsFor(tool, options);
	if (roots.length === 0) return { ok: false, reason: "拒绝删除:没有可用的数据根用于路径校验" };
	for (const path of paths) {
		try {
			validateDeletePath(path, roots);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { ok: false, reason: `拒绝删除:${message}` };
		}
	}
	return { ok: true };
}
