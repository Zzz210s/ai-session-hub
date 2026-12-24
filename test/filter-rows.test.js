import assert from "node:assert/strict";
import { test } from "node:test";
import { filterRows } from "../src/tui-view.ts";

const row = (over) => ({
	id: "id1",
	tool: "pi",
	cwd: "C:\\work",
	name: "会话标题",
	topic: "主题",
	firstMessage: "帮我配一下 harness",
	state: "stored",
	attention: false,
	kind: "cli",
	...over,
});

test("filterRows:搜索命中 firstMessage(首条用户消息),大小写不敏感", () => {
	const rows = [row({}), row({ id: "id2", name: "别的", topic: "别的", firstMessage: "无关内容" })];
	assert.deepEqual(
		filterRows(rows, "all", "HARNESS").map((r) => r.id),
		["id1"],
	);
});

test("filterRows:归档会话默认隐藏,只在 archived 筛选显示", () => {
	const rows = [
		row({ id: "normal" }),
		row({ id: "run-archived", state: "running", archived: true }),
		row({ id: "stored-archived", archived: true }),
	];
	assert.deepEqual(filterRows(rows, "all", "").map((r) => r.id), ["normal"]);
	assert.deepEqual(filterRows(rows, "running", "").map((r) => r.id), [], "运行中筛选同样隐藏归档");
	assert.deepEqual(filterRows(rows, "stored", "").map((r) => r.id), ["normal"]);
	assert.deepEqual(filterRows(rows, "attention", "").map((r) => r.id), []);
	assert.deepEqual(filterRows(rows, "archived", "").map((r) => r.id), ["run-archived", "stored-archived"]);
	assert.deepEqual(filterRows(rows, "archived", "STORED").map((r) => r.id), ["stored-archived"], "归档筛选也支持搜索");
});

test("filterRows:多词必须全部命中(跨字段也算),筛选类型照旧生效", () => {
	const rows = [
		row({ id: "run", state: "running", firstMessage: "跑着的 harness" }),
		row({ id: "idle", state: "idle", firstMessage: "停着的 harness" }),
		row({ id: "att", attention: true, firstMessage: "无关内容" }),
	];
	assert.deepEqual(filterRows(rows, "all", "harness").map((r) => r.id), ["run", "idle"]);
	assert.deepEqual(filterRows(rows, "running", "harness").map((r) => r.id), ["run"]);
	assert.deepEqual(filterRows(rows, "attention", "").map((r) => r.id), ["att"]);
});
