/**
 * DeepSeek Harness 会话正文:首条用户消息 + 消息条数。
 *
 * session.v4.jsonl.zstd 是「一个事件一帧」的 zstd 拼接(见 zstd-frames.ts),
 * 逐帧解再逐行 JSON 解析;只把 source.kind === "user" 的 user/message 当真正的用户发言。
 */

import { looksLikePayload } from "./io.ts";
import { decompressZstdFrames } from "./zstd-frames.ts";

const DSH_CONTENT_BYTES = 24 * 1024 * 1024;

export interface GuiContent {
	firstMessage: string;
	messageCount: number;
}

const DSH_SKIP_PREFIX = /^(<system-reminder>|Current runtime context\.)/i;

/** DSH 会话文件(buffer 可以是文件前缀)→ 首条用户消息 + 消息条数(只算 user + assistant) */
export function dshSessionContent(buf: Buffer, maxBytes = DSH_CONTENT_BYTES): GuiContent {
	const { text } = decompressZstdFrames(buf, maxBytes);
	let firstMessage = "";
	let fallback = "";
	let messageCount = 0;
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		let event: Record<string, unknown>;
		try {
			event = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue;
		}
		const type = typeof event.type === "string" ? event.type : "";
		const data = (event.data ?? {}) as Record<string, unknown>;
		if (type === "user/message") {
			const kind = (data.source as Record<string, unknown> | undefined)?.kind;
			const body = dshContentText(data.content);
			if (kind === "user") {
				messageCount += 1;
				if (!firstMessage && acceptable(body)) firstMessage = body;
			}
		} else if (type === "assistant/message") {
			messageCount += 1;
		} else if (type === "agent/inbox/spliced" && !fallback) {
			const inserted = Array.isArray(data.inserted) ? data.inserted : [];
			const body = dshContentText((inserted[0] as Record<string, unknown> | undefined)?.content);
			if (acceptable(body)) fallback = body;
		}
	}
	return { firstMessage: firstMessage || fallback, messageCount };
}

function acceptable(text: string): boolean {
	return Boolean(text) && !DSH_SKIP_PREFIX.test(text) && !looksLikePayload(text);
}

function dshContentText(content: unknown): string {
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const item of content) {
		if (!item || typeof item !== "object") continue;
		const obj = item as Record<string, unknown>;
		if (obj.type === "text" && typeof obj.text === "string") parts.push(obj.text);
	}
	return parts.join(" ").replace(/\s+/g, " ").trim();
}
