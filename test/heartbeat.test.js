/**
 * 心跳注册表:GC 决策、目录计数、扫描清理(用临时目录,不动真实注册表)
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	countHeartbeats,
	HEARTBEAT_DEAD_AGE_MS,
	HEARTBEAT_MAX_AGE_MS,
	HEARTBEAT_PROTOCOL_VERSION,
	isManagedHeartbeatInfo,
	managedHeartbeatTool,
	readHeartbeats,
	staleHeartbeatNames,
	sweepHeartbeats,
} from "../src/live/heartbeat.ts";

const HOUR = 3600_000;

function registry(entries) {
	const dir = mkdtempSync(join(tmpdir(), "ais-hb-"));
	entries.forEach((entry, index) => {
		const name = entry.name ?? `pi-${index}.json`;
		const info = entry.raw ?? JSON.stringify({ tool: name.startsWith("pi-") ? "pi" : "claude", pid: entry.pid ?? 1, updatedAt: entry.updatedAt });
		writeFileSync(join(dir, name), info, "utf8");
	});
	return dir;
}

test("staleHeartbeatNames:新鲜文件保留,进程已死且超 24 小时才清", () => {
	const now = Date.now();
	const names = staleHeartbeatNames(
		[
			{ name: "pi-fresh.json", info: { pid: 1, updatedAt: new Date(now - 60_000).toISOString() } },
			{ name: "pi-dead-recent.json", info: { pid: 2, updatedAt: new Date(now - 2 * HOUR).toISOString() } },
			{ name: "pi-dead-old.json", info: { pid: 3, updatedAt: new Date(now - 25 * HOUR).toISOString() } },
			{ name: "pi-alive-old.json", info: { pid: 4, updatedAt: new Date(now - 25 * HOUR).toISOString() } },
		],
		now,
		(pid) => pid === 1 || pid === 4,
	);
	assert.deepEqual(names, ["pi-dead-old.json"], "只清进程已死且超 24 小时的那条");
});

test("staleHeartbeatNames:超 7 天一律清(防 pid 复用误判为活着),坏文件也清", () => {
	const now = Date.now();
	const names = staleHeartbeatNames(
		[
			{ name: "pi-very-old-alive.json", info: { pid: 5, updatedAt: new Date(now - HEARTBEAT_MAX_AGE_MS - HOUR).toISOString() } },
			{ name: "pi-broken.json", broken: true },
			{ name: "pi-no-timestamp.json", info: { pid: 6 } },
			{ name: "not-json.txt", info: { pid: 7, updatedAt: new Date(now).toISOString() } },
		],
		now,
		() => true,
	);
	assert.deepEqual(names.sort(), ["pi-broken.json", "pi-no-timestamp.json", "pi-very-old-alive.json"], "非受管 .json 与其它类型文件不动");
});

test("staleHeartbeatNames:阈值可读性(days 常量就是 24 小时/7 天)", () => {
	assert.equal(HEARTBEAT_DEAD_AGE_MS, 24 * HOUR);
	assert.equal(HEARTBEAT_MAX_AGE_MS, 7 * 24 * HOUR);
});

test("countHeartbeats:只数受管前缀 .json,未知 JSON 不计,目录不存在返回 0", async () => {
	const dir = registry([
		{ name: "pi-a.json", updatedAt: new Date().toISOString() },
		{ name: "notes.json", raw: "{}" },
		{ name: "claude-x.json", updatedAt: new Date().toISOString() },
		{ name: "note.txt", raw: "x" },
	]);
	assert.equal(await countHeartbeats(dir), 2);
	assert.equal(await countHeartbeats(join(dir, "nope")), 0);
	assert.equal(HEARTBEAT_PROTOCOL_VERSION, 1);
	assert.equal(managedHeartbeatTool("pi-1.json"), "pi");
	assert.equal(managedHeartbeatTool("notes.json"), undefined);
	assert.equal(isManagedHeartbeatInfo("pi-1.json", { tool: "pi" }), true);
	assert.equal(isManagedHeartbeatInfo("pi-1.json", { tool: "claude" }), false);
	assert.equal(isManagedHeartbeatInfo("pi-1.json", {}), true, "旧格式缺 tool 按文件名兼容");
});

test("sweepHeartbeats:dryRun 只报告不删,实跑删掉且保留新鲜的", async () => {
	const now = Date.now();
	const dir = registry([
		{ name: "pi-old.json", pid: 1, updatedAt: new Date(now - HEARTBEAT_MAX_AGE_MS - HOUR).toISOString() },
		{ name: "pi-fresh.json", pid: 2, updatedAt: new Date(now).toISOString() },
		{ name: "notes.json", raw: "{ broken" },
		{ name: "other-unknown.json", raw: JSON.stringify({ tool: "claude", updatedAt: new Date(now - 30 * 24 * HOUR).toISOString() }) },
	]);
	const preview = await sweepHeartbeats({ dir, dryRun: true });
	assert.deepEqual(preview.stale, ["pi-old.json"]);
	assert.equal(preview.removed, 0);
	assert.equal(readdirSync(dir).length, 4, "预览不该删东西");

	const done = await sweepHeartbeats({ dir });
	assert.equal(done.removed, 1);
	assert.deepEqual(readdirSync(dir).sort(), ["notes.json", "other-unknown.json", "pi-fresh.json"]);
});

test("sweepHeartbeats:keep 指定自己的心跳文件时不动它", async () => {
	const now = Date.now();
	const dir = registry([{ name: "pi-999.json", pid: 1, updatedAt: new Date(now - HEARTBEAT_MAX_AGE_MS - HOUR).toISOString() }]);
	const result = await sweepHeartbeats({ dir, keep: "pi-999.json" });
	assert.deepEqual(result.stale, []);
	assert.equal(readdirSync(dir).length, 1);
});

test("readHeartbeats:兼容旧格式新协议并忽略未知 JSON/损坏/工具前缀不符/过期", async () => {
	const now = Date.now();
	const dir = registry([
		{ name: "pi-new.json", raw: JSON.stringify({ version: 1, tool: "pi", pid: 1, sessionId: "new", updatedAt: new Date(now).toISOString() }) },
		{ name: "claude-legacy.json", raw: JSON.stringify({ sessionId: "legacy", updatedAt: new Date(now).toISOString() }) },
		{ name: "notes.json", raw: JSON.stringify({ tool: "pi", sessionId: "unknown", updatedAt: new Date(now).toISOString() }) },
		{ name: "pi-foreign.json", raw: JSON.stringify({ tool: "claude", sessionId: "foreign", updatedAt: new Date(now).toISOString() }) },
		{ name: "pi-broken.json", raw: "{bad" },
		{ name: "pi-stale.json", raw: JSON.stringify({ tool: "pi", sessionId: "stale", updatedAt: new Date(now - 11 * 60_000).toISOString() }) },
	]);
	const list = await readHeartbeats(new Date(now), dir);
	assert.deepEqual(list.map((item) => item.sessionId).sort(), ["legacy", "new"]);
	assert.equal(list.find((item) => item.sessionId === "legacy")?.tool, "claude");
	assert.equal(list.find((item) => item.sessionId === "new")?.version, 1);
});
