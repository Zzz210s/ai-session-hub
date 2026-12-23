/**
 * 磁盘缓存:带 TTL 的小工具,用于"探测/扫描结果"复用。
 *
 * 为什么需要:活体探测要起 PowerShell(UIA/进程枚举,约 1.3s),会话扫描要读 70 个
 * 文件(约 1.2s)。TUI 每 3 秒刷新一次,CLI 也常被连续调用 —— 没有缓存时每次都要
 * 重付这些成本。缓存按"文件指纹(size+mtime)"失效,保证内容变化时不会用旧数据。
 *
 * 关闭方式:AIS_CACHE=0,或 TTL 设为 0。
 */

import { readFile, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cleanupStaleTemps, writeFileAtomic } from "./fs-atomic.ts";
import { cacheDir as resolveCacheDir } from "./paths.ts";

export function cacheDir(): string {
	return resolveCacheDir();
}

export interface CacheOptions {
	/** 缓存文件路径 */
	path: string;
	/** 有效期(毫秒);<=0 表示禁用 */
	ttlMs: number;
	/** 格式版本;磁盘上的版本不一致就当成未命中(默认当前版本) */
	version?: number;
}

/**
 * 缓存格式版本。改动解析/推导逻辑且旧值不再正确时**必须**递增 ——
 * 否则旧缓存会继续“命中”,把错误结果留在磁盘上。
 * v2(2026-10-03):会话名改回“最后一条 session_info 为准”,v1 里存的旧名字不再可信。
 * v3(2026-12-20):跨平台路径遍历/指纹统一;旧进程按旧结构写入的 sessions/views/live
 * 缓存(尤其是含旧签名的 views.json)一律作废,避免升级后仍拿旧指纹反复重扫或漏扫。
 */
export const CACHE_FORMAT_VERSION = 3;

/** 从环境变量读取 TTL(默认 8 秒;AIS_CACHE=0 或 TTL=0 关闭) */
export function ttlFromEnv(name: string, fallbackMs: number, env: NodeJS.ProcessEnv = process.env): number {
	if (env.AIS_CACHE === "0") return 0;
	const raw = env[name];
	if (raw === undefined) return fallbackMs;
	const value = Number(raw);
	return Number.isFinite(value) && value >= 0 ? value : fallbackMs;
}

export interface CacheEntry<T> {
	at: number;
	version?: number;
	value: T;
}

/** 读缓存;过期/损坏/缺失/格式版本不符返回 undefined */
export async function readCache<T>(options: CacheOptions): Promise<T | undefined> {
	if (options.ttlMs <= 0) return undefined;
	try {
		if (!existsSync(options.path)) return undefined;
		const raw = JSON.parse(await readFile(options.path, "utf8"), reviveDates) as CacheEntry<T>;
		if (!raw || typeof raw.at !== "number") return undefined;
		if (raw.version !== (options.version ?? CACHE_FORMAT_VERSION)) return undefined;
		if (Date.now() - raw.at > options.ttlMs) return undefined;
		return raw.value;
	} catch {
		return undefined;
	}
}

/** 写缓存(先写临时文件再改名,避免并发读到半截内容) */
export async function writeCache<T>(options: CacheOptions, value: T): Promise<void> {
	if (options.ttlMs <= 0) return;
	try {
		const entry: CacheEntry<T> = { at: Date.now(), version: options.version ?? CACHE_FORMAT_VERSION, value };
		await writeFileAtomic(options.path, JSON.stringify(entry));
	} catch {
		/* 缓存失败不影响主流程 */
	}
}

/**
 * 会话扫描缓存:按"文件 + size + mtime"作为键。
 * 只缓存"未变化的文件"的解析结果,变化即失效。
 */

export function reviveDates(key: string, value: unknown): unknown {
	if (typeof value === "string" && /At$/.test(key) && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value);
	return value;
}

/** 清空整个缓存目录(会话扫描 + 视图 + 探测);dir 仅测试用 */
export async function clearCache(dir: string = cacheDir()): Promise<void> {
	let entries: string[] = [];
	try {
		entries = await readdir(dir);
	} catch {
		return;
	}
	await Promise.all(
		entries.map((name) => rm(join(dir, name), { force: true, recursive: true }).catch(() => undefined)),
	);
}

/** 强制刷新时需要作废的磁盘缓存:只含会话扫描与看板视图,不动 live.json */
export const REFRESH_CACHE_FILES = ["sessions.json", "views.json"] as const;

export interface RefreshCacheClearOptions {
	/** 超过该年龄的 `*.tmp` 临时文件一并清理,默认 24 小时 */
	maxTempAgeMs?: number;
	/** 当前时间,仅测试注入 */
	now?: number;
}

export interface RefreshCacheClearResult {
	/** 本次删除的固定缓存文件名 */
	removed: string[];
	/** 本次清理的过期临时文件名 */
	staleTemps: string[];
}

/**
 * 强制刷新用:清掉会话扫描与视图缓存,并顺手清理残留的过期临时文件。
 *
 * 与 clearCache 的区别:不整目录清空,尤其保留 live.json(否则刷新一次就丢掉
 * 尚可复用的实况探测结果,下一次刷新又得重新起 PowerShell)。
 */
export async function clearRefreshCache(
	dir: string = cacheDir(),
	options: RefreshCacheClearOptions = {},
): Promise<RefreshCacheClearResult> {
	let entries: string[] = [];
	try {
		entries = await readdir(dir);
	} catch {
		/* 缓存目录不存在:仍尝试清理临时文件(会直接返回) */
	}
	const present = new Set(entries);
	const removed: string[] = [];
	await Promise.all(
		REFRESH_CACHE_FILES.filter((name) => present.has(name)).map(async (name) => {
			try {
				await rm(join(dir, name), { force: true, recursive: true });
				removed.push(name);
			} catch {
				/* 并发删除/权限不足忽略 */
			}
		}),
	);
	const staleTemps = await cleanupStaleTemps(dir, options.maxTempAgeMs, options.now);
	return { removed: removed.sort(), staleTemps };
}

/* 扫描结果缓存(按文件指纹)→ src/scan/cache.ts */
