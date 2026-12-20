import assert from "node:assert/strict";
import { test } from "node:test";
import { openGuiSession, zedBinary } from "../src/gui-open.ts";

const guiView = (overrides = {}) => ({
	tool: "zed",
	id: "thread-1",
	name: "Zed面板汉化方法",
	cwd: process.cwd(),
	state: "stored",
	kind: "gui",
	...overrides,
});

test("zedBinary:AIS_ZED_BIN 覆盖优先", () => {
	assert.equal(zedBinary({ AIS_ZED_BIN: "D:/tools/zed.exe" }, "win32", "C:/Users/x"), "D:/tools/zed.exe");
});

test("zedBinary:找不到安装位置时退回 PATH 里的 zed", () => {
	const env = { LOCALAPPDATA: "C:/none/AppData/Local", ProgramFiles: "C:/none/PF", PATH: "" };
	const found = zedBinary(env, "win32", "C:/none");
	assert.equal(found, "zed", "交给 PATH,spawn 失败时再由调用方报原因");
});

test("openGuiSession:Zed 会打开工作区,并提示在 Agent 面板里选这条线程", async () => {
	const opened = [];
	const result = await openGuiSession(guiView(), {
		zedBinary: () => "C:/tools/zed.exe",
		openWorkspace: async (binary, cwd) => {
			opened.push([binary, cwd]);
			return { ok: true };
		},
	});
	assert.deepEqual(opened, [["C:/tools/zed.exe", process.cwd()]]);
	assert.equal(result.ok, true);
	assert.match(result.detail, /已用 Zed 打开工作区/);
	assert.match(result.detail, /Zed面板汉化方法/);
});

test("openGuiSession:Zed 工作区不存在时不乱开,退化为聚焦窗口并说明", async () => {
	const focused = [];
	const result = await openGuiSession(guiView({ cwd: "C:/definitely/not/here" }), {
		openWorkspace: async () => {
			throw new Error("不该被调用");
		},
		focus: async (tool) => {
			focused.push(tool);
			return { ok: true, detail: "已聚焦 Zed 窗口" };
		},
	});
	assert.deepEqual(focused, ["zed"]);
	assert.equal(result.ok, false);
	assert.match(result.detail, /工作区不存在/);
});

test("openGuiSession:Zed 启动失败时把原因写出来", async () => {
	const result = await openGuiSession(guiView(), {
		openWorkspace: async () => ({ ok: false, detail: "spawn zed ENOENT" }),
	});
	assert.equal(result.ok, false);
	assert.match(result.detail, /打开 Zed 工作区失败: spawn zed ENOENT/);
});

test("openGuiSession:DeepSeek Harness 专注聚焦窗口并提示在列表里选会话", async () => {
	const focused = [];
	const result = await openGuiSession(guiView({ tool: "dsh", name: "DSH会话" }), {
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

test("openGuiSession:DeepSeek Harness 聚焦失败时原样透出失败原因", async () => {
	const result = await openGuiSession(guiView({ tool: "dsh" }), {
		focus: async () => ({ ok: false, detail: "DeepSeek Harness 没在运行(或没找到窗口)" }),
	});
	assert.equal(result.ok, false);
	assert.match(result.detail, /没在运行/);
});
