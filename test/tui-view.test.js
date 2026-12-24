import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTuiState, displayWidth, fit, renderScreen, stripAnsi, viewport } from "../src/tui-view.ts";

const NOW = new Date("2026-09-21T12:00:00Z");
const DIM = "\u001b[2m";

function view(overrides = {}) {
	return {
		tool: "pi",
		id: "abcdef123456",
		file: "C:/sessions/a.jsonl",
		cwd: "C:\\Users\\me\\config-ai",
		name: "重构登录",
		topic: "重构登录",
		firstMessage: "",
		createdAt: new Date("2026-09-21T09:00:00Z"),
		updatedAt: new Date("2026-09-21T11:57:00Z"),
		state: "stored",
		attention: false,
		...overrides,
	};
}

function state(overrides = {}) {
	const rows = [view({ id: "a", name: "运行中的", state: "running", status: "working", live: { tab: { windowPid: 1, index: 2, title: "◐ 运行中的", selected: true, hwnd: "1", windowTitle: "" } } }), view({ id: "b", name: "历史的" })];
	return {
		rows,
		totals: { all: 2, running: 1, attention: 0, stored: 1 },
		filter: "all",
		query: "",
		searchMode: false,
		cursor: 0,
		width: 100,
		height: 20,
		refreshedAt: NOW,
		now: NOW,
		...overrides,
	};
}

test("displayWidth:CJK 记 2 列", () => {
	assert.equal(displayWidth("abc"), 3);
	assert.equal(displayWidth("中文"), 4);
	assert.equal(displayWidth("a中b"), 4);
});

test("fit:按显示宽度截断并补齐", () => {
	assert.equal(fit("abcdef", 4), "abcd");
	assert.equal(fit("中文", 3), "中 ");
	assert.equal(fit("ab", 4), "ab  ");
	assert.equal(displayWidth(fit("重构登录模块", 7)), 7);
});

test("viewport:cursor 越界时收拢且可见", () => {
	const rows = Array.from({ length: 50 }, (_, index) => view({ id: `s${index}` }));
	const wide = viewport(state({ rows, cursor: 40, height: 14 }));
	assert.equal(wide.bodyHeight, 11);
	assert.ok(wide.start <= 40 && 40 < wide.end);
	const tail = viewport(state({ rows, cursor: 49, height: 14 }));
	assert.equal(tail.end, 50);
	const head = viewport(state({ rows, cursor: 0, height: 14 }));
	assert.equal(head.start, 0);
});

test("renderScreen:包含标题栏、统计、筛选、会话行与提示", () => {
	const lines = renderScreen(state());
	const text = lines.map(stripAnsi);
	assert.match(text[0], /AI 会话总览/);
	assert.match(text[0], /共 2/);
	assert.match(text[1], /1 运行中 1/);
	assert.match(text.join("\n"), /运行中的/);
	assert.match(text.join("\n"), /历史的/);
	assert.match(text[text.length - 1], /A 新标签继续/);
	assert.equal(lines.length, 20);
});

test("renderScreen:选中行使用反显,详情显示字段", () => {
	const lines = renderScreen(state());
	const body = lines.slice(2, -1).join("\n");
	assert.ok(body.includes("\u001b[7m"), "选中行应有反显");
	const text = lines.map(stripAnsi).join("\n");
	assert.match(text, /工作目录/);
	assert.match(text, /终端标签/);
	assert.match(text, /会话文件/);
});

test("renderScreen:空列表给出引导文案", () => {
	const lines = renderScreen(state({ rows: [], cursor: 0 }));
	assert.match(lines.map(stripAnsi).join("\n"), /没有匹配的会话/);
});

test("renderScreen:底部统一为「键位 | 消息」,消息在后", () => {
	const withMessage = { ...state({ width: 140 }), message: "已删除「演示会话」:已放入系统回收站" };
	const text = stripAnsi(renderScreen(withMessage).join("\n"));
	const footer = text.split("\n").filter((line) => line.includes("就地接管")).pop() ?? "";
	assert.match(footer, /就地接管.*D 删除.*G 归档.*S 排序.*R 刷新.*1-5 筛选/, "键位顺序:删除 -> 归档 -> 排序 -> 刷新 -> 筛选");
	const confirmState = { ...state(), confirm: "删除「演示会话」?会放入系统回收站(可在资源管理器还原)" };
	const confirmFooter = stripAnsi(renderScreen(confirmState).join("\n")).split("\n").filter((line) => line.includes("确认")).pop() ?? "";
	assert.match(confirmFooter, /^\s*y 确认 \/ n 取消 \| 删除「演示会话」/, "确认态同样键位在前");
});

test("renderScreen:搜索态与消息展示", () => {
	const lines = renderScreen(state({ searchMode: true, query: "config", message: "已复制命令" }));
	const text = lines.map(stripAnsi).join("\n");
	assert.match(text, /搜索: config/);
	assert.match(text, /已复制命令/);
});

test("renderScreen:未装拓展时界面不出现任何拓展相关内容", () => {
	const plain = state(); // 该夹具不带 customHints / customBody
	const text = stripAnsi(renderScreen(plain).join("\n"));
	assert.ok(!text.includes("拓展"), "不应出现'拓展'字样");
	assert.ok(!text.includes("分屏"), "不应出现'分屏'字样");
	assert.ok(!text.includes("面板"), "不应出现'面板'字样");
	assert.ok(!text.includes("Enter"), "footer 不再承诺 Enter(其行为取决于状态与拓展)");
});

test("renderScreen:GUI 会话提示聚焦/复制,并如实列出 DSH 可删除", () => {
	const rows = [view({ id: "z", tool: "zed", kind: "gui", appRunning: false })];
	const footer = stripAnsi(renderScreen(state({ rows, cursor: 0 })).at(-1));
	assert.match(footer, /Enter 聚焦窗口/);
	assert.match(footer, /C 复制会话信息/);
	assert.match(footer, /D 删除\(DSH\)/);
});

test("renderScreen:归档会话带 [归档] 且名称灰显、置顶会话带 [置顶]", () => {
	const rows = [view({ id: "a", name: "归档的", archived: true }), view({ id: "b", name: "置顶的", pinned: true }), view({ id: "c", name: "当前的" })];
	const lines = renderScreen(state({ rows, cursor: 2 }));
	const text = lines.map(stripAnsi).join("\n");
	assert.match(text, /归档的 \[归档\]/);
	assert.match(text, /置顶的 \[置顶\]/);
	const archivedLine = lines.find((line) => stripAnsi(line).includes("[归档]")) ?? "";
	assert.ok(archivedLine.includes(`${DIM}归档的`), "归档会话名应灰显");
});

test("renderScreen:装了拓展时展示拓展自己的键位提示", () => {
	const withHints = { ...state(), customHints: ["P 分屏打开", "Tab 切换面板"] };
	const text = stripAnsi(renderScreen(withHints).join("\n"));
	assert.ok(text.includes("P 分屏打开"), "应展示拓展键位");
	assert.match(text, /5 归档 0/, "筛选键要显示到 5");
});

test("buildTuiState:光标夹紧、总量按全部行统计、空提示归一为 undefined", () => {
	const rows = [view({ id: "a", state: "running" }), view({ id: "b" })];
	const built = buildTuiState({ allRows: rows, filter: "all", query: "", searchMode: false, cursor: 99, width: 80, height: 10, customHints: [], now: NOW });
	assert.equal(built.rows.length, 2);
	assert.equal(built.cursor, 1, "光标不得超过末尾");
	assert.equal(built.totals.all, 2);
	assert.equal(built.totals.running, 1);
	assert.equal(built.customHints, undefined, "空数组不应写成空提示");
	assert.equal(built.now, NOW);
});

test("buildTuiState:筛选与搜索同时生效,光标在筛选后的行内夹紧", () => {
	const rows = [view({ id: "a", state: "running", name: "alpha" }), view({ id: "b", name: "beta" }), view({ id: "c", name: "alpha two" })];
	const built = buildTuiState({ allRows: rows, filter: "all", query: "alpha", searchMode: true, cursor: 5, width: 80, height: 10, now: NOW });
	assert.equal(built.rows.length, 2, "只有匹配的行");
	assert.equal(built.cursor, 1);
	const stored = buildTuiState({ allRows: rows, filter: "stored", query: "", searchMode: false, cursor: 0, width: 80, height: 10, now: NOW });
	assert.equal(stored.rows.length, 2, "历史筛选排除 running");
});

test("搜索态:底部提示换成搜索键位并写明退出方式", () => {
	const text = renderScreen(state({ searchMode: true, query: "abc" })).map(stripAnsi);
	const footer = text.filter((line) => line.includes("取消搜索")).pop() ?? "";
	assert.match(footer, /Esc 取消搜索/, "必须明写 Esc 退出");
	assert.match(footer, /⌫ 删空退出/, "并给出第二条退出路径");
	assert.ok(!footer.includes("D 删除"), "搜索态下其它快捷键不生效,不该继续显示");
});

test("buildTuiState:sort=alpha 时行按名字排,表头标出当前排序", () => {
	const rows = [view({ id: "a", name: "博客笔记" }), view({ id: "b", name: "ais 面板" }), view({ id: "c", name: "Zed 汉化" })];
	const built = buildTuiState({ allRows: rows, filter: "all", sort: "alpha", query: "", searchMode: false, cursor: 0, width: 110, height: 12, now: NOW });
	assert.deepEqual(built.rows.map((r) => r.name), ["ais 面板", "Zed 汉化", "博客笔记"], "拉丁在前、中文按拼音在后");
	const header = renderScreen(built).map(stripAnsi).find((line) => line.includes("AI 会话总览")) ?? "";
	assert.match(header, /排序 字母/, "非默认排序要在表头写出来(否则用户不知道为什么顺序变了)");
});

test("buildTuiState:默认排序时表头不额外占位", () => {
	const built = buildTuiState({ allRows: [view({ id: "a", name: "ais" })], filter: "all", query: "", searchMode: false, cursor: 0, width: 110, height: 12, now: NOW });
	const header = renderScreen(built).map(stripAnsi).find((line) => line.includes("AI 会话总览")) ?? "";
	assert.doesNotMatch(header, /排序/, "默认顺序是多数情况,不加字段");
});

test("底部提示列出 S 排序,且键位用大写字母", () => {
	const text = renderScreen(state()).map(stripAnsi);
	assert.ok(text.some((line) => line.includes("S 排序")), "键位提示要能发现排序功能");
	const footer = text.filter((line) => line.includes("新标签继续")).pop() ?? "";
	assert.match(footer, /A 新标签继续 \| Ctrl\+A 就地接管 \| F 聚焦窗口 \| C 复制 \| D 删除/, "单字母键一律大写");
});

test("buildTuiState:归档会话默认隐藏、总量单独计数,archived 筛选可见", () => {
	const rows = [
		view({ id: "a", name: "普通" }),
		view({ id: "b", name: "归档运行", state: "running", archived: true }),
		view({ id: "c", name: "归档历史", archived: true }),
	];
	const all = buildTuiState({ allRows: rows, filter: "all", query: "", searchMode: false, cursor: 0, width: 120, height: 20, now: NOW });
	assert.deepEqual(all.rows.map((r) => r.id), ["a"], "默认筛选不显示归档");
	assert.deepEqual(all.totals, { all: 1, running: 0, attention: 0, stored: 1, archived: 2 });
	const allText = renderScreen(all).map(stripAnsi).join("\n");
	assert.match(allText, /归档 2/);
	assert.match(allText, /5 归档 2/);

	const archived = buildTuiState({ allRows: rows, filter: "archived", query: "", searchMode: false, cursor: 99, width: 120, height: 20, now: NOW });
	assert.deepEqual(archived.rows.map((r) => r.id), ["b", "c"]);
	assert.equal(archived.cursor, 1, "归档筛选里光标也夹紧");
	const archivedText = renderScreen(archived).map(stripAnsi).join("\n");
	assert.match(archivedText, /归档运行 \[归档\]/);
	assert.match(archivedText, /G 取消归档/);
});

test("renderScreen:归档筛选为空时给出专属引导", () => {
	const built = buildTuiState({ allRows: [view({ id: "a" })], filter: "archived", query: "", searchMode: false, cursor: 0, width: 100, height: 20, now: NOW });
	assert.match(stripAnsi(renderScreen(built).join("\n")), /还没有归档的会话.*按 G 归档/);
});
