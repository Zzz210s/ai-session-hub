import assert from "node:assert/strict";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { dshSessionContent } from "../src/scan/gui-content.ts";

const zedBlob = (thread) => zstdCompressSync(Buffer.from(JSON.stringify(thread), "utf8"));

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
