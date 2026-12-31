/**
 * TUI 动作层单测:只走无副作用的分支(选中/移动/打开/兜底提示)。
 * 复制与聚焦会真的碰剪贴板与窗口,故不在单测里触发。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTuiActions } from "../src/tui-actions.ts";

const row = (id, state = "stored") => ({ tool: "pi", id, name: id.toUpperCase(), state, attention: false });

function harness(rows, overrides = {}) {
	const calls = { notify: [], redraw: 0, reload: 0 };
	let cursor = 0;
	const actions = createTuiActions({
		rows: () => rows,
		cursorIndex: () => cursor,
		setCursorIndex: (index) => {
			cursor = index;
		},
		screen: {},
		reload: async () => {
			calls.reload++;
		},
		notify: (text) => calls.notify.push(text),
		redraw: () => {
			calls.redraw++;
		},
		...overrides,
	});
	return { actions, calls, cursorNow: () => cursor };
}

test("selected:光标超出可见行数时夹到末行", () => {
	const rows = [row("a"), row("b")];
	const { actions } = harness(rows);
	assert.equal(actions.selected()?.id, "a");
	assert.equal(harness(rows, { cursorIndex: () => 99 }).actions.selected()?.id, "b");
	assert.equal(harness([]).actions.selected(), undefined, "空列表返回 undefined");
});

test("move:两端夹紧,并且每次都重绘", () => {
	const { actions, calls, cursorNow } = harness([row("a"), row("b"), row("c")]);
	actions.move(1);
	actions.move(1);
	actions.move(1);
	assert.equal(cursorNow(), 2, "底部不再越过");
	assert.equal(calls.redraw, 3);
	actions.move(-5);
	assert.equal(cursorNow(), 0, "顶部不再越过");
});

test("act:没有可见行时什么都不做", async () => {
	const { actions, calls } = harness([]);
	await actions.act("smart");
	assert.deepEqual(calls.notify, []);
	assert.equal(calls.redraw, 0);
});

test("act(smart):历史会话给出兜底提示", async () => {
	const { actions, calls } = harness([row("a")]);
	await actions.act("smart");
	assert.deepEqual(calls.notify, ["该会话未运行:按 A 在新标签继续(Ctrl+A 就地接管)"]);
	assert.equal(calls.redraw, 1);
});

test("act(attach):打开失败只提示,不抛异常(防止 unhandled rejection 把看板带走)", async () => {
	const { actions, calls } = harness([row("s1")], {
		openSession: async () => ({ ok: false, detail: "暂不支持打开" }),
	});
	await actions.act("attach");
	assert.deepEqual(calls.notify, ["暂不支持打开"]);
});

test("act(attach):把选中会话交给 openSession,并把结果写进提示行", async () => {
	const rows = [{ tool: "pi", id: "s1", name: "历史会话", state: "stored", attention: false, file: "C:/sessions/s1.jsonl" }];
	const seen = [];
	const { actions, calls } = harness(rows, {
		openSession: async (view) => {
			seen.push(view.id);
			return { ok: true, detail: "已在新窗口启动: pi --session s1.jsonl" };
		},
	});
	await actions.act("attach");
	assert.deepEqual(seen, ["s1"]);
	assert.equal(calls.notify.pop(), "已在新窗口启动: pi --session s1.jsonl");
});

test("act(attach):运行中的会话只切窗口,不重复 resume", async () => {
	const rows = [{ tool: "pi", id: "r1", name: "运行中", state: "running", attention: false, live: { tab: { windowPid: 1, index: 0, title: "x", selected: true, hwnd: "1", windowTitle: "" } } }];
	let opened = 0;
	const { actions, calls } = harness(rows, {
		openSession: async () => {
			opened++;
			return { ok: true, detail: "opened" };
		},
	});
	await actions.act("attach");
	assert.equal(opened, 0, "不该再起一个进程");
	assert.match(calls.notify.pop(), /正在运行/);
});
