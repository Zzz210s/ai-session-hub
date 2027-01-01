import assert from "node:assert/strict";
import { test } from "node:test";
import { correlate } from "../src/live/correlate.ts";
import { createTuiActions, guiNoTerminalMessage } from "../src/tui-actions.ts";

const dshView = (over = {}) => ({
	tool: "dsh",
	id: "dsh-1",
	file: "C:/Users/x/.dsh/sessions/s/1",
	metaFile: "C:/Users/x/.dsh/storages/session_projcache/sessions/1.json",
	cwd: "C:\\work",
	name: "DSH 会话",
	topic: "DSH 会话",
	firstMessage: "",
	createdAt: new Date(),
	updatedAt: new Date(),
	state: "stored",
	...over,
});

test("correlate:dsh 会话根据活体探测的 apps 标记 appRunning,不参与终端匹配", () => {
	const on = correlate({
		sessions: [dshView()],
		processes: [],
		tabs: [],
		heartbeats: [],
		apps: [{ tool: "dsh", pid: 99, hwnd: "0x1", title: "DeepSeek Harness" }],
	});
	assert.equal(on[0].appRunning, true);
	assert.equal(on[0].state, "stored");
	const off = correlate({ sessions: [dshView()], processes: [], tabs: [], heartbeats: [], apps: [] });
	assert.equal(off[0].appRunning, false);
});

function harness(view, overrides = {}) {
	const calls = { notify: [] };
	const actions = createTuiActions({
		rows: () => [view],
		cursorIndex: () => 0,
		setCursorIndex: () => {},
		screen: {},
		reload: async () => {},
		notify: (text) => calls.notify.push(text),
		redraw: () => {},
		openSession: async () => {
			throw new Error("GUI 会话不应走终端打开");
		},
		...overrides,
	});
	return { actions, calls };
}

test("tui-actions:dsh 按 Enter/A 走 openGui,不尝试接管终端", async () => {
	const opened = [];
	const view = dshView();
	const { actions, calls } = harness(view, {
		openGui: async (v) => {
			opened.push(v.id);
			return { ok: true, detail: "已启动 DeepSeek Harness" };
		},
	});
	await actions.attach(view);
	await actions.attachInPlace(view);
	await actions.act("smart");
	assert.deepEqual(opened, ["dsh-1", "dsh-1"]);
	assert.ok(calls.notify.includes("已启动 DeepSeek Harness"));
	assert.ok(calls.notify.some((text) => /不能接管终端或分屏/.test(text)));
});

test("tui-actions:dsh 按 F 聚焦应用窗口,按 C 复制打开信息", async () => {
	const focused = [];
	const copied = [];
	const view = dshView();
	const { actions, calls } = harness(view, {
		focusApp: async (tool) => {
			focused.push(tool);
			return { ok: true, detail: "已聚焦 DeepSeek Harness 窗口" };
		},
		copySessionInfo: async (v) => {
			copied.push(v.id);
			return { ok: true, detail: "已复制: 打开信息" };
		},
	});
	await actions.act("focus");
	await actions.act("copy");
	assert.deepEqual(focused, ["dsh"]);
	assert.deepEqual(copied, ["dsh-1"]);
	assert.ok(calls.notify.some((text) => text.includes("已聚焦")));
	assert.ok(calls.notify.some((text) => text.includes("已复制")));
});

test("guiNoTerminalMessage:提示可以打开/聚焦但要说明不能接管终端", () => {
	const text = guiNoTerminalMessage("dsh");
	assert.match(text, /DeepSeek Harness/);
	assert.match(text, /不能接管终端或分屏/);
});
