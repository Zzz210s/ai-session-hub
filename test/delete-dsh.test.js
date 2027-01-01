import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteSession, planDelete } from "../src/delete.ts";

function makeDshFixture() {
	const root = mkdtempSync(join(tmpdir(), "ais-dsh-del-"));
	const home = join(root, "dsh");
	const id = "dsh-session-1";
	const slug = "--C-work--";
	const dir = join(home, "sessions", slug, id);
	const metaDir = join(home, "storages", "session_projcache", "sessions");
	const meta = join(metaDir, `${id}.json`);
	mkdirSync(dir, { recursive: true });
	mkdirSync(metaDir, { recursive: true });
	writeFileSync(join(dir, "session.v4.jsonl.zstd"), Buffer.alloc(16));
	writeFileSync(meta, JSON.stringify({ record: { rows: { title: { val: "dsh 测试" } } } }));
	const view = {
		tool: "dsh",
		id,
		file: dir,
		metaFile: meta,
		cwd: "C:\\work",
		name: "dsh 测试",
		topic: "dsh 测试",
		firstMessage: "",
		createdAt: new Date(),
		updatedAt: new Date(),
		state: "stored",
	};
	return { root, home, dir, meta, view, roots: [join(home, "sessions"), metaDir], trash: join(root, "trash") };
}

test("planDelete:dsh 同时移走会话目录和 session_projcache 元数据", async () => {
	const f = makeDshFixture();
	try {
		const plan = await planDelete(f.view, { allowedRoots: f.roots, liveDirectory: join(f.root, "live") });
		assert.equal(plan.supported, true);
		assert.deepEqual(plan.paths, [f.dir, f.meta]);
	} finally {
		rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});

test("deleteSession:dsh 用内部回收目录移走两个路径", async () => {
	const f = makeDshFixture();
	try {
		const result = await deleteSession(f.view, {
			allowedRoots: f.roots,
			trashDir: f.trash,
			liveDirectory: join(f.root, "live"),
			allowSystemRecycle: false,
		});
		assert.equal(result.ok, true, result.detail);
		assert.equal(existsSync(f.dir), false);
		assert.equal(existsSync(f.meta), false);
	} finally {
		rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});

test("planDelete:dsh 两个路径都不存在时明确说明无需删除", async () => {
	const root = mkdtempSync(join(tmpdir(), "ais-dsh-del-missing-"));
	try {
		const plan = await planDelete({ ...makeDshFixture().view, file: join(root, "nope"), metaFile: join(root, "nope.json") }, { allowedRoots: [root] });
		assert.equal(plan.supported, false);
		assert.match(plan.reason, /不存在/);
	} finally {
		rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});
