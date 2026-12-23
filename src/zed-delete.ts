/**
 * Zed 线程删除:先备份整个 threads.db,再用 SQLite 事务删掉这一行(连同它的子线程)。
 *
 * 不备份就改库等于拿应用数据赌 SQLite 锁;备份落在 ~/.ai-session-hub/backup/。
 * 子线程(agent 派生,parent_id 指向父线程)在 Zed 面板里是嵌套显示的,父线程删了
 * 它们就成了孤儿行,所以一起删。
 */

import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { CliResult } from "./cli-run.ts";
import { backupDir as resolveBackupDir } from "./paths.ts";

export function zedBackupDir(): string {
	return resolveBackupDir();
}

function backupStamp(now: Date): string {
	return now.toISOString().replace(/[:.]/g, "-");
}

export interface ZedDeleteDeps {
	backupDir?: string;
	now?: Date;
}

export async function deleteZedThread(dbPath: string, id: string, deps: ZedDeleteDeps = {}): Promise<CliResult> {
	if (!dbPath || !existsSync(dbPath)) return { ok: false, detail: `Zed 线程库不存在: ${dbPath || "(空)"}` };
	const dir = deps.backupDir ?? zedBackupDir();
	const backup = join(dir, `zed-threads-${backupStamp(deps.now ?? new Date())}.db`);
	try {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await copyFile(dbPath, backup);
		// WAL 模式下未合并的改动在 -wal 里:备份也带上,否则备份与库不一致(缺就跳过)
		for (const suffix of ["-wal", "-shm"]) {
			if (existsSync(`${dbPath}${suffix}`)) await copyFile(`${dbPath}${suffix}`, `${backup}${suffix}`).catch(() => undefined);
		}
	} catch (error) {
		return { ok: false, detail: `备份 Zed 线程库失败,未改动: ${error instanceof Error ? error.message : String(error)}` };
	}
	try {
		const { DatabaseSync } = await import("node:sqlite");
		const db = new DatabaseSync(dbPath);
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
			return { ok: false, detail: `改 Zed 线程库失败(备份: ${backup}): ${error instanceof Error ? error.message : String(error)}` };
		} finally {
			db.close();
		}
	} catch (error) {
		return { ok: false, detail: `打不开 Zed 线程库: ${error instanceof Error ? error.message : String(error)}` };
	}
}
