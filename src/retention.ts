/**
 * 保留策略:回收站/清单、Zed 备份与缓存/临时文件的过期清理。
 * 默认值:回收站 30 天、备份 30 天、临时文件 1 天;0 表示永久保留。
 * 配置写在 config.json 的 retention 段,也支持 AIS_RETENTION_* 环境变量覆盖。
 */

import { existsSync, readFileSync } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { backupDir as defaultBackupDir, cacheDir as defaultCacheDir, aisHome, configPath, trashDir as defaultTrashDir } from "./paths.ts";
import { pathUsage } from "./storage-report.ts";
import { listTrashBatches, manifestPath, trashManifestDir } from "./trash.ts";

export interface RetentionPolicy {
	trashDays: number;
	backupDays: number;
	tempDays: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = { trashDays: 30, backupDays: 30, tempDays: 1 };
const DAY_MS = 24 * 60 * 60 * 1000;

function validDays(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function envDays(name: string, fallback: number): number {
	const raw = process.env[name];
	if (raw === undefined || raw.trim() === "") return fallback;
	return validDays(Number(raw), fallback);
}

/** 读取保留策略:默认值 ← config.json retention 段 ← 环境变量 */
export function readRetentionPolicy(path: string = configPath()): RetentionPolicy {
	let retention: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as { retention?: unknown };
		if (parsed.retention && typeof parsed.retention === "object" && !Array.isArray(parsed.retention)) {
			retention = parsed.retention as Record<string, unknown>;
		}
	} catch {
		/* 缺失/损坏用默认策略 */
	}
	const nested = (key: string): unknown =>
		retention[key] && typeof retention[key] === "object" && !Array.isArray(retention[key])
			? (retention[key] as Record<string, unknown>).days
			: undefined;
	return {
		trashDays: envDays("AIS_RETENTION_TRASH_DAYS", validDays(retention.trashDays ?? nested("trash"), DEFAULT_RETENTION.trashDays)),
		backupDays: envDays("AIS_RETENTION_BACKUP_DAYS", validDays(retention.backupDays ?? nested("backup"), DEFAULT_RETENTION.backupDays)),
		tempDays: envDays("AIS_RETENTION_TEMP_DAYS", validDays(retention.tempDays ?? nested("temp"), DEFAULT_RETENTION.tempDays)),
	};
}

export type RetentionKind = "trash" | "manifest" | "backup" | "temp";

export interface RetentionItem {
	path: string;
	kind: RetentionKind;
	bytes: number;
	batchId?: string;
}

export interface RetentionOptions {
	dryRun?: boolean;
	now?: number | Date;
	policy?: Partial<RetentionPolicy>;
	configPath?: string;
	trashDir?: string;
	manifestDir?: string;
	backupDir?: string;
	cacheDir?: string;
	homeDir?: string;
}

export interface RetentionResult {
	policy: RetentionPolicy;
	items: RetentionItem[];
	removed: number;
	freedBytes: number;
	errors: string[];
}

function resolvePolicy(options: RetentionOptions): RetentionPolicy {
	const fromFile = readRetentionPolicy(options.configPath ?? configPath());
	return {
		trashDays: validDays(options.policy?.trashDays, fromFile.trashDays),
		backupDays: validDays(options.policy?.backupDays, fromFile.backupDays),
		tempDays: validDays(options.policy?.tempDays, fromFile.tempDays),
	};
}

async function listDir(dir: string): Promise<string[]> {
	try {
		return await readdir(dir);
	} catch {
		return [];
	}
}

/** 计算过期清理计划并按需执行;dryRun 时只返回将清理的路径 */
export async function runRetention(options: RetentionOptions = {}): Promise<RetentionResult> {
	const policy = resolvePolicy(options);
	const dryRun = options.dryRun ?? false;
	const nowMs = options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
	const trashDir = resolve(options.trashDir ?? defaultTrashDir());
	const manifestDir = resolve(options.manifestDir ?? trashManifestDir(trashDir));
	const backupDir = resolve(options.backupDir ?? defaultBackupDir());
	const cacheDir = resolve(options.cacheDir ?? defaultCacheDir());
	const homeDir = resolve(options.homeDir ?? aisHome());
	const items: RetentionItem[] = [];
	const seen = new Set<string>();
	const add = (path: string, kind: RetentionKind, bytes: number, batchId?: string): void => {
		if (seen.has(path)) return;
		seen.add(path);
		items.push({ path, kind, bytes, batchId });
	};

	const keptTrashNames = new Set<string>();
	for (const batch of await listTrashBatches(manifestDir)) {
		const age = nowMs - Date.parse(batch.createdAt);
		const old = policy.trashDays > 0 && !(Number.isFinite(age) && age < policy.trashDays * DAY_MS);
		if (!old) {
			for (const entry of batch.entries) if (entry.location === "trash") keptTrashNames.add(entry.name);
			continue;
		}
		for (const entry of batch.entries) {
			if (entry.location !== "trash") continue;
			const target = join(trashDir, entry.name);
			const info = await lstat(target).catch(() => undefined);
			if (info) add(target, "trash", (await pathUsage(target)).bytes, batch.id);
		}
		const manifest = manifestPath(batch, manifestDir);
		if (existsSync(manifest)) add(manifest, "manifest", (await pathUsage(manifest)).bytes, batch.id);
	}

	if (policy.trashDays > 0) {
		for (const name of await listDir(trashDir)) {
			if (keptTrashNames.has(name) || name.endsWith(".tmp")) continue;
			const target = join(trashDir, name);
			const info = await lstat(target).catch(() => undefined);
			if (info && nowMs - info.mtimeMs >= policy.trashDays * DAY_MS) add(target, "trash", (await pathUsage(target)).bytes);
		}
	}

	if (policy.backupDays > 0) {
		for (const name of await listDir(backupDir)) {
			if (name.endsWith(".tmp")) continue;
			const target = join(backupDir, name);
			const info = await lstat(target).catch(() => undefined);
			if (info && nowMs - info.mtimeMs >= policy.backupDays * DAY_MS) add(target, "backup", (await pathUsage(target)).bytes);
		}
	}

	if (policy.tempDays > 0) {
		for (const dir of new Set([cacheDir, trashDir, manifestDir, backupDir, homeDir])) {
			for (const name of await listDir(dir)) {
				if (!name.endsWith(".tmp")) continue;
				const target = join(dir, name);
				const info = await lstat(target).catch(() => undefined);
				if (info?.isFile() && nowMs - info.mtimeMs >= policy.tempDays * DAY_MS) add(target, "temp", info.size);
			}
		}
	}

	if (dryRun) return { policy, items, removed: 0, freedBytes: 0, errors: [] };

	const failedBatches = new Set<string>();
	const errors: string[] = [];
	let removed = 0;
	let freedBytes = 0;
	for (const item of items) {
		if (item.kind === "manifest" && item.batchId && failedBatches.has(item.batchId)) {
			errors.push(`保留清单 ${item.path}:同批次条目清理失败,暂不删除清单`);
			continue;
		}
		try {
			await rm(item.path, { recursive: true, force: true });
			removed++;
			freedBytes += item.bytes;
		} catch (error) {
			errors.push(`${item.path}: ${error instanceof Error ? error.message : String(error)}`);
			if (item.batchId) failedBatches.add(item.batchId);
		}
	}
	return { policy, items, removed, freedBytes, errors };
}
