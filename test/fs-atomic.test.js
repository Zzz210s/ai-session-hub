import assert from "node:assert/strict";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	cleanupStaleTemps,
	cleanupStaleTempsSync,
	writeFileAtomic,
	writeFileAtomicSync,
	withFileLock,
	withFileLockSync,
} from "../src/fs-atomic.ts";

function tempDir() {
	return mkdtempSync(join(tmpdir(), "ais-atomic-"));
}

test("writeFileAtomicSync:写入并替换目标,不留下临时文件", () => {
	const dir = tempDir();
	const target = join(dir, "config.json");
	writeFileAtomicSync(target, "first\n");
	assert.equal(readFileSync(target, "utf8"), "first\n");
	writeFileAtomicSync(target, "second\n");
	assert.equal(readFileSync(target, "utf8"), "second\n");
	assert.deepEqual(readdirSync(dir), ["config.json"]);
	if (process.platform !== "win32") assert.equal(statSync(target).mode & 0o777, 0o600);
});

test("writeFileAtomic:异步写入并替换目标,不留下临时文件", async () => {
	const dir = tempDir();
	const target = join(dir, "cache.json");
	await writeFileAtomic(target, JSON.stringify({ a: 1 }));
	await writeFileAtomic(target, JSON.stringify({ a: 2 }));
	assert.equal(readFileSync(target, "utf8"), JSON.stringify({ a: 2 }));
	assert.deepEqual(readdirSync(dir), ["cache.json"]);
	if (process.platform !== "win32") assert.equal(statSync(join(dir, "cache.json")).mode & 0o777, 0o600);
});

test("cleanupStaleTemps:只清超过年龄的 *.tmp,保留新鲜临时文件和其他文件", async () => {
	const dir = tempDir();
	const oldTmp = join(dir, "old.tmp");
	const freshTmp = join(dir, "fresh.tmp");
	const keep = join(dir, "keep.json");
	writeFileSync(oldTmp, "old");
	writeFileSync(freshTmp, "fresh");
	writeFileSync(keep, "{}");
	const oldTime = new Date(Date.now() - 3 * 60 * 60_000);
	utimesSync(oldTmp, oldTime, oldTime);
	const removed = await cleanupStaleTemps(dir, 60 * 60_000);
	assert.deepEqual(removed, ["old.tmp"]);
	assert.equal(existsSync(oldTmp), false);
	assert.equal(existsSync(freshTmp), true);
	assert.equal(existsSync(keep), true);

	const removedSync = cleanupStaleTempsSync(dir, 0, Date.now() + 1000);
	assert.deepEqual(removedSync, ["fresh.tmp"]);
	assert.deepEqual(readdirSync(dir), ["keep.json"]);
});

test("withFileLockSync:串行执行且超时可恢复残留锁", () => {
	const dir = tempDir();
	const lock = join(dir, "config.lock");
	const events = [];
	withFileLockSync(lock, () => events.push("a"));
	assert.equal(existsSync(lock), false, "释放后锁文件删除");
	withFileLockSync(lock, () => events.push("b"));
	assert.deepEqual(events, ["a", "b"]);

	writeFileSync(lock, "stale");
	assert.throws(
		() => withFileLockSync(lock, () => "never", { timeoutMs: 30, staleMs: 5000, pollMs: 5 }),
		/等待文件锁超时/,
	);
	const old = new Date(Date.now() - 10_000);
	utimesSync(lock, old, old);
	assert.equal(withFileLockSync(lock, () => "ok", { timeoutMs: 100, staleMs: 1000, pollMs: 5 }), "ok");
	assert.equal(existsSync(lock), false);
});

test("withFileLock:并发调用串行化,可抢占过期锁", async () => {
	const dir = tempDir();
	const lock = join(dir, "state.lock");
	let active = 0;
	let maxActive = 0;
	await Promise.all(
		Array.from({ length: 5 }, (_, index) =>
			withFileLock(
				lock,
				async () => {
					active++;
					maxActive = Math.max(maxActive, active);
					await new Promise((resolve) => setTimeout(resolve, 5));
					active--;
					return index;
				},
				{ timeoutMs: 1000, staleMs: 5000, pollMs: 2 },
			),
		),
	);
	assert.equal(maxActive, 1, "同一时刻只允许一个持锁者");
	assert.equal(existsSync(lock), false);

	writeFileSync(lock, "stale");
	const old = new Date(Date.now() - 10_000);
	utimesSync(lock, old, old);
	assert.equal(await withFileLock(lock, () => "recovered", { timeoutMs: 100, staleMs: 1000, pollMs: 5 }), "recovered");
});
