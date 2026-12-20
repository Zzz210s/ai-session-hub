/**
 * 会话文件读取工具:大文件(最大 70MB+)只读头尾,避免全量扫描拖慢列表
 */

import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export const HEAD_BYTES = 256 * 1024;
export const TAIL_BYTES = 128 * 1024;

/** 读取文件头部若干字节并按行切分(末行可能被截断,由调用方忽略解析失败) */
export async function readHeadLines(file: string, bytes = HEAD_BYTES): Promise<string[]> {
	const handle = await open(file, "r");
	try {
		const buf = Buffer.alloc(bytes);
		const { bytesRead } = await handle.read(buf, 0, bytes, 0);
		return buf.subarray(0, bytesRead).toString("utf8").split("\n");
	} finally {
		await handle.close();
	}
}

/** 读取文件尾部若干字节并按行切分(首行可能被截断) */
export async function readTailLines(file: string, bytes = TAIL_BYTES): Promise<string[]> {
	const info = await stat(file);
	const start = Math.max(0, info.size - bytes);
	const length = info.size - start;
	const handle = await open(file, "r");
	try {
		const buf = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buf, 0, length, start);
		return buf.subarray(0, bytesRead).toString("utf8").split("\n");
	} finally {
		await handle.close();
	}
}

export function parseJsonLine(line: string): Record<string, unknown> | null {
	const trimmed = line.trim();
	if (!trimmed || trimmed[0] !== "{") return null;
	try {
		return JSON.parse(trimmed) as Record<string, unknown>;
	} catch {
		return null;
	}
}

/** 递归收集指定目录下的文件(按扩展名过滤),目录不存在时返回空数组 */
export async function collectFiles(root: string, extension: string, maxDepth = 2): Promise<string[]> {
	const out: string[] = [];
	async function walk(dir: string, depth: number): Promise<void> {
		let entries: Awaited<ReturnType<typeof readdir>>;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(dir, entry.name);
			// Windows 的 junction / 目录符号链接在 dirent 里是 isSymbolicLink() 而不是 isDirectory()
			// (pi 会话已迁到 G 盘,sessions\<slug> 是 junction);用 stat 跟随链接再判断类型
			let isDir = entry.isDirectory();
			let isFile = entry.isFile();
			if (entry.isSymbolicLink()) {
				try {
					const info = await stat(full);
					isDir = info.isDirectory();
					isFile = info.isFile();
				} catch {
					continue;
				}
			}
			if (isDir) {
				if (depth < maxDepth) await walk(full, depth + 1);
			} else if (isFile && entry.name.endsWith(extension)) {
				out.push(full);
			}
		}
	}
	await walk(root, 0);
	return out;
}

export interface FileMeta {
	mtime: Date;
	size: number;
}

export async function fileMeta(file: string): Promise<FileMeta> {
	const info = await stat(file);
	return { mtime: info.mtime, size: info.size };
}

/** 从任意层级的对象里取出第一个文本内容(claude 的 content 可能是字符串或数组) */
export function extractText(value: unknown): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) {
		for (const item of value) {
			const text = extractText(item);
			if (text) return text;
		}
		return "";
	}
	if (value && typeof value === "object") {
		const obj = value as Record<string, unknown>;
		if (typeof obj.text === "string") return obj.text;
		if (obj.content !== undefined) return extractText(obj.content);
	}
	return "";
}

/** 压缩成单行摘要(用于列表展示) */
export function toSnippet(text: string, max = 60): string {
	const flat = text.replace(/\s+/g, " ").trim();
	if (!flat) return "";
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** 判断一段用户输入是否是机器载荷(JSON/环境变量),用于跳过而取真正的用户话题 */
export function looksLikePayload(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed) return true;
	if (trimmed.startsWith("{") || trimmed.startsWith("[")) return true;
	if (/^<[a-z-]+>/i.test(trimmed)) return true; // <command-name> 之类的系统包装
	if (/^Caveat:|^IMPORTANT:|^system-reminder/i.test(trimmed)) return true;
	return false;
}

/**
 * 在指定字节范围 [start, end) 内找含标记的行(按文件顺序返回)。
 * 供增量扫描使用:文件是追加写的,所以只需看上次看完之后的新增部分。
 */
export async function scanMarkedRange(file: string, marker: string, start: number, end: number, chunkSize = 4 * 1024 * 1024): Promise<string[]> {
	const out: string[] = [];
	const from = Math.max(0, start);
	const to = Math.max(from, end);
	if (to <= from) return out;
	const handle = await open(file, "r");
	try {
		let carry = "";
		const buf = Buffer.alloc(Math.min(chunkSize, to - from));
		let position = from;
		while (position < to) {
			const want = Math.min(buf.length, to - position);
			const { bytesRead } = await handle.read(buf, 0, want, position);
			if (bytesRead <= 0) break;
			position += bytesRead;
			const text = carry + buf.subarray(0, bytesRead).toString("utf8");
			const lines = text.split("\n");
			carry = lines.pop() ?? "";
			for (const line of lines) if (line.includes(marker)) out.push(line);
		}
		if (carry.includes(marker)) out.push(carry);
	} finally {
		await handle.close();
	}
	return out;
}

/**
 * 从文件**尾部往前**分块找标记,遇到第一块含标记就停 —— 因为调用方要的是"最后一次出现"。
 * 好处:大多数会话文件里 session_info 就在末尾附近,一下就读完,不必全文流式扫描
 * (实测有个 195MB 的活跃会话文件,全文扫描要 13 秒)。
 */
/** 逆向块读时往回多读一点:块边界若把一行 session_info 切开,两边都会看不见它 */
const BACKWARD_OVERLAP = 64 * 1024;

/**
 * 从文件尾往前找含标记的行,返回第一个命中块里的所有命中行。
 *
 * **不设窗口上限**(maxChunks 默认无限):窗口化查找会漏掉“离文件尾很远”的那条记录,
 * 调用方只能退回一个近似值 —— 2026-10-03 的“改名后 ais 仍显示旧名字”就是尾部 8MB 窗口
 * 造成的(216MB 的会话文件里,最后一条 session_info 距末尾约 200MB)。
 * 分块扫描是顺序读,实测 216MB 全扫 126ms,代价可接受;常态路径其实走增量(只看新增字节)。
 */
export async function scanMarkedLinesBackwards(file: string, marker: string, chunkSize = 4 * 1024 * 1024, maxChunks = Number.MAX_SAFE_INTEGER): Promise<string[]> {
	let size = 0;
	try {
		size = (await stat(file)).size;
	} catch {
		return [];
	}
	let end = size;
	for (let chunk = 0; chunk < maxChunks && end > 0; chunk++) {
		const start = Math.max(0, end - chunkSize);
		const lines = await scanMarkedRange(file, marker, Math.max(0, start - BACKWARD_OVERLAP), end);
		if (lines.length > 0) return lines;
		if (start === 0) break;
		end = start;
	}
	return [];
}
