import assert from "node:assert/strict";
import { test } from "node:test";
import {
	applyArchiveState,
	archiveKey,
	archivePrefsFromState,
	createArchiveState,
	isEffectivelyArchived,
	toggleArchiveState,
} from "../src/tui-archive.ts";

const view = (over = {}) => ({ tool: "pi", id: "a", name: "会话", archived: false, ...over });

test("createArchiveState/archivePrefsFromState:去重由读取层负责,写盘前排序稳定", () => {
	const state = createArchiveState({ archived: ["pi:b", "pi:a"], unarchived: ["claude:x"] });
	assert.equal(isEffectivelyArchived(view({ id: "a" }), state), true);
	assert.equal(isEffectivelyArchived(view({ tool: "claude", id: "x", archived: true }), state), false);
	assert.deepEqual(archivePrefsFromState(state), { archived: ["pi:a", "pi:b"], unarchived: ["claude:x"] });
});

test("applyArchiveState:叠加本地归档/取消归档,不修改原对象与数组", () => {
	const rows = [view({ id: "plain" }), view({ id: "core", archived: true }), view({ id: "local" })];
	const state = createArchiveState({ archived: [archiveKey(view({ id: "local" }))], unarchived: [archiveKey(view({ id: "core", archived: true }))] });
	const applied = applyArchiveState(rows, state);
	assert.deepEqual(applied.map((row) => row.archived), [false, false, true]);
	assert.equal(rows[1].archived, true, "原始扫描结果不能被改");
	assert.equal(rows[2].archived, false);
	assert.notEqual(applied[1], rows[1]);
	assert.equal(applied[0], rows[0], "状态没变的行复用对象");
});

test("toggleArchiveState:普通会话→本地归档,再切→写入 unarchived 覆盖", () => {
	let state = createArchiveState();
	const item = view();
	state = toggleArchiveState(state, item);
	assert.equal(isEffectivelyArchived(item, state), true);
	assert.deepEqual(archivePrefsFromState(state), { archived: ["pi:a"], unarchived: [] });

	state = toggleArchiveState(state, { ...item, archived: true });
	assert.equal(isEffectivelyArchived(item, state), false);
	assert.deepEqual(archivePrefsFromState(state), { archived: [], unarchived: ["pi:a"] });
});

test("toggleArchiveState:再次翻转清掉 unarchived 覆盖", () => {
	let state = createArchiveState();
	const item = view({ tool: "claude", id: "s" });
	state = toggleArchiveState(state, item);
	state = toggleArchiveState(state, item);
	assert.equal(isEffectivelyArchived(item, state), false);
	assert.deepEqual(archivePrefsFromState(state), { archived: [], unarchived: ["claude:s"] });

	state = toggleArchiveState(state, item);
	assert.equal(isEffectivelyArchived(item, state), true);
	assert.deepEqual(archivePrefsFromState(state), { archived: ["claude:s"], unarchived: [] });
});
