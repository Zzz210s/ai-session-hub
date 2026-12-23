/**
 * M6 安装/卸载脚本:
 * - setup.sh: 含空格/引号/`$` 的仓库路径、Claude hook 幂等安装/备份/卸载、pi 扩展差异备份、ais.path 原子写入、整体卸载
 * - install.sh: marker PATH 块清理(含 CRLF)、--uninstall-node、独立卸载 node
 * - install.ps1: PowerShell 语法检查
 * 所有 HOME / XDG_DATA_HOME 都指向临时目录,不触碰真实用户环境。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop", "SessionEnd"];
const posix = (p) => p.replaceAll("\\", "/");

function runBash(args, options = {}) {
	const result = spawnSync("bash", args, {
		encoding: "utf8",
		...options,
	});
	assert.equal(result.status, 0, `bash ${args.join(" ")} 失败(${result.status}):\n${result.stdout}\n${result.stderr}`);
	return result;
}

function copyTree(files, fromRoot, toRoot) {
	for (const rel of files) {
		const target = join(toRoot, rel);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(join(fromRoot, rel), target);
	}
}

const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;

test("setup.sh:空格/引号/$ 仓库路径下 hook 幂等安装、备份、卸载可逆", { skip: hasBash ? false : "bash 不可用" }, () => {
	const box = mkdtempSync(join(tmpdir(), "ais-setup-"));
	try {
		const repo = join(box, "repo with space & quote' $x");
		copyTree(
			[
				"setup.sh",
				"scripts/claude-hook.mjs",
				"bin/ais",
				"bin/ais.cmd",
				"bin/ais.ps1",
				"integrations/pi-heartbeat.ts",
				"integrations/claude-heartbeat.mjs",
			],
			ROOT,
			repo,
		);
		chmodSync(join(repo, "setup.sh"), 0o755);
		const home = join(box, "home");
		const extDir = join(home, ".pi", "agent", "extensions");
		const claudeDir = join(home, ".claude");
		const binDir = join(home, "bin");
		mkdirSync(extDir, { recursive: true });
		mkdirSync(claudeDir, { recursive: true });
		mkdirSync(binDir, { recursive: true });

		const settingsPath = join(claudeDir, "settings.json");
		const originalSettings = `${JSON.stringify(
			{
				theme: "dark",
				permissions: { allow: ["Read"] },
				hooks: {
					SessionStart: [
						{ hooks: [{ type: "command", command: "echo keep-session-start" }] },
						{ hooks: [{ type: "command", command: "node /old/repo/claude-heartbeat.mjs" }] },
					],
					PreToolUse: [
						{ matcher: "Bash", hooks: [{ type: "command", command: "echo keep-pretool" }] },
						{ matcher: "Read", hooks: [{ type: "command", command: "node /old/repo/claude-heartbeat.mjs" }] },
					],
					Stop: [
						{ hooks: [{ type: "command", command: "echo unrelated ai-session-hub" }] },
						{ hooks: [{ type: "command", command: "echo old ai-session-hub/hook.mjs" }] },
					],
				},
			},
			null,
			2,
		)}\n`;
		writeFileSync(settingsPath, originalSettings, "utf8");
		const liveDir = posix(join(home, ".ai-sessions", "live"));
		const env = { ...process.env, HOME: posix(home), USERPROFILE: home, AIS_LIVE_DIR: liveDir };
		for (const key of ["CLAUDE_SETTINGS", "PI_AGENT_DIR"]) delete env[key];
		const runSetup = (args) => {
			const result = spawnSync("bash", [posix(join(repo, "setup.sh")), ...args], {
				cwd: posix(repo),
				env,
				encoding: "utf8",
			});
			assert.equal(result.status, 0, `setup.sh ${args.join(" ")} 失败:\n${result.stdout}\n${result.stderr}`);
			return result;
		};
		const readSettings = () => JSON.parse(readFileSync(settingsPath, "utf8"));
		const collectCommands = (settings) => {
			const result = [];
			for (const list of Object.values(settings.hooks ?? {})) {
				for (const entry of list) for (const hook of entry.hooks ?? []) result.push(hook.command);
			}
			return result;
		};

		// --- 首次安装 ---
		runSetup(["--install-claude-hook"]);
		const settings = readSettings();
		assert.equal(settings.theme, "dark");
		assert.deepEqual(settings.permissions, { allow: ["Read"] });
		assert.equal(readFileSync(`${settingsPath}.bak`, "utf8"), originalSettings, "首次安装应备份原始 settings.json");
		const commands = collectCommands(settings);
		assert.ok(commands.includes("echo keep-session-start"));
		assert.ok(commands.includes("echo keep-pretool"));
		assert.ok(commands.includes("echo unrelated ai-session-hub"), "只按 claude-heartbeat.mjs 识别,不按目录名误删");
		assert.ok(commands.includes("echo old ai-session-hub/hook.mjs"));
		for (const event of EVENTS) {
			const list = settings.hooks[event];
			assert.ok(Array.isArray(list), `事件 ${event} 应有 hooks`);
			const ours = list.filter((entry) => (entry.hooks ?? []).some((hook) => String(hook.command).includes("claude-heartbeat.mjs")));
			assert.equal(ours.length, 1, `事件 ${event} 应恰好安装 1 个心跳 hook`);
			if (event === "PreToolUse" || event === "PostToolUse") assert.equal(ours[0].matcher, "*");
			else assert.equal(ours[0].matcher, undefined);
		}
		assert.deepEqual(settings.hooks.SessionStart[0], {
			hooks: [{ type: "command", command: "echo keep-session-start" }],
		});
		assert.deepEqual(settings.hooks.PreToolUse[0], {
			matcher: "Bash",
			hooks: [{ type: "command", command: "echo keep-pretool" }],
		});
		const installedHook = settings.hooks.SessionStart.find((entry) =>
			(entry.hooks ?? []).some((hook) => String(hook.command).includes("claude-heartbeat.mjs")),
		);
		const hookCommand = installedHook.hooks[0].command;
		assert.ok(hookCommand.startsWith("node '") && hookCommand.endsWith("'"), `路径应使用单引号 shell 转义: ${hookCommand}`);
		// 从任意工作目录通过 bash 执行 settings 中保存的命令,验证空格/单引号/$ 均安全且真的能写心跳
		const hookRun = spawnSync("bash", ["-c", hookCommand], {
			cwd: posix(box),
			env,
			input: JSON.stringify({
				hook_event_name: "SessionStart",
				session_id: "setup hook id",
				transcript_path: join(box, "t.jsonl"),
				cwd: box,
			}),
			encoding: "utf8",
		});
		assert.equal(hookRun.status, 0, `安装出的 hook 命令无法执行: ${hookRun.stderr}`);
		const liveFile = join(home, ".ai-sessions", "live", "claude-setup hook id.json");
		assert.equal(existsSync(liveFile), true, "hook 命令应能在心跳目录写入文件");
		assert.equal(JSON.parse(readFileSync(liveFile, "utf8")).sessionId, "setup hook id");

		const installedExt = join(extDir, "pi-heartbeat.ts");
		assert.deepEqual(readFileSync(installedExt), readFileSync(join(repo, "integrations", "pi-heartbeat.ts")));
		assert.equal(existsSync(`${installedExt}.bak`), false, "首次安装无需备份旧扩展");
		const aisPath = join(binDir, "ais.path");
		assert.ok(readFileSync(aisPath, "utf8").trim().includes("repo with space"), "ais.path 应记录真实仓库路径");
		for (const name of ["ais", "ais.cmd", "ais.ps1"]) {
			assert.deepEqual(readFileSync(join(binDir, name)), readFileSync(join(repo, "bin", name)), `${name} 应已复制`);
		}

		// --- 重复安装:无变化不写 settings、不产生重复 hook / 备份 ---
		const rawAfterFirst = readFileSync(settingsPath, "utf8");
		runSetup(["--install-claude-hook"]);
		assert.equal(readFileSync(settingsPath, "utf8"), rawAfterFirst, "重复安装不应改动已最新的 settings.json");
		assert.equal(existsSync(`${installedExt}.bak`), false, "扩展内容相同不应覆盖/备份");
		const beforeCount = readFileSync(settingsPath, "utf8").split("claude-heartbeat.mjs").length - 1;
		runSetup(["--install-claude-hook"]);
		assert.equal(readFileSync(settingsPath, "utf8").split("claude-heartbeat.mjs").length - 1, beforeCount);

		// --- pi 扩展被改动:重装前备份旧文件 ---
		writeFileSync(installedExt, "// user modified old extension\n", "utf8");
		runSetup(["--install-claude-hook"]);
		assert.equal(readFileSync(`${installedExt}.bak`, "utf8"), "// user modified old extension\n");
		assert.deepEqual(readFileSync(installedExt), readFileSync(join(repo, "integrations", "pi-heartbeat.ts")));

		// --- 仅卸载 Claude hook:其它内容与安装产物保留 ---
		runSetup(["--uninstall-claude-hook"]);
		const afterHookUninstall = readSettings();
		assert.equal(collectCommands(afterHookUninstall).some((cmd) => cmd.includes("claude-heartbeat.mjs")), false);
		assert.ok(collectCommands(afterHookUninstall).includes("echo keep-session-start"));
		assert.ok(collectCommands(afterHookUninstall).includes("echo unrelated ai-session-hub"));
		assert.ok(collectCommands(afterHookUninstall).includes("echo old ai-session-hub/hook.mjs"));
		assert.equal(existsSync(installedExt), true, "仅卸载 hook 不应删除扩展");
		for (const p of [join(binDir, "ais"), join(binDir, "ais.cmd"), join(binDir, "ais.ps1"), aisPath]) {
			assert.equal(existsSync(p), true, `仅卸载 hook 应保留 ${p}`);
		}
		const rawAfterHookUninstall = readFileSync(settingsPath, "utf8");
		runSetup(["--uninstall-claude-hook"]);
		assert.equal(readFileSync(settingsPath, "utf8"), rawAfterHookUninstall, "重复卸载 hook 应幂等");

		// --- 整体卸载:移除 hook 与安装产物,保留用户设置和其它 hooks ---
		runSetup(["--install-claude-hook"]);
		runSetup(["--uninstall"]);
		const afterUninstall = readSettings();
		assert.equal(collectCommands(afterUninstall).some((cmd) => cmd.includes("claude-heartbeat.mjs")), false);
		assert.equal(afterUninstall.theme, "dark");
		assert.ok(collectCommands(afterUninstall).includes("echo keep-session-start"));
		assert.ok(collectCommands(afterUninstall).includes("echo keep-pretool"));
		assert.equal(existsSync(installedExt), false, "整体卸载应移除 pi 扩展");
		for (const p of [join(binDir, "ais"), join(binDir, "ais.cmd"), join(binDir, "ais.ps1"), aisPath]) {
			assert.equal(existsSync(p), false, `整体卸载应移除 ${p}`);
		}
		runSetup(["--uninstall"]);
	} finally {
		rmSync(box, { recursive: true, force: true });
	}
});

test("install.sh:按 marker 清理 PATH 块(含 CRLF)与 --uninstall-node", { skip: hasBash ? false : "bash 不可用" }, () => {
	const box = mkdtempSync(join(tmpdir(), "ais-install-"));
	try {
		const home = join(box, "home");
		const data = join(box, "data");
		const installDir = join(data, "ai-session-hub");
		const nodeDir = join(data, "node");
		const shim = join(home, ".local", "bin", "ais");
		mkdirSync(installDir, { recursive: true });
		mkdirSync(join(nodeDir, "bin"), { recursive: true });
		mkdirSync(dirname(shim), { recursive: true });
		writeFileSync(join(installDir, "marker.txt"), "installed", "utf8");
		writeFileSync(join(nodeDir, "bin", "node"), "node", "utf8");
		writeFileSync(shim, "shim", "utf8");
		const profile = join(home, ".profile");
		const bashrc = join(home, ".bashrc");
		const zshrc = join(home, ".zshrc");
		writeFileSync(
			profile,
			"keep-before\n# >>> ai-session-hub >>>\nexport PATH=\"/x/node/bin:/x/bin\":$PATH\n# <<< ai-session-hub <<<\nkeep-after\n",
			"utf8",
		);
		writeFileSync(
			bashrc,
			"before\r\n# >>> ai-session-hub >>>\r\nexport PATH=\"/y/bin\":$PATH\r\n# <<< ai-session-hub <<<\r\nafter\r\n",
			"utf8",
		);
		writeFileSync(zshrc, "export ZDOTDIR=$HOME\n", "utf8");
		const env = {
			...process.env,
			HOME: posix(home),
			XDG_DATA_HOME: posix(data),
			AIS_INSTALL_DIR: posix(installDir),
		};
		// Git Bash 的 uname 是 MINGW*,让脚本走 Linux 分支即可测试卸载逻辑
		const runInstall = (args) => {
			const result = spawnSync(
				"bash",
				["-c", 'uname() { echo Linux; }; export -f uname; exec bash "$@"', "bash", posix(join(ROOT, "install.sh")), ...args],
				{ env, encoding: "utf8" },
			);
			assert.equal(result.status, 0, `install.sh ${args.join(" ")} 失败:\n${result.stdout}\n${result.stderr}`);
			return result;
		};

		// 先验证 --uninstall-node 单独使用只删 node 目录
		runInstall(["--uninstall-node"]);
		assert.equal(existsSync(nodeDir), false, "--uninstall-node 应删除 node 目录");
		assert.equal(existsSync(installDir), true, "单独卸载 node 不应删除程序目录");
		assert.equal(existsSync(shim), true, "单独卸载 node 不应删除 shim");
		assert.ok(readFileSync(profile, "utf8").includes("# >>> ai-session-hub >>>"), "单独卸载 node 不应改 shell 启动文件");

		// 重建 node 目录,执行完整卸载
		mkdirSync(join(nodeDir, "bin"), { recursive: true });
		writeFileSync(join(nodeDir, "bin", "node"), "node", "utf8");
		runInstall(["--uninstall", "--uninstall-node"]);
		assert.equal(existsSync(installDir), false, "卸载应删除程序目录");
		assert.equal(existsSync(shim), false, "卸载应删除 shim");
		assert.equal(existsSync(nodeDir), false, "--uninstall-node 应删除 node 目录");
		assert.equal(readFileSync(profile, "utf8"), "keep-before\nkeep-after\n");
		assert.equal(readFileSync(bashrc, "utf8").replaceAll("\r\n", "\n"), "before\nafter\n");
		assert.equal(readFileSync(zshrc, "utf8"), "export ZDOTDIR=$HOME\n", "未含 marker 的文件不能改动");
		runInstall(["--uninstall", "--uninstall-node"]);
	} finally {
		rmSync(box, { recursive: true, force: true });
	}
});

test("install.ps1:PowerShell 语法检查", { skip: process.platform !== "win32" ? "仅在 Windows PowerShell 上检查" : false }, () => {
	const script = join(ROOT, "install.ps1").replace(/'/g, "''");
	const command = `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${script}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { Write-Host $_.Message }; exit 1 }`;
	const result = spawnSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8" });
	assert.equal(result.status, 0, `PowerShell 语法错误:\n${result.stdout}\n${result.stderr}`);
});
