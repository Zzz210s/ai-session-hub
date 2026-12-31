import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteSession, planDelete } from "../src/delete.ts";
import { cleanHeartbeatsDetailed, heartbeatCleanupNote, recyclePlan } from "../src/delete-exec.ts";
import { validateDeletePath, validateDeletePaths } from "../src/delete-paths.ts";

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

async function temp(prefix) {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	return { dir, cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) };
}

test("delete-paths:拒绝允许数据根之外的路径,不过实际删除", async () => {
	const allowed = await temp("ais-safe-allowed-");
	const outsideRoot = await temp("ais-safe-outside-");
	const outside = join(outsideRoot.dir, "session.jsonl");
	await writeFile(outside, "{}");
	try {
		assert.throws(() => validateDeletePath(outside, [allowed.dir]), /越界|数据根|范围/);
		const plan = await planDelete(view({ file: outside }), { allowedRoots: [allowed.dir] });
		assert.equal(plan.supported, false);
		assert.match(plan.reason, /越界|数据根|允许/);
		const result = await deleteSession(view({ file: outside }), {
			allowedRoots: [allowed.dir],
			allowSystemRecycle: false,
			trashDir: join(allowed.dir, "trash"),
		});
		assert.equal(result.ok, false);
		assert.equal(existsSync(outside), true, "越界路径不能被移走");
	} finally {
		await allowed.cleanup();
		await outsideRoot.cleanup();
	}
});

test("delete-paths:拒绝符号链接逃逸到允许数据根之外", async () => {
	const allowed = await temp("ais-link-allowed-");
	const outsideRoot = await temp("ais-link-outside-");
	const outside = join(outsideRoot.dir, "secret.jsonl");
	await writeFile(outside, "{}");
	const link = join(allowed.dir, "link.jsonl");
	try {
		try {
			await symlink(outside, link, "file");
		} catch (error) {
			const code = error?.code;
			if (code === "EPERM" || code === "EACCES" || code === "ENOTSUP") return; // Windows 未开开发者模式时无法建符号链接
			throw error;
		}
		const plan = await planDelete(view({ file: link }), { allowedRoots: [allowed.dir] });
		assert.equal(plan.supported, false);
		assert.match(plan.reason, /符号链接|越界/);
		assert.equal(existsSync(outside), true);
		assert.equal(existsSync(link), true);
	} finally {
		await allowed.cleanup();
		await outsideRoot.cleanup();
	}
});

test("delete-paths:多项路径中任一项越界时整批拒绝", async () => {
	const allowed = await temp("ais-batch-allowed-");
	const outsideRoot = await temp("ais-batch-outside-");
	const sessionFile = join(allowed.dir, "session.jsonl");
	const outsideFile = join(outsideRoot.dir, "other.jsonl");
	await writeFile(sessionFile, "{}");
	await writeFile(outsideFile, "{}");
	try {
		const checked = validateDeletePaths("pi", [sessionFile, outsideFile], { allowedRoots: [allowed.dir] });
		assert.equal(checked.ok, false);
		assert.match(checked.reason, /越界/);
		assert.equal(existsSync(sessionFile), true);
	} finally {
		await allowed.cleanup();
		await outsideRoot.cleanup();
	}
});

test("recyclePlan:注入系统回收站部分失败时从快照回滚并清理临时清单", async () => {
	const root = await temp("ais-system-rollback-");
	const first = join(root.dir, "sessions", "a.jsonl");
	const second = join(root.dir, "sessions", "b.jsonl");
	const trash = join(root.dir, "trash");
	await mkdir(join(root.dir, "sessions"), { recursive: true });
	await writeFile(first, "a");
	await writeFile(second, "b");
	try {
		const result = await recyclePlan(view({ file: first }), { supported: true, mode: "recycle", path: first, paths: [first, second] }, [first, second], {
			allowedRoots: [root.dir],
			allowSystemRecycle: true,
			trashDir: trash,
			recycle: async (source) => {
				if (source === first) {
					await rm(first, { force: true });
					return { ok: true, detail: "ok" };
				}
				return { ok: false, detail: "模拟系统回收站失败" };
			},
		});
		assert.equal(result.ok, false);
		assert.match(result.detail, /已回滚 1 项/);
		assert.match(result.detail, /模拟系统回收站失败/);
		assert.equal(existsSync(first), true, "被系统后端移走的文件要从快照还原");
		assert.equal(existsSync(second), true);
		assert.equal(existsSync(trash), false, "回滚后不留下回收清单或临时目录");
	} finally {
		await root.cleanup();
	}
});

test("heartbeat:只收集精确匹配 sessionId + tool 的记录,缺少 tool 的不算", async () => {
	const root = await temp("ais-hb-exact-");
	const live = join(root.dir, "live");
	await mkdir(live, { recursive: true });
	const file = join(root.dir, "session.jsonl");
	await writeFile(file, "{}");
	await writeFile(join(live, "pi-1.json"), JSON.stringify({ tool: "pi", pid: 1, sessionId: "sess-1" }));
	await writeFile(join(live, "claude-1.json"), JSON.stringify({ tool: "claude", pid: 2, sessionId: "sess-1" }));
	await writeFile(join(live, "legacy.json"), JSON.stringify({ pid: 3, sessionId: "sess-1" }));
	await writeFile(join(live, "notes.json"), JSON.stringify({ version: 1, tool: "pi", pid: 5, sessionId: "sess-1" }));
	await writeFile(join(live, "pi-other.json"), JSON.stringify({ tool: "pi", pid: 4, sessionId: "other" }));
	try {
		const plan = await planDelete(view({ file }), { allowedRoots: [root.dir], liveDirectory: live });
		assert.equal(plan.supported, true);
		assert.deepEqual(plan.heartbeatFiles, [join(live, "pi-1.json")]);
	} finally {
		await root.cleanup();
	}
});

test("heartbeat:清理失败只返回提示,不影响主删除结果字段", async () => {
	const root = await temp("ais-hb-fail-");
	try {
		// 传一个目录路径:unlink 必然失败(不是文件),验证失败被记录而不是抛出
		const result = await cleanHeartbeatsDetailed([root.dir]);
		assert.equal(result.cleaned, 0);
		assert.equal(result.failed.length, 1);
		assert.match(heartbeatCleanupNote(result), /心跳清理失败 1 条/);
	} finally {
		await root.cleanup();
	}
});
