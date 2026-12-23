/**
 * 原子文件写入、私有权限、临时文件清理与轻量文件锁。
 *
 * 原则:
 *   - 任何"读旧值 -> 改 -> 写回"的配置/状态文件都不能直接覆盖目标;
 *     先写同目录随机临时文件,再 rename 替换,失败时清掉临时文件。
 *   - 数据目录尽量收紧为 0700、文件为 0600(Unix;Windows 由 ACL 决定)。
 *   - 锁文件带持有者 token,过期锁可恢复;释放时只删自己的锁。
 */

import { randomBytes } from "node:crypto";
import {
	chmodSync,
	closeSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import {
	chmod,
	mkdir,
	open,
	readFile,
	readdir,
	rename,
	rm,
	stat,
	unlink,
	writeFile as writeFileAsync,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;
export const DEFAULT_TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface AtomicWriteOptions {
	/** 文件权限,默认 0600 */
	mode?: number;
	/** 父目录权限,默认 0700 */
	dirMode?: number;
	/** 是否收紧已存在父目录权限,默认 true */
	tightenDir?: boolean;
}

function tempPathFor(target: string): string {
	return join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
}

/** 创建并收紧私有目录(Unix 下 chmod;Windows 忽略失败) */
export function ensurePrivateDirSync(dir: string, mode: number = PRIVATE_DIR_MODE, tighten: boolean = true): void {
	mkdirSync(dir, { recursive: true, mode });
	if (process.platform !== "win32" && tighten) {
		try {
			chmodSync(dir, mode);
		} catch {
			/* 权限不足时不阻塞主流程 */
		}
	}
}

export async function ensurePrivateDir(dir: string, mode: number = PRIVATE_DIR_MODE, tighten: boolean = true): Promise<void> {
	await mkdir(dir, { recursive: true, mode });
	if (process.platform !== "win32" && tighten) {
		try {
			await chmod(dir, mode);
		} catch {
			/* 权限不足时不阻塞主流程 */
		}
	}
}

/** 把单个敏感文件收紧到 0600(Unix;失败忽略,Windows 忽略) */
export function ensurePrivateFileSync(target: string, mode: number = PRIVATE_FILE_MODE): void {
	if (process.platform === "win32") return;
	try {
		chmodSync(target, mode);
	} catch {
		/* 文件不存在或权限不足时不阻塞主流程 */
	}
}

/** 递归收紧已移动/生成的敏感路径:目录 0700、普通文件 0600(不跟随符号链接) */
export function ensurePrivateTreeSync(target: string): void {
	if (process.platform === "win32") return;
	let info;
	try {
		info = lstatSync(target);
	} catch {
		return;
	}
	if (info.isDirectory()) {
		try {
			chmodSync(target, PRIVATE_DIR_MODE);
		} catch {
			/* 权限不足忽略 */
		}
		let names: string[] = [];
		try {
			names = readdirSync(target);
		} catch {
			return;
		}
		for (const name of names) ensurePrivateTreeSync(join(target, name));
	} else if (info.isFile()) {
		try {
			chmodSync(target, PRIVATE_FILE_MODE);
		} catch {
			/* 权限不足忽略 */
		}
	}
}

export function writeFileAtomicSync(
	target: string,
	data: string | Uint8Array,
	options: AtomicWriteOptions = {},
): void {
	const mode = options.mode ?? PRIVATE_FILE_MODE;
	const dirMode = options.dirMode ?? PRIVATE_DIR_MODE;
	ensurePrivateDirSync(dirname(target), dirMode, options.tightenDir ?? true);
	const tmp = tempPathFor(target);
	try {
		if (typeof data === "string") writeFileSync(tmp, data, { encoding: "utf8", mode, flag: "wx" });
		else writeFileSync(tmp, data, { mode, flag: "wx" });
		renameSync(tmp, target);
	} catch (error) {
		try {
			unlinkSync(tmp);
		} catch {
			/* 临时文件可能尚未创建/已清理 */
		}
		throw error;
	}
}

export async function writeFileAtomic(
	target: string,
	data: string | Uint8Array,
	options: AtomicWriteOptions = {},
): Promise<void> {
	const mode = options.mode ?? PRIVATE_FILE_MODE;
	const dirMode = options.dirMode ?? PRIVATE_DIR_MODE;
	await ensurePrivateDir(dirname(target), dirMode, options.tightenDir ?? true);
	const tmp = tempPathFor(target);
	try {
		if (typeof data === "string") await writeFileAsync(tmp, data, { encoding: "utf8", mode, flag: "wx" });
		else await writeFileAsync(tmp, data, { mode, flag: "wx" });
		await rename(tmp, target);
	} catch (error) {
		try {
			await unlink(tmp);
		} catch {
			/* 临时文件可能尚未创建/已清理 */
		}
		throw error;
	}
}

/** 清理目录内超过指定年龄的 `*.tmp` 残留文件;返回清理的文件名 */
export async function cleanupStaleTemps(
	dir: string,
	maxAgeMs: number = DEFAULT_TEMP_MAX_AGE_MS,
	now: number = Date.now(),
): Promise<string[]> {
	let entries: { name: string; isFile(): boolean }[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	const removed: string[] = [];
	await Promise.all(
		entries
			.filter((entry) => entry.isFile() && entry.name.endsWith(".tmp"))
			.map(async (entry) => {
				const file = join(dir, entry.name);
				try {
					const info = await stat(file);
					if (now - info.mtimeMs < maxAgeMs) return;
					await rm(file, { force: true });
					removed.push(entry.name);
				} catch {
					/* 并发删除/权限不足忽略 */
				}
			}),
	);
	return removed.sort();
}

/** 同步版临时文件清理(用于同步写路径/启动阶段) */
export function cleanupStaleTempsSync(dir: string, maxAgeMs: number = DEFAULT_TEMP_MAX_AGE_MS, now: number = Date.now()): string[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const removed: string[] = [];
	for (const name of names) {
		if (!name.endsWith(".tmp")) continue;
		const file = join(dir, name);
		try {
			const info = statSync(file);
			if (!info.isFile() || now - info.mtimeMs < maxAgeMs) continue;
			unlinkSync(file);
			removed.push(name);
		} catch {
			/* 并发删除/权限不足忽略 */
		}
	}
	return removed.sort();
}

export interface FileLockOptions {
	/** 等锁的最长毫秒数,超时抛错(由调用方决定是否吞掉) */
	timeoutMs?: number;
	/** 锁文件超过该年龄视为残留锁,可被抢占 */
	staleMs?: number;
	pollMs?: number;
}

type LockOptionsResolved = Required<FileLockOptions>;

function lockOptions(options: FileLockOptions): LockOptionsResolved {
	return {
		timeoutMs: options.timeoutMs ?? 5000,
		staleMs: options.staleMs ?? 30_000,
		pollMs: options.pollMs ?? 20,
	};
}

function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function token(): string {
	return `${process.pid}:${Date.now()}:${randomBytes(8).toString("hex")}`;
}

function isStaleLockSync(lockPath: string, staleMs: number): boolean {
	try {
		const info = statSync(lockPath);
		return Date.now() - info.mtimeMs > staleMs;
	} catch {
		return false;
	}
}

async function isStaleLock(lockPath: string, staleMs: number): Promise<boolean> {
	try {
		const info = await stat(lockPath);
		return Date.now() - info.mtimeMs > staleMs;
	} catch {
		return false;
	}
}

function releaseLockSync(lockPath: string, own: string): void {
	try {
		if (readFileSync(lockPath, "utf8") !== own) return;
		unlinkSync(lockPath);
	} catch {
		/* 已被清理/抢占 */
	}
}

async function releaseLock(lockPath: string, own: string): Promise<void> {
	try {
		if ((await readFile(lockPath, "utf8")) !== own) return;
		await rm(lockPath, { force: true });
	} catch {
		/* 已被清理/抢占 */
	}
}

export function withFileLockSync<T>(lockPath: string, fn: () => T, options: FileLockOptions = {}): T {
	const { timeoutMs, staleMs, pollMs } = lockOptions(options);
	ensurePrivateDirSync(dirname(lockPath));
	const deadline = Date.now() + timeoutMs;
	const own = token();
	for (;;) {
		try {
			const fd = openSync(lockPath, "wx", PRIVATE_FILE_MODE);
			try {
				writeFileSync(fd, own, "utf8");
			} finally {
				closeSync(fd);
			}
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (isStaleLockSync(lockPath, staleMs)) {
				try {
					unlinkSync(lockPath);
				} catch {
					/* 别的进程先处理了 */
				}
				continue;
			}
			if (Date.now() >= deadline) throw new Error(`等待文件锁超时: ${lockPath}`);
			sleepSync(pollMs);
		}
	}
	try {
		return fn();
	} finally {
		releaseLockSync(lockPath, own);
	}
}

export async function withFileLock<T>(lockPath: string, fn: () => Promise<T> | T, options: FileLockOptions = {}): Promise<T> {
	const { timeoutMs, staleMs, pollMs } = lockOptions(options);
	await ensurePrivateDir(dirname(lockPath));
	const deadline = Date.now() + timeoutMs;
	const own = token();
	for (;;) {
		try {
			const handle = await open(lockPath, "wx", PRIVATE_FILE_MODE);
			try {
				await handle.writeFile(own, "utf8");
			} finally {
				await handle.close();
			}
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (await isStaleLock(lockPath, staleMs)) {
				try {
					await unlink(lockPath);
				} catch {
					/* 别的进程先处理了 */
				}
				continue;
			}
			if (Date.now() >= deadline) throw new Error(`等待文件锁超时: ${lockPath}`);
			await sleep(pollMs);
		}
	}
	try {
		return await fn();
	} finally {
		await releaseLock(lockPath, own);
	}
}
