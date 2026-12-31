import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteSession } from "../src/delete.ts";
import { recyclePlan } from "../src/delete-exec.ts";
import { trashManifestDir } from "../src/trash.ts";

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

test("deleteSession:内部回收写清单(原路径/工具/时间/条目/大小),清单不混进回收目录", async () => {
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
});

test("recyclePlan:多路径删除写同一批清单", async () => {
	const { root, sessions, trashDir, liveDir } = await fixture();
	const first = join(sessions, "first.jsonl");
	const second = join(sessions, "second.jsonl");
	await writeFile(first, "first");
	await writeFile(second, "second");
	const result = await recyclePlan(view({ file: first }), { supported: true, mode: "trash", path: first, paths: [first, second] }, [first, second], {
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
	assert.deepEqual(batch.entries.map((entry) => entry.originalPath).sort(), [first, second].sort());
});

test("系统回收站成功也写清单", async () => {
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
});
