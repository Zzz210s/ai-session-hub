/**
 * 磁盘缓存:TTL、格式版本、清理。
 *
 * 版本是这次加的重点:v1 的缓存里存着"会话名取第一条 session_info"推导出的旧名字,
 * 若不按版本丢弃,改完代码后旧名字还会命中(扫描缓存 TTL 24 小时)。
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CACHE_FORMAT_VERSION, clearCache, clearRefreshCache, readCache, writeCache } from "../src/cache.ts";
import { cachedScan, flushScanCache, readScanCache, resetScanCache } from "../src/scan/cache.ts";
import { pruneBoardCache, readBoardCache, writeBoardCache } from "../src/views-cache.ts";

function tempDir() {
	return mkdtempSync(join(tmpdir(), "ais-cache-"));
}

test("readCache/writeCache:写入后能读回,TTL 过期后读不到", async () => {
	const path = join(tempDir(), "c.json");
	await writeCache({ path, ttlMs: 60_000 }, { hello: "world" });
	assert.deepEqual(await readCache({ path, ttlMs: 60_000 }), { hello: "world" });
	assert.equal(await readCache({ path, ttlMs: 0 }), undefined, "TTL=0 视为禁用");
});

test("格式版本不符 → 当作未命中(这是旧名字能活 24 小时的原因)", async () => {
	const dir = tempDir();
	const path = join(dir, "c.json");
	await writeCache({ path, ttlMs: 60_000 }, { name: "新" });
	assert.deepEqual(await readCache({ path, ttlMs: 60_000 }), { name: "新" });

	// 模拟磁盘上是上一个格式版本写的值
	writeFileSync(path, JSON.stringify({ at: Date.now(), version: CACHE_FORMAT_VERSION - 1, value: { name: "旧" } }), "utf8");
	assert.equal(await readCache({ path, ttlMs: 60_000 }), undefined);

	// 更老的格式连 version 字段都没有
	writeFileSync(path, JSON.stringify({ at: Date.now(), value: { name: "更旧" } }), "utf8");
	assert.equal(await readCache({ path, ttlMs: 60_000 }), undefined);
});

test("扫描缓存:版本不符时整份丢弃,相符时正常读回", async () => {
	const dir = tempDir();
	const path = join(dir, "sessions.json");
	const entries = { "f.jsonl|10|20": { size: 10, mtimeMs: 20, value: { name: "会话" } } };

	writeFileSync(path, JSON.stringify({ entries }), "utf8");
	assert.deepEqual(await readScanCache(path), {}, "旧格式(无 version)必须被忽略");

	writeFileSync(path, JSON.stringify({ version: CACHE_FORMAT_VERSION, entries }), "utf8");
	assert.deepEqual(await readScanCache(path), entries);
});

test("clearCache:清空指定缓存目录(顺带守住曾用 path.join 但没导入 path 的崩溃)", async () => {
	const dir = tempDir();
	writeFileSync(join(dir, "a.json"), "{}", "utf8");
	writeFileSync(join(dir, "b.json"), "{}", "utf8");
	await clearCache(dir);
	assert.deepEqual(readdirSync(dir), [], "目录被清空");
	assert.ok(!existsSync(join(dir, "a.json")));
	await clearCache(join(dir, "不存在的目录")); // 不该抛错
});

test("clearRefreshCache:只清会话/视图缓存与过期 tmp,保留 live.json 和无关文件", async () => {
	const dir = tempDir();
	writeFileSync(join(dir, "sessions.json"), "{}", "utf8");
	writeFileSync(join(dir, "views.json"), "{}", "utf8");
	writeFileSync(join(dir, "live.json"), "{\"keep\":true}", "utf8");
	writeFileSync(join(dir, "keep.txt"), "keep", "utf8");
	writeFileSync(join(dir, "old.tmp"), "old", "utf8");
	writeFileSync(join(dir, "fresh.tmp"), "fresh", "utf8");
	const old = new Date(Date.now() - 3 * 60 * 60_000);
	utimesSync(join(dir, "old.tmp"), old, old);

	const result = await clearRefreshCache(dir, { maxTempAgeMs: 60 * 60_000 });
	assert.deepEqual(result.removed, ["sessions.json", "views.json"]);
	assert.deepEqual(result.staleTemps, ["old.tmp"]);
	assert.deepEqual(readdirSync(dir).sort(), ["fresh.tmp", "keep.txt", "live.json"]);
	assert.equal(JSON.parse(readFileSync(join(dir, "live.json"), "utf8")).keep, true, "live.json 必须保留");
	await clearRefreshCache(join(dir, "不存在的目录")); // 不该抛错
});

test("cachedScan:文件没变时不该重算(这条能抓出“stat 没导入 → 缓存静默失效”)", async () => {
	const dir = tempDir();
	const file = join(dir, "s.jsonl");
	writeFileSync(file, "line1" + String.fromCharCode(10), "utf8");
	let computes = 0;
	const compute = async () => {
		computes++;
		return { name: `第 ${computes} 次` };
	};
	const first = await cachedScan(file, compute);
	const second = await cachedScan(file, compute);
	assert.equal(computes, 1, "第二次必须命中缓存");
	assert.deepEqual(second, first);

	// 文件变化(size 或 mtime)后必须重算
	writeFileSync(file, "line1" + String.fromCharCode(10) + "line2" + String.fromCharCode(10), "utf8");
	await cachedScan(file, compute);
	assert.equal(computes, 2, "指纹变了要重算");

	// 拿不到指纹(文件不存在)时退化为直接计算,不缓存也不抛错
	const missing = join(dir, "nope.jsonl");
	assert.deepEqual(await cachedScan(missing, compute), { name: "第 3 次" });
	assert.equal(computes, 3);
	assert.ok(!existsSync(missing));
	assert.ok(statSync(file).size > 0);
});

test("pruneBoardCache:删除会话后把磁盘快照里的那条抹掉(不然下次首帧又摆出来)", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ais-board-"));
	const path = join(dir, "views.json");
	const record = (id, tool, file) => ({ id, tool, file, name: id, cwd: "C:/w", state: "stored", updatedAt: new Date(), createdAt: new Date() });
	await writeBoardCache(path, {
		signature: "sig-1",
		at: Date.now(),
		sessions: [record("keep", "pi", "C:/a.jsonl"), record("gone", "pi", "C:/b.jsonl"), record("same-id", "claude", "C:/c.jsonl"), record("same-id", "pi", "C:/d.jsonl")],
	});
	const removed = await pruneBoardCache([{ id: "gone", tool: "pi" }, { id: "same-id", tool: "pi" }], path);
	assert.equal(removed, 2, "应当只抹掉 pi 的那两条");
	const after = await readBoardCache(path);
	assert.deepEqual(after.sessions.map((s) => s.id + ":" + s.tool).sort(), ["keep:pi", "same-id:claude"], "同 id 不同工具的那条必须留着");
	assert.equal(after.signature, "sig-1", "签名不动:该重扫时仍会重扫");
});

test("flushScanCache:无变更不重写磁盘,新扫描结果才落盘", async () => {
	const oldDir = process.env.AIS_CACHE_DIR;
	const dir = tempDir();
	process.env.AIS_CACHE_DIR = dir;
	try {
		resetScanCache();
		const path = join(dir, "sessions.json");
		writeFileSync(path, "sentinel", "utf8");
		await flushScanCache();
		assert.equal(readFileSync(path, "utf8"), "sentinel", "未载入/无脏数据时不能整文件重写");

		const file = join(dir, "fresh.jsonl");
		writeFileSync(file, "fresh", "utf8");
		await cachedScan(file, async () => ({ fresh: true }));
		await flushScanCache();
		const raw = JSON.parse(readFileSync(path, "utf8"));
		assert.equal(raw.version, CACHE_FORMAT_VERSION);
		assert.ok(Object.keys(raw.entries).some((key) => key.startsWith(`${file}|`)), "脏数据应落盘");

		writeFileSync(path, "sentinel-2", "utf8");
		await flushScanCache();
		assert.equal(readFileSync(path, "utf8"), "sentinel-2", "落盘后 dirty 复位,第二次 flush 不再重写");
	} finally {
		resetScanCache();
		if (oldDir === undefined) delete process.env.AIS_CACHE_DIR;
		else process.env.AIS_CACHE_DIR = oldDir;
	}
});

test("scan cache:同一文件多次变化只保留最新指纹,内存与 sessions.json 不再单文件累积", async () => {
	const oldDir = process.env.AIS_CACHE_DIR;
	const dir = tempDir();
	process.env.AIS_CACHE_DIR = dir;
	try {
		resetScanCache();
		const file = join(dir, "grow.jsonl");
		writeFileSync(file, "a", "utf8");
		assert.deepEqual(await cachedScan(file, async () => 1), 1);
		writeFileSync(file, "abcdef", "utf8");
		assert.deepEqual(await cachedScan(file, async () => 2), 2);
		await flushScanCache();
		const raw = JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8"));
		const keys = Object.keys(raw.entries).filter((key) => key.startsWith(`${file}|`));
		assert.equal(keys.length, 1, "同一文件旧指纹必须被替换");
		assert.deepEqual(raw.entries[keys[0]].value, 2);
		assert.equal(raw.entries[keys[0]].size, 6);
	} finally {
		resetScanCache();
		if (oldDir === undefined) delete process.env.AIS_CACHE_DIR;
		else process.env.AIS_CACHE_DIR = oldDir;
	}
});

test("scan cache:载入旧缓存时按文件去重并限制为 800 条", async () => {
	const oldDir = process.env.AIS_CACHE_DIR;
	const dir = tempDir();
	process.env.AIS_CACHE_DIR = dir;
	try {
		resetScanCache();
		const path = join(dir, "sessions.json");
		const seeded = join(dir, "legacy.jsonl");
		const entries = {};
		entries[`${seeded}|1|100`] = { size: 1, mtimeMs: 100, value: "old" };
		entries[`${seeded}|2|99999`] = { size: 2, mtimeMs: 99999, value: "latest" };
		for (let i = 0; i < 820; i++) entries[`${join(dir, `f${i}.jsonl`)}|1|${i + 300}`] = { size: 1, mtimeMs: i + 300, value: i };
		writeFileSync(path, JSON.stringify({ version: CACHE_FORMAT_VERSION, entries }), "utf8");
		const fresh = join(dir, "fresh.jsonl");
		writeFileSync(fresh, "x", "utf8");
		await cachedScan(fresh, async () => "fresh");
		await flushScanCache();
		const after = JSON.parse(readFileSync(path, "utf8"));
		const seededKeys = Object.keys(after.entries).filter((key) => key.startsWith(`${seeded}|`));
		assert.equal(seededKeys.length, 1, "旧版本遗留的同文件重复指纹应合并");
		assert.equal(after.entries[seededKeys[0]].value, "latest", "同文件保留 mtime 最新的一条");
		assert.equal(Object.keys(after.entries).length, 800, "总条目数不得超过上限");
	} finally {
		resetScanCache();
		if (oldDir === undefined) delete process.env.AIS_CACHE_DIR;
		else process.env.AIS_CACHE_DIR = oldDir;
	}
});

test("resetScanCache:清掉进程内条目,下一次重新计算而不是内存命中", async () => {
	const oldDir = process.env.AIS_CACHE_DIR;
	const dir = tempDir();
	process.env.AIS_CACHE_DIR = dir;
	try {
		resetScanCache();
		const file = join(dir, "memory.jsonl");
		writeFileSync(file, "one", "utf8");
		let computes = 0;
		const compute = async () => ({ computes: ++computes });
		await cachedScan(file, compute);
		await cachedScan(file, compute);
		assert.equal(computes, 1, "未清内存前命中缓存");
		resetScanCache();
		await cachedScan(file, compute);
		assert.equal(computes, 2, "清掉内存后必须重新计算");
	} finally {
		resetScanCache();
		if (oldDir === undefined) delete process.env.AIS_CACHE_DIR;
		else process.env.AIS_CACHE_DIR = oldDir;
	}
});
