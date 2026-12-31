/**
 * 当前标签探测的缓存合并:刷新失败/超时不能抹掉启动预热拿到的有效索引。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeProbeResult } from "../src/live/current-tab.ts";

const stale = { windowPid: 1, index: 5, title: "ais" };
const fresh = { windowPid: 1, index: 3, title: "ais" };

test("刷新成功时用新索引覆盖旧缓存", () => {
	assert.deepEqual(mergeProbeResult(stale, fresh), fresh);
});

test("刷新失败(null)时保留已拿到的有效缓存,不把它抹成 null", () => {
	assert.deepEqual(mergeProbeResult(stale, null), stale);
});

test("从未成功探测过时结果仍是 null", () => {
	assert.equal(mergeProbeResult(undefined, null), null);
	assert.equal(mergeProbeResult(null, null), null);
});
