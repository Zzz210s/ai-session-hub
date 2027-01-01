/**
 * 回收站(Windows):纯函数与批量回收报告解析
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRecycleReport } from "../src/recycle.ts";

/* ---------- 批量回收(2026-11-19 优化删除速度) ----------
 * 现场:批量移走多个路径时原来逐个起 PowerShell,每次约 750ms —— 批量后一次进程解决。
 * 测试用正斜杠路径:Windows 一样认,还免得在 JS 字符串里堆反斜杠。
 */

test("parseRecycleReport:多路径报告按路径归位(路径含空格也对得上)", () => {
	const paths = ["C:/a b/会话 1.jsonl", "C:/c/2.jsonl"];
	const stdout = ["RECYCLED\t" + paths[0], "FAIL\t" + paths[1] + "\t文件被占用"].join("\n");
	const result = parseRecycleReport(stdout, paths);
	assert.equal(result.get(paths[0]).ok, true);
	assert.equal(result.get(paths[1]).ok, false);
	assert.match(String(result.get(paths[1]).detail), /占用/);
});

test("parseRecycleReport:兼容老的单路径输出(RECYCLED / FAIL <原因>)", () => {
	assert.equal(parseRecycleReport("RECYCLED", ["C:/x.jsonl"]).get("C:/x.jsonl").ok, true);
	assert.match(String(parseRecycleReport("FAIL 路径不存在", ["C:/x.jsonl"]).get("C:/x.jsonl").detail), /路径不存在/);
});

test("parseRecycleReport:没报告的路径算失败(不能当成功)", () => {
	const result = parseRecycleReport("", ["C:/x.jsonl"]);
	assert.equal(result.get("C:/x.jsonl").ok, false);
	assert.match(String(result.get("C:/x.jsonl").detail), /没有回话/);
});
