/**
 * 内部回收目录清单与恢复。
 *
 * 清单放在回收目录的兄弟目录 `<trash>-manifests/<批次>.json`,不混进回收目录:
 * 回收目录里仍只有被移动的条目,兼容既有计数/命名约定。
 * 每批记录:批次 id、时间、工具、会话 id、每条原路径/回收名/大小/位置。
 */

import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { ensurePrivateDir, ensurePrivateFileSync, writeFileAtomic } from "./fs-atomic.ts";
import { movePath } from "./move-path.ts";
import { trashDir as resolveTrashDir, trashManifestDirFor } from "./paths.ts";

export const TRASH_MANIFEST_VERSION = 1 as const;

export interface TrashEntry {
	/** 回收目录内名称(内部回收)或原文件名(系统回收站) */
	name: string;
	originalPath: string;
	sizeBytes: number;
	location: "trash" | "system";
}

export interface TrashBatch {
	version: typeof TRASH_MANIFEST_VERSION;
	id: string;
	createdAt: string;
	tool: string;
	sessionId: string;
	trashDir: string;
	entries: TrashEntry[];
}

/** 清单目录:与回收目录同级,名为 `<回收目录名>-manifests` */
export function trashManifestDir(trashDir: string = resolveTrashDir()): string {
	return trashManifestDirFor(trashDir);
}

export interface RecordTrashOptions {
	trashDir?: string;
	manifestDir?: string;
	tool: string;
	sessionId: string;
	entries: TrashEntry[];
	now?: Date;
}

/** 写一批回收清单(原子写、0600/0700);没有成功移动的条目时不写 */
export async function recordTrashBatch(options: RecordTrashOptions): Promise<TrashBatch | undefined> {
	if (options.entries.length === 0) return undefined;
	const trashDir = resolve(options.trashDir ?? resolveTrashDir());
	const manifestDir = options.manifestDir ?? trashManifestDir(trashDir);
	await ensurePrivateDir(manifestDir);
	const now = options.now ?? new Date();
	const stamp = now.toISOString().replace(/[:.]/g, "-");
	let id = stamp;
	let n = 2;
	while (existsSync(join(manifestDir, `${id}.json`))) id = `${stamp}-${n++}`;
	const batch: TrashBatch = {
		version: TRASH_MANIFEST_VERSION,
		id,
		createdAt: now.toISOString(),
		tool: options.tool,
		sessionId: options.sessionId,
		trashDir,
		entries: options.entries,
	};
	const targetPath = join(manifestDir, `${id}.json`);
	await writeFileAtomic(targetPath, `${JSON.stringify(batch, null, 2)}\n`);
	ensurePrivateFileSync(targetPath);
	return batch;
}

function isTrashBatch(value: unknown): value is TrashBatch {
	if (!value || typeof value !== "object") return false;
	const batch = value as Partial<TrashBatch>;
	return (
		batch.version === TRASH_MANIFEST_VERSION &&
		typeof batch.id === "string" &&
		typeof batch.createdAt === "string" &&
		typeof batch.trashDir === "string" &&
		Array.isArray(batch.entries) &&
		batch.entries.every(
			(entry) =>
				entry &&
				typeof entry.name === "string" &&
				typeof entry.originalPath === "string" &&
				(entry.location === "trash" || entry.location === "system"),
		)
	);
}

/** 读取全部有效清单(新→旧);损坏文件忽略 */
export async function listTrashBatches(manifestDir: string = trashManifestDir()): Promise<TrashBatch[]> {
	let names: string[];
	try {
		names = (await readdir(manifestDir)).filter((name) => name.endsWith(".json"));
	} catch {
		return [];
	}
	const batches: TrashBatch[] = [];
	for (const name of names) {
		try {
			const parsed: unknown = JSON.parse(await readFile(join(manifestDir, name), "utf8"));
			if (isTrashBatch(parsed)) batches.push(parsed);
		} catch {
			/* 损坏清单不参与恢复,但别让整个命令失败 */
		}
	}
	return batches.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
}

export function manifestPath(batch: Pick<TrashBatch, "id">, manifestDir: string): string {
	return join(manifestDir, `${batch.id}.json`);
}

/** 按批次 id / 条目名 / 原文件名查找;歧义时拒绝 */
export function findTrashBatch(query: string, batches: TrashBatch[]): { batch?: TrashBatch; reason?: string } {
	const q = query.trim();
	if (!q) return { reason: "请提供要恢复的条目名或批次 id" };
	const exactId = batches.find((batch) => batch.id === q);
	if (exactId) return { batch: exactId };
	const byEntry = batches.filter((batch) => batch.entries.some((entry) => entry.name === q));
	if (byEntry.length === 1) return { batch: byEntry[0] };
	if (byEntry.length > 1) return { reason: `多个批次都含条目 ${q},请改用批次 id:${byEntry.map((b) => b.id).join(", ")}` };
	const byBase = batches.filter((batch) => batch.entries.some((entry) => basename(entry.originalPath) === q));
	if (byBase.length === 1) return { batch: byBase[0] };
	if (byBase.length > 1) return { reason: `多个批次都含同名条目 ${q},请改用批次 id:${byBase.map((b) => b.id).join(", ")}` };
	return { reason: `回收清单里没找到条目: ${q}` };
}

export interface RestoreTrashOptions {
	trashDir?: string;
	manifestDir?: string;
}

export interface RestoreTrashResult {
	ok: boolean;
	detail: string;
}

/** 整批还原内部回收条目;任何目标已存在都整批拒绝(不覆盖),中途失败回滚已移动项 */
export async function restoreTrashEntry(query: string, options: RestoreTrashOptions = {}): Promise<RestoreTrashResult> {
	const manifestDir = options.manifestDir ?? trashManifestDir(options.trashDir);
	const batches = await listTrashBatches(manifestDir);
	const found = findTrashBatch(query, batches);
	if (!found.batch) return { ok: false, detail: found.reason ?? "找不到回收条目" };
	const batch = found.batch;
	if (batch.entries.some((entry) => entry.location === "system")) {
		const allSystem = batch.entries.every((entry) => entry.location === "system");
		return {
			ok: false,
			detail: allSystem
				? `「${batch.id}」在系统回收站中,请用资源管理器/文件管理器还原(ais restore 只还原内部回收目录)`
				: `「${batch.id}」含系统回收站与内部回收条目,无法自动整批还原,请手工处理`,
		};
	}
	const dir = options.trashDir ?? batch.trashDir ?? resolveTrashDir();
	const pairs = batch.entries.map((entry) => ({ entry, source: join(dir, entry.name), target: entry.originalPath }));
	const unsafe = pairs.filter(({ entry }) => basename(entry.name) !== entry.name || entry.name.includes("..") || !entry.name);
	if (unsafe.length > 0) return { ok: false, detail: `回收清单含非法条目名,拒绝恢复: ${unsafe.map((p) => p.entry.name).join(", ")}` };
	const missing = pairs.filter(({ source }) => !existsSync(source));
	if (missing.length > 0) {
		return { ok: false, detail: `回收目录缺少条目,无法还原:${missing.map((p) => p.entry.name).join(", ")}` };
	}
	const conflicts = pairs.filter(({ target }) => existsSync(target));
	if (conflicts.length > 0) {
		return { ok: false, detail: `目标已存在,拒绝覆盖:${conflicts.map((p) => p.target).join(", ")}` };
	}
	const moved: typeof pairs = [];
	try {
		for (const pair of pairs) {
			await ensurePrivateDir(dirname(pair.target));
			await movePath(pair.source, pair.target);
			moved.push(pair);
		}
	} catch (error) {
		const rollbackErrors: string[] = [];
		for (const pair of moved.reverse()) {
			try {
				await movePath(pair.target, pair.source);
			} catch (rollbackError) {
				rollbackErrors.push(`${pair.target}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
			}
		}
		const reason = error instanceof Error ? error.message : String(error);
		const rollbackNote = rollbackErrors.length > 0 ? `;回滚失败: ${rollbackErrors.join("; ")}` : ";已回滚本次移动";
		return { ok: false, detail: `还原「${batch.id}」失败:${reason}${rollbackNote}` };
	}
	try {
		await rm(manifestPath(batch, manifestDir), { force: true });
	} catch {
		/* 已还原成功;残留清单下次因缺条目而无法重复还原 */
	}
	return {
		ok: true,
		detail: `已还原「${batch.id}」${pairs.length} 项:${pairs.map((p) => p.entry.originalPath).join(", ")}`,
	};
}
