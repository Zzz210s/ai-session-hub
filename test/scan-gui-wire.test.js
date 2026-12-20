import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { scanDshSessions } from "../src/scan/dsh.ts";
import { scanZedSessions } from "../src/scan/zed.ts";

function cleanup(dir) {
	rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

async function makeZedDb(data) {
	const dir = mkdtempSync(join(tmpdir(), "ais-zed-wire-"));
	const dbPath = join(dir, "threads.db");
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(dbPath);
	db.exec("CREATE TABLE threads (id TEXT, summary TEXT, updated_at TEXT, created_at TEXT, folder_paths TEXT, parent_id TEXT, data BLOB)");
	db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)").run(
		"t1",
		"Zed面板汉化方法",
		"2026-12-20T10:00:00.000000000+00:00",
		"2026-12-20T09:00:00.000000000+00:00",
		"C:\\work",
		null,
		data,
	);
	db.close();
	return { dir, dbPath };
}

test("scanZedSessions:从 data blob 取首条用户消息与消息条数,标题仍是 summary", async () => {
	const blob = zstdCompressSync(
		Buffer.from(
			JSON.stringify({
				messages: [
					{ User: { content: [{ Text: "如何汉化 Zed 面板" }] } },
					{ Agent: { content: [{ Text: "改语言设置" }] } },
				],
			}),
		),
	);
	const { dir, dbPath } = await makeZedDb(blob);
	try {
		const [row] = await scanZedSessions(dbPath);
		assert.equal(row.firstMessage, "如何汉化 Zed 面板");
		assert.equal(row.messageCount, 2);
		assert.equal(row.topic, "Zed面板汉化方法");
		assert.equal(row.name, "Zed面板汉化方法");
	} finally {
		cleanup(dir);
	}
});

test("scanZedSessions:blob 解不开时 firstMessage 退回摘要、不报 messageCount", async () => {
	const { dir, dbPath } = await makeZedDb(Buffer.alloc(10));
	try {
		const [row] = await scanZedSessions(dbPath);
		assert.equal(row.firstMessage, "Zed面板汉化方法");
		assert.equal(row.messageCount, undefined);
	} finally {
		cleanup(dir);
	}
});

function makeDshHome(body) {
	const home = mkdtempSync(join(tmpdir(), "ais-dsh-wire-"));
	const id = "s1";
	const slug = "--C-Users-23652-work--";
	mkdirSync(join(home, "storages", "session_projcache", "sessions"), { recursive: true });
	writeFileSync(
		join(home, "storages", "session_projcache", "sessions", `${id}.json`),
		JSON.stringify({ record: { rows: { title: { val: "配置 deepseek harness" }, sessionListMetadata: { val: { lastPromptAt: 1791092696504 } } } } }),
	);
	mkdirSync(join(home, "sessions", slug, id), { recursive: true });
	if (body) writeFileSync(join(home, "sessions", slug, id, "session.v4.jsonl.zstd"), body);
	return { home, id };
}

test("scanDshSessions:逐帧解正文取真实用户首条消息与消息条数", async () => {
	const events = [
		{ type: "session", seq: 1 },
		{ type: "user/message", data: { source: { kind: "skill-catalog" }, content: [{ type: "text", text: "<system-reminder>x" }] } },
		{ type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text: "帮我配一下 harness" }] } },
		{ type: "assistant/message", data: { content: [{ type: "text", text: "好的" }] } },
	];
	const body = Buffer.concat(events.map((e) => zstdCompressSync(Buffer.from(`${JSON.stringify(e)}\n`))));
	const { home } = makeDshHome(body);
	try {
		const [row] = await scanDshSessions(home);
		assert.equal(row.firstMessage, "帮我配一下 harness");
		assert.equal(row.messageCount, 2);
	} finally {
		cleanup(home);
	}
});

test("scanDshSessions:正文坏/缺失时退回标题,不抛", async () => {
	const { home } = makeDshHome(Buffer.alloc(4096));
	try {
		const [row] = await scanDshSessions(home);
		assert.equal(row.firstMessage, "配置 deepseek harness");
		assert.equal(row.messageCount, undefined);
	} finally {
		cleanup(home);
	}
});
