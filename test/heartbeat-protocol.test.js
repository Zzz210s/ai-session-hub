/**
 * M5 心跳协议:新格式字段、原子写入、权限、命名空间清理、并发与旧格式兼容。
 * 集成脚本用 AIS_LIVE_DIR 隔离临时目录,不触碰真实 ~/.ai-sessions/live。
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLAUDE = join(ROOT, "integrations", "claude-heartbeat.mjs");
const PI = join(ROOT, "integrations", "pi-heartbeat.ts");
const OLD = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();

function temp(prefix = "ais-hbp-") {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	return { dir, live: join(dir, "live"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function runClaude(live, payload) {
	const result = spawnSync(process.execPath, [CLAUDE], {
		input: JSON.stringify(payload),
		env: { ...process.env, AIS_LIVE_DIR: live },
		encoding: "utf8",
	});
	assert.equal(result.status, 0, `Claude 心跳脚本应静默成功: ${result.stderr}`);
	return result;
}

function runClaudeAsync(live, payload) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [CLAUDE], {
			env: { ...process.env, AIS_LIVE_DIR: live },
			stdio: ["pipe", "ignore", "pipe"],
		});
		let stderr = "";
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) resolve();
			else reject(new Error(`Claude 心跳脚本退出 ${code}: ${stderr}`));
		});
		child.stdin.end(JSON.stringify(payload));
	});
}

test("claude 心跳:写入版本/pid/sessionId/updatedAt,新目录 0700 文件 0600,无临时文件", () => {
	const box = temp();
	try {
		// 目标已是损坏文件:原子 rename 应整体覆盖,而不是把坏内容留在原地
		mkdirSync(box.live, { recursive: true });
		writeFileSync(join(box.live, "claude-s1.json"), "{broken");
		runClaude(box.live, {
			hook_event_name: "SessionStart",
			session_id: "s1",
			transcript_path: join(box.dir, "s1.jsonl"),
			cwd: box.dir,
		});
		const file = join(box.live, "claude-s1.json");
		const hb = JSON.parse(readFileSync(file, "utf8"));
		assert.equal(hb.version, 1);
		assert.equal(hb.tool, "claude");
		assert.equal(Number.isInteger(hb.pid) && hb.pid > 0, true);
		assert.equal(hb.sessionId, "s1");
		assert.equal(hb.status, "idle");
		assert.equal(hb.attention, false);
		assert.equal(Number.isFinite(Date.parse(hb.updatedAt)), true);
		assert.equal(readdirSync(box.live).some((name) => name.endsWith(".tmp")), false, "不能遗留临时文件");
		if (process.platform !== "win32") {
			assert.equal(statSync(box.live).mode & 0o777, 0o700);
			assert.equal(statSync(file).mode & 0o777, 0o600);
		}
		runClaude(box.live, { hook_event_name: "PreToolUse", session_id: "s1" });
		assert.equal(JSON.parse(readFileSync(file, "utf8")).status, "tool");
		runClaude(box.live, { hook_event_name: "SessionEnd", session_id: "s1" });
		assert.equal(existsSync(file), false);
	} finally {
		box.cleanup();
	}
});

test("claude 心跳:并发写入始终得到完整 JSON,最终结果无临时文件", async () => {
	const box = temp();
	try {
		const events = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop", "UserPromptSubmit", "PreToolUse"];
		await Promise.all(events.map((hook_event_name, index) => runClaudeAsync(box.live, { hook_event_name, session_id: "race", index })));
		const file = join(box.live, "claude-race.json");
		const hb = JSON.parse(readFileSync(file, "utf8"));
		assert.equal(hb.version, 1);
		assert.equal(hb.sessionId, "race");
		assert.equal(readdirSync(box.live).some((name) => name.endsWith(".tmp")), false);
	} finally {
		box.cleanup();
	}
});

test("claude 心跳:只清本工具命名空间,未知 JSON/其它工具/损坏的未知文件不动", () => {
	const box = temp();
	try {
		mkdirSync(box.live, { recursive: true });
		writeFileSync(join(box.live, "claude-own-old.json"), JSON.stringify({ tool: "claude", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "claude-legacy-old.json"), JSON.stringify({ pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "claude-foreign.json"), JSON.stringify({ tool: "other", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "claude-broken.json"), "{broken");
		writeFileSync(join(box.live, "pi-old.json"), JSON.stringify({ tool: "pi", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "notes.json"), JSON.stringify({ version: 1, tool: "claude", updatedAt: OLD }));
		writeFileSync(join(box.live, "other.json"), "{broken");
		runClaude(box.live, { hook_event_name: "SessionStart", session_id: "keep" });
		const names = readdirSync(box.live).sort();
		assert.deepEqual(names, ["claude-foreign.json", "claude-keep.json", "notes.json", "other.json", "pi-old.json"]);
	} finally {
		box.cleanup();
	}
});

test("pi 心跳:写入新协议、原子文件、只清 pi- 下本工具旧文件,退出删除自己的心跳", async () => {
	const box = temp();
	const previous = process.env.AIS_LIVE_DIR;
	process.env.AIS_LIVE_DIR = box.live;
	try {
		mkdirSync(box.live, { recursive: true });
		writeFileSync(join(box.live, "pi-old.json"), JSON.stringify({ tool: "pi", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "pi-foreign.json"), JSON.stringify({ tool: "claude", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "claude-old.json"), JSON.stringify({ tool: "claude", pid: 999999, updatedAt: OLD }));
		writeFileSync(join(box.live, "notes.json"), "{broken");

		const mod = await import(pathToFileURL(PI).href);
		const handlers = new Map();
		const api = { on(event, handler) { handlers.set(event, handler); } };
		mod.default(api);
		const ctx = {
			sessionManager: {
				getSessionId: () => "pi-session",
				getSessionFile: () => join(box.dir, "pi-session.jsonl"),
				getCwd: () => box.dir,
				getSessionName: () => "demo",
			},
		};
		await handlers.get("session_start")({}, ctx);
		const file = join(box.live, `pi-${process.pid}.json`);
		let hb = JSON.parse(readFileSync(file, "utf8"));
		assert.equal(hb.version, 1);
		assert.equal(hb.tool, "pi");
		assert.equal(hb.pid, process.pid);
		assert.equal(hb.sessionId, "pi-session");
		assert.equal(hb.name, "demo");
		assert.equal(hb.status, "idle");
		assert.equal(Number.isFinite(Date.parse(hb.updatedAt)), true);
		assert.equal(readdirSync(box.live).some((name) => name.endsWith(".tmp")), false);
		if (process.platform !== "win32") {
			assert.equal(statSync(box.live).mode & 0o777, 0o700);
			assert.equal(statSync(file).mode & 0o777, 0o600);
		}
		assert.equal(existsSync(join(box.live, "pi-old.json")), false, "本工具旧前缀心跳应被清理");
		assert.equal(existsSync(join(box.live, "pi-foreign.json")), true, "tool 字段指向别家的文件不能删");
		assert.equal(existsSync(join(box.live, "claude-old.json")), true, "其它工具命名空间不能动");
		assert.equal(existsSync(join(box.live, "notes.json")), true, "未知 JSON 不能动");

		await handlers.get("agent_start")();
		hb = JSON.parse(readFileSync(file, "utf8"));
		assert.equal(hb.status, "working");

		await handlers.get("session_shutdown")();
		assert.equal(existsSync(file), false, "退出时删除自己的心跳");
		assert.equal(existsSync(join(box.live, "claude-old.json")), true);
	} finally {
		if (previous === undefined) delete process.env.AIS_LIVE_DIR;
		else process.env.AIS_LIVE_DIR = previous;
		box.cleanup();
	}
});
