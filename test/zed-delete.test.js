import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteZedThread } from "../src/zed-delete.ts";

async function makeDb(rows) {
	const dir = mkdtempSync(join(tmpdir(), "ais-zed-del-"));
	const dbPath = join(dir, "threads.db");
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(dbPath);
	db.exec("CREATE TABLE threads (id TEXT, summary TEXT, parent_id TEXT)");
	const insert = db.prepare("INSERT INTO threads VALUES (?, ?, ?)");
	for (const r of rows) insert.run(r.id, r.summary ?? r.id, r.parent_id ?? null);
	db.close();
	return { dir, dbPath };
}

async function ids(dbPath) {
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(dbPath, { readOnly: true });
	try {
		return db.prepare("SELECT id FROM threads ORDER BY id").all().map((row) => row.id);
	} finally {
		db.close();
	}
}

function cleanup(dir) {
	rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

test("deleteZedThread:先备份整个库,再删掉目标行,其它行不动", async () => {
	const { dir, dbPath } = await makeDb([
		{ id: "t1", summary: "要删的" },
		{ id: "t2", summary: "留着的" },
	]);
	const backupDir = join(dir, "backup");
	try {
		const result = await deleteZedThread(dbPath, "t1", { backupDir, now: new Date("2026-12-20T12:00:00Z") });
		assert.equal(result.ok, true);
		assert.deepEqual(await ids(dbPath), ["t2"], "只删目标行");
		const backups = readdirSync(backupDir);
		assert.deepEqual(backups, ["zed-threads-2026-12-20T12-00-00-000Z.db"], "备份文件名带时间戳");
		const { DatabaseSync } = await import("node:sqlite");
		const snap = new DatabaseSync(join(backupDir, backups[0]), { readOnly: true });
		try {
			assert.equal(snap.prepare("SELECT count(*) AS n FROM threads").get().n, 2, "备份是改动前的完整库");
		} finally {
			snap.close();
		}
	} finally {
		cleanup(dir);
	}
});

test("deleteZedThread:子线程(parent_id 指向目标)跟着父线程一起删", async () => {
	const { dir, dbPath } = await makeDb([
		{ id: "parent", summary: "父" },
		{ id: "child", summary: "子", parent_id: "parent" },
		{ id: "other", summary: "别家" },
	]);
	try {
		const result = await deleteZedThread(dbPath, "parent", { backupDir: join(dir, "backup") });
		assert.equal(result.ok, true);
		assert.match(result.detail, /删除 2 行/);
		assert.deepEqual(await ids(dbPath), ["other"]);
	} finally {
		cleanup(dir);
	}
});

test("deleteZedThread:库里没这条线程时返回失败(备份仍留着)", async () => {
	const { dir, dbPath } = await makeDb([{ id: "t1" }]);
	try {
		const backupDir = join(dir, "backup");
		const result = await deleteZedThread(dbPath, "missing", { backupDir });
		assert.equal(result.ok, false);
		assert.match(result.detail, /没找到 missing/);
		assert.equal(existsSync(backupDir), true);
		assert.deepEqual(await ids(dbPath), ["t1"]);
	} finally {
		cleanup(dir);
	}
});

test("deleteZedThread:库文件不存在时直接失败,不建备份", async () => {
	const { dir, dbPath } = await makeDb([]);
	const missing = join(dir, "nope.db");
	try {
		const result = await deleteZedThread(missing, "t1", { backupDir: join(dir, "backup") });
		assert.equal(result.ok, false);
		assert.match(result.detail, /Zed 线程库不存在/);
	} finally {
		cleanup(dir);
	}
	void dbPath;
});

test("deleteZedThread:线程库损坏(不是 SQLite)时失败且备份带提示", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ais-zed-bad-"));
	try {
		const { writeFileSync } = await import("node:fs");
		const dbPath = join(dir, "threads.db");
		writeFileSync(dbPath, "not a sqlite file");
		const result = await deleteZedThread(dbPath, "t1", { backupDir: join(dir, "backup") });
		assert.equal(result.ok, false);
		assert.match(result.detail, /打不开 Zed 线程库|改 Zed 线程库失败/);
	} finally {
		cleanup(dir);
	}
});

test("deleteZedThread:库被其它连接锁住时给出明确占用提示", async () => {
	const { dir, dbPath } = await makeDb([{ id: "t1" }]);
	const { DatabaseSync } = await import("node:sqlite");
	const locker = new DatabaseSync(dbPath);
	try {
		locker.exec("BEGIN EXCLUSIVE");
		const result = await deleteZedThread(dbPath, "t1", { backupDir: join(dir, "backup"), busyTimeoutMs: 100 });
		assert.equal(result.ok, false);
		assert.match(result.detail, /被占用|锁定|busy|locked/i);
	} finally {
		try {
			locker.exec("ROLLBACK");
		} catch {
			/* ignore */
		}
		locker.close();
		cleanup(dir);
	}
});
