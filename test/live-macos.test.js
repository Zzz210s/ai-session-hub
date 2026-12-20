/**
 * macOS 实况探测与平台路径(纯解析函数,任意平台可跑)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	classifyBsdPsRows,
	parseBsdElapsed,
	parseBsdPsOutput,
	parseMacGuiProcesses,
} from "../src/live/macos.ts";
import { opencodeDbPath } from "../src/scan/opencode.ts";
import { zedThreadsDbPath } from "../src/scan/zed.ts";

test("parseBsdElapsed:BSD etime 的 ss / mm:ss / hh:mm:ss / dd-hh:mm:ss", () => {
	assert.equal(parseBsdElapsed("42"), 42);
	assert.equal(parseBsdElapsed("01:02"), 62);
	assert.equal(parseBsdElapsed("01:02:03"), 3723);
	assert.equal(parseBsdElapsed("2-01:02:03"), 2 * 86400 + 3723);
	assert.equal(parseBsdElapsed("  "), 0);
	assert.equal(parseBsdElapsed("bad"), 0);
	assert.equal(parseBsdElapsed("1:2:3:4"), 0);
});

const PS_SAMPLE = `  101     1 01:00 ttys001 /usr/bin/node /opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js --session a.jsonl
  102   101 00:12 ttys001 /usr/bin/node /tmp/x/pi-coding-agent/dist/cli.js --mode json
  200     1  1-02:03:04 ??     /usr/bin/node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js
  201     1 00:05 ttys002 /opt/homebrew/bin/opencode --session abc
  202     1 00:01 ??     /opt/homebrew/bin/node /tmp/pi-coding-agent/dist/cli.js
    9     1 12:00 ??     -zsh
`;

test("parseBsdPsOutput:按 BSD ps 列切开,命令行里的空格不影响", () => {
	const rows = parseBsdPsOutput(PS_SAMPLE);
	assert.equal(rows.length, 6);
	assert.deepEqual(rows[0], {
		pid: 101,
		ppid: 1,
		elapsedSeconds: 60,
		tty: "ttys001",
		args: "/usr/bin/node /opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js --session a.jsonl",
	});
	assert.equal(rows[2].tty, "??", "无终端的进程 tty 是 ??");
	assert.equal(rows[2].elapsedSeconds, 86400 + 7384);
});

test("parseBsdPsOutput:空行与表头跳过", () => {
	assert.deepEqual(parseBsdPsOutput("\n  \nPID PPID ELAPSED TTY CMD\n?? oops\n"), []);
});

test("classifyBsdPsRows:识别 pi/claude/opencode,子代理标记为内部", () => {
	const now = Date.now();
	const processes = classifyBsdPsRows(parseBsdPsOutput(PS_SAMPLE), now);
	assert.deepEqual(
		processes.map((p) => [p.tool, p.pid, p.internal === true]),
		[
			["pi", 101, false],
			["pi", 102, true],
			["claude", 200, false],
			["opencode", 201, false],
			["pi", 202, false],
		],
		"zsh 自身不算会话",
	);
	assert.equal(processes[0].startedAt.getTime(), now - 60 * 1000);
});

test("parseMacGuiProcesses:.app 包内进程认出 Zed / DeepSeek Harness 并按 pid 去重", () => {
	const sample = [
		"  501 /Applications/Zed.app/Contents/MacOS/zed",
		"  502 /Applications/Zed.app/Contents/MacOS/zed",
		"  601 /Applications/DeepSeek Harness.app/Contents/MacOS/deepseek-harness",
		"  701 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal",
	].join("\n");
	const apps = parseMacGuiProcesses(sample);
	assert.deepEqual(
		apps.map((a) => [a.tool, a.pid, a.hwnd, a.title]),
		[
			["zed", 501, "501", "Zed"],
			["dsh", 601, "601", "DeepSeek Harness"],
		],
	);
});

test("macOS 会话库路径:Zed 走 Application Support,opencode 优先其 macOS 路径", () => {
	const fakeHome = "/fakehome";
	const zed = zedThreadsDbPath({}, "darwin", fakeHome);
	assert.match(zed, /Library[\\/]Application Support[\\/]Zed[\\/]threads[\\/]threads\.db$/);
	const opencode = opencodeDbPath({}, "darwin", fakeHome);
	assert.match(opencode, /Library[\\/]Application Support[\\/]opencode[\\/]opencode\.db$/);
	const linuxZed = zedThreadsDbPath({ XDG_DATA_HOME: "/data" }, "linux", fakeHome);
	assert.match(linuxZed, /^[\\/]data[\\/]zed[\\/]threads[\\/]threads\.db$/);
});
