/**
 * Zed 线程删除:先用 SQLite 的 VACUUM INTO 做一致性快照备份并 quick_check,再事务删行。
 * VACUUM INTO 会把 WAL 里已提交的数据一起写进单文件快照,不需要再复制 -wal/-shm。
 * 备份落在 ~/.ai-session-hub/backup/;删父线程时连带子线程(parent_id)。
 */

import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CliResult } from "./cli-run.ts";
import { backupDir as resolveBackupDir } from "./paths.ts";

export function zedBackupDir(): string {
	return resolveBackupDir();
}

function backupStamp(now: Date): string {
	return now.toISOString().replace(/[:.]/g, "-");
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export interface ZedDeleteDeps {
	backupDir?: string;
	now?: Date;
}

export async function deleteZedThread(dbPath: string, id: string, deps: ZedDeleteDeps = {}): Promise<CliResult> {
	if (!dbPath || !existsSync(dbPath)) return { ok: false, detail: `Zed 线程库不存在: ${dbPath || "(空)"}` };
	const dir = deps.backupDir ?? zedBackupDir();
	const stamp = backupStamp(deps.now ?? new Date());
	let backup = join(dir, `zed-threads-${stamp}.db`);
	let n = 2;
	while (existsSync(backup)) backup = join(dir, `zed-threads-${stamp}-${n++}.db`);

	const { DatabaseSync } = await import("node:sqlite");
	let db: InstanceType<typeof DatabaseSync>;
	try {
		db = new DatabaseSync(dbPath);
	} catch (error) {
		return { ok: false, detail: `打不开 Zed 线程库: ${message(error)}` };
	}
	try {
		try {
			await mkdir(dir, { recursive: true, mode: 0o700 });
		} catch (error) {
			return { ok: false, detail: `备份 Zed 线程库失败,未改动: ${message(error)}` };
		}
		try {
			db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
		} catch (error) {
			await rm(backup, { force: true }).catch(() => undefined);
			return { ok: false, detail: `打不开 Zed 线程库(一致性快照备份失败,未改动): ${message(error)}` };
		}
		try {
			const check = new DatabaseSync(backup, { readOnly: true });
			try {
				const row = check.prepare("PRAGMA quick_check").get() as Record<string, unknown> | undefined;
				const verdict = row ? Object.values(row)[0] : undefined;
				if (String(verdict).toLowerCase() !== "ok") throw new Error(`quick_check 返回 ${verdict === undefined ? "(空)" : String(verdict)}`);
			} finally {
				check.close();
			}
		} catch (error) {
			await rm(backup, { force: true }).catch(() => undefined);
			return { ok: false, detail: `打不开 Zed 线程库(备份 quick_check 校验失败,未改动): ${message(error)}` };
		}

		try {
			db.exec("BEGIN IMMEDIATE");
			const info = db.prepare("DELETE FROM threads WHERE id = ? OR parent_id = ?").run(id, id);
			db.exec("COMMIT");
			const changes = Number(info.changes ?? 0);
			if (changes === 0) return { ok: false, detail: `Zed 线程库里没找到 ${id}(备份: ${backup})` };
			return { ok: true, detail: `已从 Zed 线程库删除 ${changes} 行(备份: ${backup};Zed 运行中需重启后才会刷新列表)` };
		} catch (error) {
			try {
				db.exec("ROLLBACK");
			} catch {
				/* 事务未开或已回滚 */
			}
			return { ok: false, detail: `改 Zed 线程库失败(备份: ${backup}): ${message(error)}` };
		}
	} finally {
		db.close();
	}
}
