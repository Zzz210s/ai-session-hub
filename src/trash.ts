/**
 * 内部回收目录清单。
 *
 * 清单放在回收目录的兄弟目录 `<trash>-manifests/<批次>.json`,不混进回收目录:
 * 回收目录里仍只有被移动的条目,兼容既有计数/命名约定。
 * 每批记录:批次 id、时间、工具、会话 id、每条原路径/回收名/大小/位置。
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { ensurePrivateDir, ensurePrivateFileSync, writeFileAtomic } from "./fs-atomic.ts";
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
