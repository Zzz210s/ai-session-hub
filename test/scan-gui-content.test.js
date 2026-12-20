import assert from "node:assert/strict";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { dshSessionContent, zedThreadContent } from "../src/scan/gui-content.ts";

const zedBlob = (thread) => zstdCompressSync(Buffer.from(JSON.stringify(thread), "utf8"));

test("zedThreadContent:取首条 User 消息与消息条数", () => {
	const blob = zedBlob({
		title: "Zed面板汉化方法",
		messages: [
			{ User: { id: "u1", content: [{ Text: "如何汉化zed面板" }] } },
			{ Agent: { id: "a1", content: [{ Text: "打开设置…" }] } },
			{ User: { id: "u2", content: [{ Text: "还有别的办法吗" }] } },
		],
	});
	assert.deepEqual(zedThreadContent(blob), { firstMessage: "如何汉化zed面板", messageCount: 3 });
});

test("zedThreadContent:坏 blob / 空 blob / 非 JSON 一律返回空,不抛", () => {
	assert.deepEqual(zedThreadContent(Buffer.alloc(10)), { firstMessage: "", messageCount: 0 });
	assert.deepEqual(zedThreadContent(null), { firstMessage: "", messageCount: 0 });
	const notThread = zstdCompressSync(Buffer.from('{"title":"x"}'));
	assert.deepEqual(zedThreadContent(notThread), { firstMessage: "", messageCount: 0 });
});

test("zedThreadContent:首条用户消息里多个 Text 片段拼起来,空白压成单空格", () => {
	const blob = zedBlob({ messages: [{ User: { content: [{ Text: "第一段\n" }, { Text: "  第二段" }] } }] });
	assert.equal(zedThreadContent(blob).firstMessage, "第一段 第二段");
});

const dshBuf = (events, tail = Buffer.alloc(0)) => Buffer.concat([...events.map((e) => zstdCompressSync(Buffer.from(`${JSON.stringify(e)}\n`, "utf8"))), tail]);

const userEvent = (text, kind = "user") => ({ type: "user/message", data: { source: { kind }, content: [{ type: "text", text }] } });

test("dshSessionContent:跳过 skill-catalog / runtime-context,只取真正用户消息", () => {
	const buf = dshBuf([
		{ type: "session", seq: 1 },
		userEvent("Current runtime context. This snapshot supersedes…", "runtime-context"),
		userEvent("<system-reminder>\nA skill is a reusable set…", "skill-catalog"),
		{ type: "user/message", data: { source: { kind: "user" }, content: [{ type: "image", attachment: { name: "a.jpg" } }, { type: "text", text: "根据链接配置 deepseek harness" }] } },
		{ type: "assistant/message", data: { content: [{ type: "text", text: "好的" }] } },
	]);
	assert.deepEqual(dshSessionContent(buf), { firstMessage: "根据链接配置 deepseek harness", messageCount: 2 });
});

test("dshSessionContent:截断尾帧不影响前面的事件", () => {
	const good = dshBuf([userEvent("第一条"), { type: "assistant/message" }]);
	const tail = zstdCompressSync(Buffer.from('{"type":"user/message","data":{"content":[{"type":"text","text":"第二条"}]}}\n'));
	const cut = Buffer.concat([good, tail.subarray(0, 9)]);
	assert.deepEqual(dshSessionContent(cut), { firstMessage: "第一条", messageCount: 2 });
});

test("dshSessionContent:没有 source.kind=user 时退回 agent/inbox/spliced 的正文", () => {
	const buf = dshBuf([
		{ type: "user/message", data: { source: { kind: "subagent-settled" }, content: [{ type: "text", text: "Background subagent stopped." }] } },
		{ type: "agent/inbox/spliced", data: { inserted: [{ content: [{ type: "text", text: "搬运过来的第一条" }] }] } },
	]);
	assert.equal(dshSessionContent(buf).firstMessage, "搬运过来的第一条");
});

test("dshSessionContent:不是 zstd(零字节/垃圾)返回空,不抛", () => {
	assert.deepEqual(dshSessionContent(Buffer.from("garbage")), { firstMessage: "", messageCount: 0 });
});
