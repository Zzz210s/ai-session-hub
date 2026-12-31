/**
 * 扫描结果缓存:按文件指纹(size+mtime)记住每个会话文件的解析结果。
 *
 * 另外提供 previousScan:同一路径下"size 最大"的旧条目 —— 会话文件是追加写的,
 * 增量扫描靠它知道"上次读到哪",于是活跃会话不必每次全量重读(实测一个 197MB 的会话文件
 * 全文扫描要 10 秒以上,增量后只要几十毫秒)。
 */

import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../fs-atomic.ts";
import { cacheDir, CACHE_FORMAT_VERSION, reviveDates, ttlFromEnv } from "../cache.ts";

export interface ScanCacheEntry<T> {
	size: number;
	mtimeMs: number;
	value: T;
}

export type ScanCache<T> = Record<string, ScanCacheEntry<T>>;

export async function readScanCache<T>(path: string): Promise<ScanCache<T>> {
	try {
		if (!existsSync(path)) return {};
		const raw = JSON.parse(await readFile(path, "utf8")) as { version?: number; entries?: ScanCache<T> };
		// 格式版本不符就不认:旧版本可能存了推导错误的值(如旧名字)
		if (raw?.version !== CACHE_FORMAT_VERSION) return {};
		return raw?.entries ?? {};
	} catch {
		return {};
	}
}

export async function writeScanCache<T>(path: string, entries: ScanCache<T>): Promise<void> {
	try {
		await writeFileAtomic(path, JSON.stringify({ version: CACHE_FORMAT_VERSION, entries }));
	} catch {
		/* 忽略 */
	}
}

/** 缓存键:文件路径 + 大小 + mtime */
export function scanKey(file: string, size: number, mtimeMs: number): string {
	return `${file}|${size}|${Math.round(mtimeMs)}`;
}

/* ---------- 扫描结果缓存(按文件指纹) ---------- */

interface ScanState<T> {
	entries: ScanCache<T>;
	dirty: boolean;
	loaded: boolean;
}

const MAX_SCAN_CACHE_ENTRIES = 800;
const state: ScanState<unknown> = { entries: {}, dirty: false, loaded: false };

/** 键里的文件部分(键格式 file|size|mtime;路径本身可能带 |,从右侧拆两个) */
function fileOfScanKey(key: string): string {
	const second = key.lastIndexOf("|");
	const first = second > 0 ? key.lastIndexOf("|", second - 1) : -1;
	return first > 0 ? key.slice(0, first) : key;
}

/** 同一文件只留最近一条指纹;并最多保留 MAX 条,避免扫描期间内存与 sessions.json 无限增长 */
function pruneEntries(entries: ScanCache<unknown>, maxEntries = MAX_SCAN_CACHE_ENTRIES): ScanCache<unknown> {
	const latest = new Map<string, [string, ScanCacheEntry<unknown>]>();
	for (const [key, entry] of Object.entries(entries)) {
		const file = fileOfScanKey(key);
		const old = latest.get(file);
		if (!old || entry.mtimeMs >= old[1].mtimeMs) latest.set(file, [key, entry]);
	}
	const ordered = [...latest.values()].sort((a, b) => a[1].mtimeMs - b[1].mtimeMs);
	const kept: ScanCache<unknown> = {};
	for (const [key, entry] of ordered.slice(-maxEntries)) kept[key] = entry;
	return kept;
}

/** Date 字段在 JSON 里会变成字符串,读回时按字段名恢复(createdAt/updatedAt/startedAt/...At) */
export function scanCachePath(): string {
	return join(cacheDir(), "sessions.json");
}

/** 载入缓存(只做一次);AIS_CACHE=0 时直接跳过 */
async function ensureLoaded(ttlMs: number): Promise<void> {
	if (state.loaded || ttlMs <= 0) return;
	state.loaded = true;
	try {
		const raw = JSON.parse(await readFile(scanCachePath(), "utf8"), reviveDates) as { version?: number; entries?: ScanCache<unknown> };
		// 格式版本不符:整份丢弃(旧版本存的推导结果可能不对)
		if (raw?.version !== CACHE_FORMAT_VERSION) {
			state.entries = {};
			return;
		}
		state.entries = pruneEntries(raw?.entries ?? {});
		// 载入时清理旧版本遗留的重复指纹/超量条目
		if (Object.keys(state.entries).length !== Object.keys(raw?.entries ?? {}).length) state.dirty = true;
	} catch {
		state.entries = {};
	}
}

/**
 * 按文件指纹缓存解析结果:文件未变(size+mtime 相同)则直接返回上次结果。
 * 这让"第二次起"的扫描从 ~1.2s 降到 ~0.1s。
 */
export async function cachedScan<T>(file: string, compute: () => Promise<T>, ttlMs = ttlFromEnv("AIS_SCAN_TTL_MS", 24 * 3600 * 1000)): Promise<T> {
	await ensureLoaded(ttlMs);
	if (ttlMs <= 0) return compute();
	let size = 0;
	let mtimeMs = 0;
	try {
		const info = await stat(file);
		size = info.size;
		mtimeMs = info.mtimeMs;
	} catch {
		return compute(); // 拿不到指纹就不缓存
	}
	const key = scanKey(file, size, mtimeMs);
	const hit = state.entries[key];
	if (hit) return hit.value as T;
	const value = await compute();
	// 文件追加/改动后旧指纹立即作废:同文件只保留最新一条,previousScan 用新条目的 size 继续增量
	for (const existing of Object.keys(state.entries)) {
		if (existing !== key && existing.startsWith(`${file}|`)) delete state.entries[existing];
	}
	state.entries[key] = { size, mtimeMs, value };
	if (Object.keys(state.entries).length > MAX_SCAN_CACHE_ENTRIES) state.entries = pruneEntries(state.entries);
	state.dirty = true;
	return value;
}

/** 同路径下 size 最大的旧缓存条目(用于增量扫描:文件是追加写的) */
export async function previousScan<T>(file: string, ttlMs = ttlFromEnv("AIS_SCAN_TTL_MS", 24 * 3600 * 1000)): Promise<{ size: number; value: T } | undefined> {
	await ensureLoaded(ttlMs);
	const prefix = `${file}|`;
	let best: { size: number; value: T } | undefined;
	for (const [key, entry] of Object.entries(state.entries)) {
		if (!key.startsWith(prefix)) continue;
		if (best && entry.size <= best.size) continue;
		best = { size: entry.size, value: entry.value as T };
	}
	return best;
}

/** 落盘(进程退出前调用;失败静默) */
export async function flushScanCache(): Promise<void> {
	if (!state.dirty) return;
	try {
		await writeScanCache(scanCachePath(), state.entries);
		state.dirty = false;
	} catch {
		/* 忽略 */
	}
}

/** 清空内存中的扫描缓存状态(强制刷新用):下一次读取重新从磁盘/文件指纹加载 */
export function resetScanCache(): void {
	state.entries = {};
	state.dirty = false;
	state.loaded = false;
}

/** 清空缓存目录(强制刷新用):下一次读取必然重新探测/重解析 */
