/**
 * 剪贴板写入:非 ASCII 不能走 clip.exe(它按控制台代码页 CP936 解 stdin 的 UTF-8 字节),
 * 故 Windows 断言命令选择与 base64 注入;stdin 提前关闭时必须按失败返回,不能报成功。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, unlinkSync } from "node:fs";
import { clipboardPlan, copyToClipboard, runClipboardPlan, writeClipboard } from "../src/clipboard.ts";

const WIN = process.platform === "win32";

/** 从计划脚本里取回临时文件路径(超长文本分支) */
function tempPathOf(plan) {
	const matched = plan.args.join(" ").match(/'([^']*ais-clipboard-[^']*\.txt)'/);
	return matched?.[1];
}

test("clipboardPlan:Windows 用 PowerShell 内联 base64,不把文本喂给 clip.exe", () => {
	const text = "测试ABC123 · 中文路径 F:\\0-Note";
	const plan = clipboardPlan(text, {}, "win32");
	assert.match(plan.clip, /powershell\.exe$/);
	assert.equal(plan.stdin, "", "Windows 下文本编进命令行参数,stdin 应为空");
	const script = plan.args.join(" ");
	assert.match(script, /Set-Clipboard/);
	const encoded = script.match(/FromBase64String\('([^']*)'\)/);
	assert.ok(encoded, "脚本应含 base64 参数");
	assert.equal(Buffer.from(encoded[1], "base64").toString("utf8"), text, "base64 应能还原原文");
	assert.equal(plan.fallback?.clip, "clip.exe", "PowerShell 缺失时应能退回 clip.exe");
});

test("clipboardPlan:空文本仍走 PowerShell(Set-Clipboard 不接受空串,脚本里换成 $null)", () => {
	const plan = clipboardPlan("", {}, "win32");
	assert.equal(plan.stdin, "");
	const script = plan.args.join(" ");
	assert.equal(script.match(/FromBase64String\('([^']*)'\)/)?.[1], "");
	assert.match(script, /\$null/, "空串要换成 $null 才不会让 Set-Clipboard 报错");
});

test("clipboardPlan:超长文本优先 stdin,不内联 base64 也不提前落临时文件", () => {
	const text = "x".repeat(5000);
	let writes = 0;
	const plan = clipboardPlan(text, {}, "win32", {
		writeTemp: () => {
			writes++;
		},
	});
	assert.equal(plan.stdin, text, "长文本应走 stdin");
	const script = plan.args.join(" ");
	assert.match(script, /OpenStandardInput/);
	assert.match(script, /Set-Clipboard/);
	assert.ok(!script.includes(Buffer.from(text, "utf8").toString("base64")), "不该内联 base64");
	assert.ok(!script.includes("ReadAllText"), "正常长文本路径不该读写临时文件");
	assert.equal(plan.retryFallbackOnFailure, true);
	assert.equal(writes, 0, "正常路径不创建包含正文的临时文件");
});

test("clipboardPlan:Linux 优先 Wayland 的 wl-copy,再 xclip,文本走 stdin", () => {
	assert.deepEqual(clipboardPlan("hi", {}, "linux"), { clip: "wl-copy", args: [], stdin: "hi", text: "hi" });
	assert.deepEqual(clipboardPlan("hi", { WAYLAND_DISPLAY: "wayland-0" }, "linux"), {
		clip: "wl-copy",
		args: [],
		stdin: "hi",
		text: "hi",
	});
	assert.deepEqual(clipboardPlan("hi", { DISPLAY: ":0" }, "linux"), {
		clip: "xclip",
		args: ["-selection", "clipboard"],
		stdin: "hi",
		text: "hi",
	});
});

test("clipboardPlan:macOS 走 pbcopy,文本走 stdin", () => {
	assert.deepEqual(clipboardPlan("hi", {}, "darwin"), { clip: "pbcopy", args: [], stdin: "hi", text: "hi" });
});

test("writeClipboard:子进程提前关闭 stdin 按失败返回(EOF 不再 uncaught)", async () => {
	const [clip, args] = WIN ? ["cmd.exe", ["/c", "exit"]] : ["sh", ["-c", "exit"]];
	const result = await writeClipboard({ clip, args, stdin: "x".repeat(300000), text: "big" });
	assert.equal(result.ok, false, "stdin 写不进去就不该报成功");
	assert.match(result.detail, /复制失败/);
});

test("writeClipboard:正常命令写入后回「已复制: 文本」", async () => {
	const [clip, args] = WIN ? ["cmd.exe", ["/c", "more"]] : ["cat", []];
	const result = await writeClipboard({ clip, args, stdin: "hello", text: "hello" });
	assert.deepEqual(result, { ok: true, detail: "已复制: hello" });
});

test("writeClipboard:命令不存在时按失败返回且不挂起(回归:spawn 失败只 emit close)", async () => {
	const result = await Promise.race([
		writeClipboard({ clip: "definitely-not-a-command-xyz", args: [], stdin: "x", text: "x" }),
		new Promise((resolve) => setTimeout(() => resolve("TIMEOUT"), 3000)),
	]);
	assert.notEqual(result, "TIMEOUT", "spawn ENOENT 不该让 Promise 永久 pending");
	assert.equal(result.ok, false);
	assert.match(result.detail, /复制失败/);
});

test("writeClipboard:子进程不读 stdin 也不退出时由 timeout 兜底", async () => {
	const plan = { clip: process.execPath, args: ["-e", "setTimeout(() => {}, 30000)"], stdin: "x", text: "x" };
	const result = await writeClipboard(plan, 300);
	assert.equal(result.ok, false);
	assert.match(result.detail, /复制失败/);
});

test("runClipboardPlan:命令缺失时按 fallback 回退,并如实说明可能乱码", async () => {
	const [clip, args] = WIN ? ["cmd.exe", ["/c", "more"]] : ["cat", []];
	const result = await runClipboardPlan({
		clip: "definitely-not-a-command-xyz",
		args: [],
		stdin: "x",
		text: "x",
		fallback: { clip, args, stdin: "x", text: "x" },
	});
	assert.equal(result.ok, true);
	assert.match(result.detail, /回退/);
});

test("runClipboardPlan:用户文本含 ENOENT 时不误触发回退(只认失败描述首行)", async () => {
	const [okClip, okArgs] = WIN ? ["cmd.exe", ["/c", "more"]] : ["cat", []];
	const userText = "ENOENT 只是用户文本,不是命令缺失";
	const result = await runClipboardPlan({
		clip: process.execPath,
		args: ["-e", "process.exit(3)"],
		stdin: "",
		text: userText,
		fallback: { clip: okClip, args: okArgs, stdin: userText, text: userText },
	});
	assert.equal(result.ok, false, "真失败要如实返回失败,不能拿用户文本里的 ENOENT 去回退");
	assert.match(result.detail, /复制失败/);
});

test("runClipboardPlan:失败时才创建延迟回退临时文件,并用 Node 侧清理", async () => {
	const plan = clipboardPlan("x".repeat(5000), {}, "win32");
	plan.clip = "definitely-not-a-command-xyz";
	const fallback = plan.fallback;
	assert.ok(fallback, "失败时才按需获取临时文件回退计划");
	const path = tempPathOf(fallback);
	assert.ok(path && existsSync(path), "回退创建后临时文件应已落盘");
	fallback.clip = "definitely-not-a-command-xyz";
	fallback.fallback = undefined;
	const result = await runClipboardPlan(plan);
	assert.equal(result.ok, false);
	assert.ok(!existsSync(path), "失败后不应残留临时文件");
});

test("runClipboardPlan:主路径成功不触碰延迟回退,不创建临时文件", async () => {
	let writes = 0;
	const plan = clipboardPlan("x".repeat(5000), {}, "win32", {
		writeTemp: () => {
			writes++;
			throw new Error("不该创建临时文件");
		},
	});
	plan.clip = process.execPath;
	plan.args = ["-e", ""];
	plan.stdin = "";
	const result = await runClipboardPlan(plan);
	assert.equal(result.ok, true);
	assert.equal(writes, 0);
});

test("clipboardPlan:延迟回退的同毫秒临时文件仍互不覆盖,且可清理", () => {
	const firstPlan = clipboardPlan("x".repeat(5000), {}, "win32");
	const secondPlan = clipboardPlan("x".repeat(5000), {}, "win32");
	const first = tempPathOf(firstPlan.fallback);
	const second = tempPathOf(secondPlan.fallback);
	assert.ok(first && second);
	assert.notEqual(first, second);
	assert.ok(existsSync(first) && existsSync(second));
	firstPlan.fallback.cleanup?.();
	secondPlan.fallback.cleanup?.();
	assert.ok(!existsSync(first) && !existsSync(second));
});

test("runClipboardPlan:延迟回退临时文件创建失败时返回失败,不把异常抛给调用方", async () => {
	const plan = clipboardPlan("x".repeat(5000), {}, "win32", {
		writeTemp: () => {
			throw new Error("EACCES: 目录不可写");
		},
	});
	plan.clip = "definitely-not-a-command-xyz";
	const result = await runClipboardPlan(plan);
	assert.equal(result.ok, false);
	assert.match(result.detail, /复制失败/);
	assert.match(result.detail, /可手动复制/);
});
