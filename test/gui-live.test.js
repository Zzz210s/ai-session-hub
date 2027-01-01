import assert from "node:assert/strict";
import { test } from "node:test";
import { dedupeAppsByPid, matchGuiWindows, parseGuiWindows, toolFromProcessName } from "../src/live/gui.ts";

test("toolFromProcessName:只识别 DeepSeek Harness 进程,忽略大小写与 .exe", () => {
	assert.equal(toolFromProcessName("DeepSeek Harness.exe"), "dsh");
	assert.equal(toolFromProcessName("deepseek-harness"), "dsh");
	assert.equal(toolFromProcessName("Notepad.exe"), undefined);
	assert.equal(toolFromProcessName("zed.exe"), undefined, "旧 GUI 工具已移除");
});

test("parseGuiWindows:从 windows.ps1 输出里筛出 dsh 窗口并按 pid 去重", () => {
	const apps = parseGuiWindows([
		{ hwnd: "0x1", pid: 100, process: "DeepSeek Harness.exe", title: "DeepSeek Harness" },
		{ hwnd: "0x2", pid: 100, process: "DeepSeek Harness.exe", title: "另一个窗口" },
		{ hwnd: "0x3", pid: 200, process: "notepad.exe", title: "记事本" },
		{ hwnd: "0x4", pid: 300, process: "DeepSeek Harness.exe", title: "" },
	]);
	assert.deepEqual(apps, [{ tool: "dsh", pid: 100, hwnd: "0x1", title: "DeepSeek Harness" }]);
});

test("matchGuiWindows:按 pid 查询进程名,只保留 dsh 的窗口", async () => {
	const apps = await matchGuiWindows(
		[
			{ hwnd: "0xabc", pid: 10, title: "DeepSeek Harness" },
			{ hwnd: "0xdef", pid: 20, title: "编辑器" },
		],
		(pid) => (pid === 10 ? "DeepSeek Harness" : "zed"),
	);
	assert.deepEqual(apps, [{ tool: "dsh", pid: 10, hwnd: "0xabc", title: "DeepSeek Harness" }]);
});

test("dedupeAppsByPid:同一进程多个窗口只留第一条", () => {
	assert.deepEqual(
		dedupeAppsByPid([
			{ tool: "dsh", pid: 1, hwnd: "0xa", title: "A" },
			{ tool: "dsh", pid: 1, hwnd: "0xb", title: "B" },
			{ tool: "dsh", pid: 2, hwnd: "0xc", title: "C" },
		]),
		[
			{ tool: "dsh", pid: 1, hwnd: "0xa", title: "A" },
			{ tool: "dsh", pid: 2, hwnd: "0xc", title: "C" },
		],
	);
});
