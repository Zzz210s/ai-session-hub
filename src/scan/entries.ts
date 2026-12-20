/**
 * 会话存储目录遍历的共用实现。
 *
 * 所有平台共用同一入口:符号链接/junction 一律 stat 跟随后再判类型,
 * 避免“某个平台/某种链接类型漏扫”导致会话整批消失。
 */

import { statSync, type Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export type EntryKind = "dir" | "file" | "other";

function kindOfInfo(info: { isDirectory(): boolean; isFile(): boolean }): EntryKind {
	if (info.isDirectory()) return "dir";
	if (info.isFile()) return "file";
	return "other";
}

function directKind(entry: Dirent): EntryKind | null {
	if (entry.isSymbolicLink()) return null;
	if (entry.isDirectory()) return "dir";
	if (entry.isFile()) return "file";
	if (entry.isFIFO() || entry.isSocket() || entry.isBlockDevice() || entry.isCharacterDevice()) return "other";
	return null;
}

/** 异步判定目录项类型;符号链接、junction 与未知类型都跟随目标 */
export async function entryKind(dir: string, entry: Dirent): Promise<EntryKind | null> {
	const direct = directKind(entry);
	if (direct) return direct;
	try {
		return kindOfInfo(await stat(join(dir, entry.name)));
	} catch {
		return null;
	}
}

/** 同步版:给同步构建指纹的调用方使用(与 entryKind 语义一致) */
export function entryKindSync(dir: string, entry: Dirent): EntryKind | null {
	const direct = directKind(entry);
	if (direct) return direct;
	try {
		return kindOfInfo(statSync(join(dir, entry.name)));
	} catch {
		return null;
	}
}

/** 递归收集指定目录下的文件(按扩展名过滤),目录不存在时返回空数组 */
export async function collectFiles(root: string, extension: string, maxDepth = 2): Promise<string[]> {
	const out: string[] = [];
	async function walk(dir: string, depth: number): Promise<void> {
		let entries: Dirent[];
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const kind = await entryKind(dir, entry);
			if (kind === null) continue;
			const full = join(dir, entry.name);
			if (kind === "dir") {
				if (depth < maxDepth) await walk(full, depth + 1);
			} else if (kind === "file" && entry.name.endsWith(extension)) {
				out.push(full);
			}
		}
	}
	await walk(root, 0);
	return out;
}
