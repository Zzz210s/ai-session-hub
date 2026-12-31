import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readArchivePrefs, readSortMode, writeArchivePrefs, writeSortMode } from "../src/prefs.ts";

const execFileAsync = promisify(execFile);
const prefsModuleUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "prefs.ts")).href;

const tempPath = () => join(mkdtempSync(join(tmpdir(), "ais-prefs-")), "config.json");

test("readSortMode:文件不存在 / 损坏 / 没有 ui 段一律当默认", () => {
	assert.equal(readSortMode(tempPath()), "default", "文件不存在");
	const broken = tempPath();
	writeFileSync(broken, "{不是 json");
	assert.equal(readSortMode(broken), "default", "损坏的 JSON");
	const empty = tempPath();
	writeFileSync(empty, JSON.stringify({ open: { mode: "tab" } }));
	assert.equal(readSortMode(empty), "default", "没有 ui 段");
});

test("readSortMode:读回写下的值", () => {
	const path = tempPath();
	writeSortMode("alpha", path);
	assert.equal(readSortMode(path), "alpha");
	writeSortMode("default", path);
	assert.equal(readSortMode(path), "default");
});

test("writeSortMode:保留文件里其它键(open 段不能被写坏)", () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ open: { mode: "window", keepFocus: false }, custom: 42 }, null, 2));
	writeSortMode("alpha", path);
	const raw = JSON.parse(readFileSync(path, "utf8"));
	assert.equal(raw.open.mode, "window", "open 段原样保留");
	assert.equal(raw.open.keepFocus, false);
	assert.equal(raw.custom, 42, "不认识的键也不能丢");
	assert.equal(raw.ui.sort, "alpha", "只新增/改写 ui.sort");
});

test("writeSortMode:ui 段里别的键也保留", () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ ui: { density: "compact" } }));
	writeSortMode("alpha", path);
	const raw = JSON.parse(readFileSync(path, "utf8"));
	assert.equal(raw.ui.density, "compact");
	assert.equal(raw.ui.sort, "alpha");
});

test("writeSortMode:文件不是 JSON 时从空对象开始写,不抛异常", () => {
	const path = tempPath();
	writeFileSync(path, "垃圾内容");
	assert.doesNotThrow(() => writeSortMode("alpha", path));
	assert.equal(JSON.parse(readFileSync(path, "utf8")).ui.sort, "alpha");
});

test("writeSortMode:锁被占用时不覆盖配置,释放后正常写", () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ ui: { sort: "default" }, custom: 1 }));
	const lock = `${path}.lock`;
	writeFileSync(lock, "other-process");
	writeSortMode("alpha", path, { timeoutMs: 20, staleMs: 5000, pollMs: 2 });
	assert.equal(readSortMode(path), "default", "等锁超时不能破坏原配置");
	unlinkSync(lock);
	writeSortMode("alpha", path, { timeoutMs: 100, staleMs: 5000, pollMs: 2 });
	assert.equal(readSortMode(path), "alpha");
	assert.equal(JSON.parse(readFileSync(path, "utf8")).custom, 1, "其它键仍保留");
	assert.equal(existsSync(lock), false, "成功写后释放锁文件");
});

test("writeSortMode:过期残留锁会被回收", () => {
	const path = tempPath();
	const lock = `${path}.lock`;
	writeFileSync(lock, "stale");
	const old = new Date(Date.now() - 10_000);
	utimesSync(lock, old, old);
	writeSortMode("alpha", path, { timeoutMs: 200, staleMs: 1000, pollMs: 2 });
	assert.equal(readSortMode(path), "alpha");
	assert.equal(existsSync(lock), false);
});

test("writeSortMode:多进程并发写入不损坏 JSON,且保留其它字段", async () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ open: { mode: "window" }, custom: 42, ui: { density: "compact" } }));
	const script = `import { writeSortMode } from ${JSON.stringify(prefsModuleUrl)};\n` +
		`const path = process.env.AIS_TEST_PREFS;\n` +
		`const id = Number(process.env.AIS_TEST_WORKER);\n` +
		`const modes = ["alpha", "default"];\n` +
		`for (let i = 0; i < 20; i++) writeSortMode(modes[(i + id) % 2], path, { timeoutMs: 3000, staleMs: 10000, pollMs: 2 });\n`;
	await Promise.all(
		Array.from({ length: 4 }, (_, id) =>
			execFileAsync(process.execPath, ["--input-type=module", "-e", script], {
				env: { ...process.env, AIS_TEST_PREFS: path, AIS_TEST_WORKER: String(id) },
				timeout: 15_000,
			}),
		),
	);
	const raw = JSON.parse(readFileSync(path, "utf8"));
	assert.equal(raw.open?.mode, "window");
	assert.equal(raw.custom, 42);
	assert.equal(raw.ui?.density, "compact");
	assert.ok(["alpha", "default"].includes(raw.ui?.sort ?? ""), "排序值必须是合法枚举");
	assert.equal(existsSync(`${path}.lock`), false, "所有进程结束后不能残留锁");
});

test("readArchivePrefs:缺失/损坏返回空列表", () => {
	assert.deepEqual(readArchivePrefs(tempPath()), { archived: [], unarchived: [] });
	const broken = tempPath();
	writeFileSync(broken, "{坏");
	assert.deepEqual(readArchivePrefs(broken), { archived: [], unarchived: [] });
});

test("readArchivePrefs:过滤非字符串/空串并去重", () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ ui: { archived: ["pi:a", "pi:a", "", 1, null, "claude:b"], unarchived: ["opencode:c", 2] } }));
	assert.deepEqual(readArchivePrefs(path), { archived: ["pi:a", "claude:b"], unarchived: ["opencode:c"] });
});

test("writeArchivePrefs:保留其它字段与排序偏好,写回可读", () => {
	const path = tempPath();
	writeFileSync(path, JSON.stringify({ open: { mode: "window" }, custom: 42, ui: { sort: "alpha", density: "compact" } }));
	writeArchivePrefs({ archived: ["pi:b", "pi:a", "pi:a"], unarchived: ["claude:x"] }, path);
	const raw = JSON.parse(readFileSync(path, "utf8"));
	assert.equal(raw.open.mode, "window");
	assert.equal(raw.custom, 42);
	assert.equal(raw.ui.sort, "alpha");
	assert.equal(raw.ui.density, "compact");
	assert.deepEqual(raw.ui.archived, ["pi:a", "pi:b"]);
	assert.deepEqual(raw.ui.unarchived, ["claude:x"]);
	assert.deepEqual(readArchivePrefs(path), { archived: ["pi:a", "pi:b"], unarchived: ["claude:x"] });
});

test("writeSortMode 与 writeArchivePrefs 互相保留对方的字段", () => {
	const path = tempPath();
	writeSortMode("alpha", path);
	writeArchivePrefs({ archived: ["pi:a"], unarchived: [] }, path);
	assert.equal(readSortMode(path), "alpha");
	writeSortMode("default", path);
	assert.deepEqual(readArchivePrefs(path), { archived: ["pi:a"], unarchived: [] });
});
