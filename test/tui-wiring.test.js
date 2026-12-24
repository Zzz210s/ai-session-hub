import assert from "node:assert/strict";
import { test } from "node:test";
import { createArchiveToggle, createExtensionKeys, createRefreshAction, createSortToggle } from "../src/tui-wiring.ts";

test("createSortToggle:循环切换、光标回顶、写盘、提示都做到", () => {
	let mode = "default";
	let cursor = 5;
	const messages = [];
	const persisted = [];
	let redraws = 0;
	const toggle = createSortToggle({
		get: () => mode,
		set: (next) => (mode = next),
		resetCursor: () => (cursor = 0),
		notify: (text) => messages.push(text),
		redraw: () => (redraws += 1),
		persist: (next) => persisted.push(next),
	});

	toggle();
	assert.equal(mode, "alpha", "第一次按 s 切到字母序");
	assert.equal(cursor, 0, "顺序变了,光标要回顶部");
	assert.deepEqual(persisted, ["alpha"], "选择要写进配置,下次启动仍是这个顺序");
	assert.deepEqual(messages, ["排序:字母"], "状态行说清当前排序");
	assert.equal(redraws, 1, "切完要立刻重绘");

	toggle();
	assert.equal(mode, "created", "第二次按 S 切到创建顺序");
	assert.equal(messages.at(-1), "排序:创建顺序");

	toggle();
	assert.equal(mode, "default", "第三次回到运行日期");
	assert.deepEqual(persisted, ["alpha", "created", "default"], "每次切换都要写盘");
	assert.equal(messages.at(-1), "排序:运行日期", "默认排序对外叫「运行日期」");
});

test("createRefreshAction:清缓存 → 重扫 → 重绘,清缓存失败也继续重扫", async () => {
	const order = [];
	const refresh = createRefreshAction({
		clear: async () => {
			order.push("clear");
			throw new Error("临时目录被占用");
		},
		reload: async () => void order.push("reload"),
		notify: (text) => order.push(`notify:${text}`),
		redraw: () => void order.push("redraw"),
	});
	await refresh();
	assert.deepEqual(order, ["notify:强制刷新中(清缓存)…", "clear", "reload", "redraw"], "清缓存抛错不能挡住重扫");
});

test("createExtensionKeys:旧拓展的 Enter 分屏提示会被改成 P,不再宣传 Enter 分屏", () => {
	const legacy = { name: "tui-panes", hints: ["Enter 分屏打开", "Tab 切换面板", "", "Enter 确认"] };
	const keys = createExtensionKeys([legacy], {});
	assert.deepEqual(keys.hints(), ["P 分屏打开", "Tab 切换面板", "Enter 确认"]);
});

test("createArchiveToggle:归档/取消归档都写盘、提示、夹光标并重绘", () => {
	let archived = false;
	let persist = 0;
	let clamp = 0;
	let redraws = 0;
	const messages = [];
	const view = { tool: "pi", kind: "cli", id: "s1", name: "会话", state: "stored" };
	const toggle = createArchiveToggle({
		selected: () => view,
		toggle: () => {
			archived = !archived;
			return archived;
		},
		persist: () => persist++,
		clampCursor: () => clamp++,
		notify: (text) => messages.push(text),
		redraw: () => redraws++,
	});
	toggle();
	assert.equal(archived, true);
	assert.equal(persist, 1);
	assert.equal(clamp, 1);
	assert.equal(redraws, 1);
	assert.match(messages[0], /^已归档「会话」.*按 5 查看/);
	toggle();
	assert.equal(archived, false);
	assert.equal(persist, 2);
	assert.equal(messages.at(-1), "已取消归档「会话」");
});

test("createArchiveToggle:没有选中会话时什么都不做", () => {
	let touched = 0;
	const toggle = createArchiveToggle({
		selected: () => undefined,
		toggle: () => (touched++, false),
		persist: () => touched++,
		clampCursor: () => touched++,
		notify: () => touched++,
		redraw: () => touched++,
	});
	toggle();
	assert.equal(touched, 0);
});

const gui = (tool = "zed") => ({ tool, kind: "gui", id: "x1", name: "线程", state: "stored" });
const cliRow = { tool: "pi", kind: "cli", id: "s1", name: "会话", state: "stored" };

test("createExtensionKeys:GUI 行按 p 不交给拓展,改为聚焦窗口并说明不能分屏", async () => {
	const seen = [];
	const ext = { name: "panes", handleKey: (key) => (seen.push(key), true) };
	const notes = [];
	let redraws = 0;
	const focus = [];
	const keys = createExtensionKeys([ext], {}, {
		selected: () => gui("zed"),
		isSearching: () => false,
		notify: (text) => notes.push(text),
		redraw: () => (redraws += 1),
		focusGui: async (tool) => {
			focus.push(tool);
			return { ok: true, detail: "已聚焦 Zed 窗口" };
		},
	});
	const handled = await keys.handle({ char: "p" });
	assert.equal(handled, true);
	assert.deepEqual(seen, [], "拓展不该拿到这个键");
	assert.deepEqual(focus, ["zed"]);
	assert.match(notes[0], /不能分屏/);
	assert.equal(redraws, 1);
});

test("createExtensionKeys:GUI 行聚焦失败时把失败原因写进提示", async () => {
	const notes = [];
	const keys = createExtensionKeys([], {}, {
		selected: () => gui("dsh"),
		notify: (text) => notes.push(text),
		focusGui: async () => ({ ok: false, detail: "DeepSeek Harness 没在运行(或没找到窗口)" }),
	});
	await keys.handle({ char: "P" });
	assert.deepEqual(notes, ["DeepSeek Harness 没在运行(或没找到窗口)"]);
});

test("createExtensionKeys:CLI 行或搜索态下的 p 仍按原样交给拓展", async () => {
	const seen = [];
	const ext = { name: "panes", handleKey: async (key) => (seen.push(key), true) };
	const keys = createExtensionKeys([ext], {}, {
		selected: () => cliRow,
		isSearching: () => false,
		focusGui: async () => {
			throw new Error("不该聚焦");
		},
	});
	assert.equal(await keys.handle({ char: "p" }), true);
	const searching = createExtensionKeys([{ name: "panes", handleKey: async (key) => false }], {}, {
		selected: () => gui("zed"),
		isSearching: () => true,
		focusGui: async () => {
			throw new Error("搜索态不该聚焦");
		},
	});
	assert.equal(await searching.handle({ char: "p" }), false);
	assert.deepEqual(seen, [{ char: "p" }]);
});
