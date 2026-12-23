#!/usr/bin/env node
/**
 * Claude Code 心跳 hook 管理:由 setup.sh 调用。
 *   node scripts/claude-hook.mjs install <settings.json> <hook command>
 *   node scripts/claude-hook.mjs uninstall <settings.json>
 *
 * 只识别/移除包含 `claude-heartbeat.mjs` 的命令,不按仓库目录名猜。
 * 其它 hooks、matchers 与 settings 字段原样保留;写入走临时文件 + rename。
 */
import { chmodSync, copyFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";

const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop", "SessionEnd"];
const MATCHED_EVENTS = new Set(["PreToolUse", "PostToolUse"]);
const SCRIPT_NAME = "claude-heartbeat.mjs";

const [mode, settingsPath, hookCommand] = process.argv.slice(2);
if ((mode !== "install" && mode !== "uninstall") || !settingsPath || (mode === "install" && !hookCommand)) {
	console.error("用法: claude-hook.mjs install <settings.json> <command> | uninstall <settings.json>");
	process.exit(2);
}

function isOurCommand(command) {
	return typeof command === "string" && command.includes(SCRIPT_NAME);
}

function entryContainsOurs(entry) {
	if (!entry || typeof entry !== "object") return false;
	if (Array.isArray(entry.hooks)) return entry.hooks.some((hook) => isOurCommand(hook?.command));
	return isOurCommand(entry.command);
}

function isDesiredEntry(entry, event) {
	const expectedMatcher = MATCHED_EVENTS.has(event) ? "*" : undefined;
	if (entry?.matcher !== expectedMatcher) return false;
	if (!Array.isArray(entry.hooks) || entry.hooks.length !== 1) return false;
	const hook = entry.hooks[0];
	return hook?.type === "command" && hook.command === hookCommand;
}

function desiredEntry(event) {
	const entry = { hooks: [{ type: "command", command: hookCommand }] };
	if (MATCHED_EVENTS.has(event)) entry.matcher = "*";
	return entry;
}

function rebuildList(list, event, install) {
	const next = [];
	let keptDesired = false;
	for (const entry of Array.isArray(list) ? list : []) {
		if (!entryContainsOurs(entry)) {
			next.push(entry);
			continue;
		}
		if (install && !keptDesired && isDesiredEntry(entry, event)) {
			next.push(entry);
			keptDesired = true;
			continue;
		}
		if (Array.isArray(entry.hooks)) {
			const rest = entry.hooks.filter((hook) => !isOurCommand(hook?.command));
			if (rest.length > 0) next.push({ ...entry, hooks: rest });
		}
		// 顶层 command 形态的旧条目直接丢弃;空 hooks 条目也一并丢弃
	}
	if (install && !keptDesired) next.push(desiredEntry(event));
	return next;
}

function atomicWrite(path, content) {
	const dir = dirname(path);
	const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
	try {
		writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
		renameSync(tmp, path);
		if (process.platform !== "win32") {
			try {
				chmodSync(path, 0o600);
			} catch {
				/* 权限不足不阻塞 */
			}
		}
	} catch (error) {
		try {
			unlinkSync(tmp);
		} catch {
			/* 临时文件可能未创建 */
		}
		throw error;
	}
}

function backupOnce(path) {
	const backup = `${path}.bak`;
	if (existsSync(backup)) return backup;
	copyFileSync(path, backup);
	if (process.platform !== "win32") {
		try {
			chmodSync(backup, statSync(path).mode & 0o777);
		} catch {
			/* 忽略 */
		}
	}
	return backup;
}

if (!existsSync(settingsPath)) {
	if (mode === "uninstall") process.exit(0);
	console.error(`[ai-session-hub] 未找到 ${settingsPath},跳过 Claude 钩子`);
	process.exit(1);
}

const raw = readFileSync(settingsPath, "utf8");
let settings;
try {
	settings = JSON.parse(raw);
} catch (error) {
	console.error(`[ai-session-hub] settings.json 不是合法 JSON(${settingsPath}): ${error.message}`);
	process.exit(1);
}
if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
	console.error(`[ai-session-hub] settings.json 顶层必须是对象: ${settingsPath}`);
	process.exit(1);
}

const before = JSON.stringify(settings);
const hooks = settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks) ? settings.hooks : {};
if (mode === "install") {
	for (const event of EVENTS) hooks[event] = rebuildList(hooks[event], event, true);
} else {
	for (const event of Object.keys(hooks)) {
		const next = rebuildList(hooks[event], event, false);
		if (next.length > 0) hooks[event] = next;
		else delete hooks[event];
	}
}

if (Object.keys(hooks).length > 0) settings.hooks = hooks;
else delete settings.hooks;

const changed = JSON.stringify(settings) !== before;
if (changed) {
	if (mode === "install") backupOnce(settingsPath);
	atomicWrite(settingsPath, JSON.stringify(settings, null, 2) + "\n");
}

if (mode === "install") {
	if (changed) console.log(`[ai-session-hub] Claude 心跳钩子已安装(${EVENTS.length} 个事件)`);
	else console.log("[ai-session-hub] Claude 心跳钩子已是最新");
	if (settings.disableAllHooks) {
		console.log("[ai-session-hub] 注意: settings.json 里 disableAllHooks=true,全部钩子被禁用;");
		console.log("[ai-session-hub]       要让 Claude 心跳生效需改成 false,否则 Claude 活性走兜底推断。");
	}
} else if (changed) {
	console.log("[ai-session-hub] 已移除 Claude 心跳钩子");
} else {
	console.log("[ai-session-hub] 未发现 Claude 心跳钩子");
}
