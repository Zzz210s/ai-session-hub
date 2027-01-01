import assert from "node:assert/strict";
import { test } from "node:test";
import { dshBinary, openGuiSession } from "../src/gui-open.ts";

const guiView = (overrides = {}) => ({
	tool: "dsh",
	id: "dsh-1",
	name: "DSH会话",
	cwd: process.cwd(),
	state: "stored",
	...overrides,
});

test("dshBinary:AIS_DSH_BIN 覆盖优先", () => {
	assert.equal(dshBinary({ AIS_DSH_BIN: "D:/tools/dsh.exe" }, "win32", "C:/Users/x"), "D:/tools/dsh.exe");
});

test("openGuiSession:已运行时聚焦窗口并提示在会话列表里按标题选", async () => {
	const focused = [];
	const result = await openGuiSession(guiView(), {
		focus: async (tool) => {
			focused.push(tool);
			return { ok: true, detail: "已聚焦 DeepSeek Harness 窗口" };
		},
	});
	assert.deepEqual(focused, ["dsh"]);
	assert.equal(result.ok, true);
	assert.match(result.detail, /已聚焦 DeepSeek Harness 窗口/);
	assert.match(result.detail, /DSH会话/);
});

test("openGuiSession:没在运行时启动 DeepSeek Harness,不再直接报失败", async () => {
	const launched = [];
	const result = await openGuiSession(guiView({ name: "未运行的会话" }), {
		focus: async () => ({ ok: false, detail: "DeepSeek Harness 没在运行(或没找到窗口)" }),
		binary: () => "D:/tools/DeepSeek Harness.exe",
		launch: async (bin) => {
			launched.push(bin);
			return { ok: true };
		},
	});
	assert.deepEqual(launched, ["D:/tools/DeepSeek Harness.exe"]);
	assert.equal(result.ok, true);
	assert.match(result.detail, /已启动 DeepSeek Harness/);
	assert.match(result.detail, /未运行的会话/);
});

test("openGuiSession:找不到可执行文件时说明安装路径与 AIS_DSH_BIN", async () => {
	const result = await openGuiSession(guiView(), {
		focus: async () => ({ ok: false, detail: "DeepSeek Harness 没在运行(或没找到窗口)" }),
		binary: () => undefined,
	});
	assert.equal(result.ok, false);
	assert.match(result.detail, /没在运行/);
	assert.match(result.detail, /AIS_DSH_BIN/);
});

test("openGuiSession:启动失败时报出具体原因", async () => {
	const result = await openGuiSession(guiView(), {
		focus: async () => ({ ok: false, detail: "DeepSeek Harness 没在运行(或没找到窗口)" }),
		binary: () => "D:/tools/DeepSeek Harness.exe",
		launch: async () => ({ ok: false, detail: "spawn ENOENT" }),
	});
	assert.equal(result.ok, false);
	assert.match(result.detail, /启动 DeepSeek Harness 失败: spawn ENOENT/);
});
