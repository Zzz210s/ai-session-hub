import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteSession } from "../src/delete.ts";
import { restoreTrashEntry, trashManifestDir } from "../src/trash.ts";

const view = (overrides = {}) => ({
	tool: "pi",
	id: "sess-1",
	file: "",
	cwd: "C:/work",
	name: "demo",
	topic: "demo",
	firstMessage: "",
	createdAt: new Date(),
	updatedAt: new Date(),
	state: "stored",
	attention: false,
	...overrides,
});

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "ais-trash-"));
	const sessions = join(root, "sessions");
	const trashDir = join(root, "trash");
	const liveDir = join(root, "live");
	await mkdir(sessions, { recursive: true });
	await mkdir(liveDir, { recursive: true });
	const sessionFile = join(sessions, "session.jsonl");
	await writeFile(sessionFile, '{"type":"session"}\n');
	return { root, sessions, trashDir, liveDir, sessionFile };
}

async function manifestFiles(trashDir) {
	try {
		return (await readdir(trashManifestDir(trashDir))).filter((name) => name.endsWith(".json"));
	} catch {
		return [];
	}
}

test("deleteSession:内部回收写清单(原路径/工具/时间/条目/大小),restore 按条目名还原", async () => {
	const { root, trashDir, liveDir, sessionFile } = await fixture();
	const result = await deleteSession(view({ file: sessionFile }), {
		allowSystemRecycle: false,
		trashDir,
		liveDirectory: liveDir,
		allowedRoots: [root],
	});
	assert.equal(result.ok, true);
	assert.match(result.detail, /已移入回收目录/);
	assert.equal(existsSync(sessionFile), false);
	const manifestDir = trashManifestDir(trashDir);
	const files = await manifestFiles(trashDir);
	assert.equal(files.length, 1, "一次删除写一个清单");
	const batch = JSON.parse(await readFile(join(manifestDir, files[0]), "utf8"));
	assert.equal(batch.entries.length, 1);
	assert.equal(batch.entries[0].originalPath, sessionFile);
	assert.equal(batch.entries[0].location, "trash");
	assert.equal(batch.tool, "pi");
	assert.equal(batch.sessionId, "sess-1");
	assert.equal(batch.entries[0].sizeBytes, '{"type":"session"}\n'.length);
	assert.ok(Number.isFinite(Date.parse(batch.createdAt)));
	const names = await readdir(trashDir);
	assert.equal(names.includes(files[0]), false, "清单不混进回收目录");

	const restored = await restoreTrashEntry("session.jsonl", { trashDir });
	assert.equal(restored.ok, true);
	assert.match(restored.detail, /已还原/);
	assert.equal(await readFile(sessionFile, "utf8"), '{"type":"session"}\n');
	assert.deepEqual(await readdir(trashDir), []);
	assert.deepEqual(await manifestFiles(trashDir), []);
	assert.equal((await restoreTrashEntry("session.jsonl", { trashDir })).ok, false);
});

test("restoreTrashEntry:目标已存在时拒绝覆盖,整批保留且清单不丢", async () => {
	const { root, trashDir, liveDir, sessionFile } = await fixture();
	const deleted = await deleteSession(view({ file: sessionFile }), {
		allowSystemRecycle: false,
		trashDir,
		liveDirectory: liveDir,
		allowedRoots: [root],
	});
	assert.equal(deleted.ok, true);
	await writeFile(sessionFile, "new-content");
	const restored = await restoreTrashEntry("session.jsonl", { trashDir });
	assert.equal(restored.ok, false);
	assert.match(restored.detail, /目标已存在|拒绝覆盖/);
	assert.equal(await readFile(sessionFile, "utf8"), "new-content");
	assert.equal((await readdir(trashDir)).length, 1);
	assert.equal((await manifestFiles(trashDir)).length, 1);
});

test("restoreTrashEntry:回收目录缺条目时失败并说明,不删除清单", async () => {
	const { root, trashDir, liveDir, sessionFile } = await fixture();
	const deleted = await deleteSession(view({ file: sessionFile }), {
		allowSystemRecycle: false,
		trashDir,
		liveDirectory: liveDir,
		allowedRoots: [root],
	});
	assert.equal(deleted.ok, true);
	for (const name of await readdir(trashDir)) await rm(join(trashDir, name), { recursive: true, force: true });
	const restored = await restoreTrashEntry("session.jsonl", { trashDir });
	assert.equal(restored.ok, false);
	assert.match(restored.detail, /缺少条目/);
	assert.equal((await manifestFiles(trashDir)).length, 1);
});

test("DSH 多路径删除写同一批清单,restore 按批次 id 整批还原", async () => {
	const { root, trashDir, liveDir } = await fixture();
	const sessionDir = join(root, "dsh-session");
	const metaFile = join(root, "meta.json");
	await mkdir(sessionDir, { recursive: true });
	await writeFile(join(sessionDir, "body.jsonl"), "body");
	await writeFile(metaFile, '{"id":"dsh-1"}');
	const result = await deleteSession(view({ tool: "dsh", id: "dsh-1", file: sessionDir, metaFile }), {
		allowSystemRecycle: false,
		trashDir,
		liveDirectory: liveDir,
		allowedRoots: [root],
	});
	assert.equal(result.ok, true);
	const manifestDir = trashManifestDir(trashDir);
	const files = await manifestFiles(trashDir);
	assert.equal(files.length, 1);
	const batch = JSON.parse(await readFile(join(manifestDir, files[0]), "utf8"));
	assert.equal(batch.entries.length, 2);
	assert.deepEqual(batch.entries.map((entry) => entry.originalPath).sort(), [metaFile, sessionDir].sort());
	const restored = await restoreTrashEntry(batch.id, { trashDir });
	assert.equal(restored.ok, true);
	assert.equal(existsSync(sessionDir), true);
	assert.equal(existsSync(metaFile), true);
	assert.equal(await readFile(metaFile, "utf8"), '{"id":"dsh-1"}');
	assert.deepEqual(await manifestFiles(trashDir), []);
});

test("系统回收站成功也写清单,但 ais restore 引导去系统回收站还原", async () => {
	const { root, trashDir, liveDir, sessionFile } = await fixture();
	const result = await deleteSession(view({ file: sessionFile }), {
		allowSystemRecycle: true,
		recycleMany: async (paths) => new Map(await Promise.all(paths.map(async (path) => [path, { ok: true, detail: "ok" }]))),
		trashDir,
		liveDirectory: liveDir,
		allowedRoots: [root],
	});
	assert.equal(result.ok, true);
	const files = await manifestFiles(trashDir);
	assert.equal(files.length, 1);
	const batch = JSON.parse(await readFile(join(trashManifestDir(trashDir), files[0]), "utf8"));
	assert.equal(batch.entries[0].location, "system");
	const restored = await restoreTrashEntry(batch.id, { trashDir });
	assert.equal(restored.ok, false);
	assert.match(restored.detail, /系统回收站|资源管理器|文件管理器/);
});
