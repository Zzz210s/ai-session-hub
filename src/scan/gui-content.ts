/**
 * GUI 会话的正文内容:首条用户消息 + 消息条数。
 *
 * 两者格式完全不同:
 *   - Zed:threads.db 的 data 列是一个 zstd 压缩的 JSON(`{title, messages:[{User|Agent:{content:[{Text}]}}]}`),
 *     `zstdDecompressSync` 一把解完就行;
 *   - DeepSeek Harness:session.v4.jsonl.zstd 是「一个事件一帧」的拼接(见 zstd-frames.ts),
 *     要逐帧解再逐行 JSON 解析;只把 source.kind === "user" 的 user/message 当真正的用户发言。
 */

import { zstdDecompressSync } from "node:zlib";
import { looksLikePayload } from "./io.ts";
import { decompressZstdFrames } from "./zstd-frames.ts";

export interface GuiContent {
	firstMessage: string;
	messageCount: number;
}

const EMPTY: GuiContent = { firstMessage: "", messageCount: 0 };

const ZED_CONTENT_BYTES = 16 * 1024 * 1024;
const DSH_CONTENT_BYTES = 24 * 1024 * 1024;

/** Zed 线程 data blob → 首条用户消息 + 消息条数(坏数据一律返回空,不抛) */
export function zedThreadContent(blob: Uint8Array | null | undefined, maxBytes = ZED_CONTENT_BYTES): GuiContent {
	if (!blob || blob.byteLength === 0) return EMPTY;
	let parsed: unknown;
	try {
		parsed = JSON.parse(zstdDecompressSync(blob, { maxOutputLength: maxBytes }).toString("utf8"));
	} catch {
		return EMPTY;
	}
	const messages = (parsed as { messages?: unknown } | null)?.messages;
	if (!Array.isArray(messages)) return EMPTY;
	let firstMessage = "";
	let messageCount = 0;
	for (const entry of messages) {
		if (!entry || typeof entry !== "object") continue;
		const record = entry as Record<string, unknown>;
		const role = ["User", "Assistant", "Agent"].find((key) => key in record);
		if (!role) continue;
		messageCount += 1;
		if (!firstMessage && role === "User") firstMessage = zedMessageText(record[role]);
	}
	return { firstMessage, messageCount };
}

/** Zed 的正文在 content[].Text;首次出现的 Text 拼起来(message 里别处可能也有 Text,只走 content) */
function zedMessageText(message: unknown): string {
	const content = (message as { content?: unknown } | null)?.content;
	const parts: string[] = [];
	const walk = (value: unknown): void => {
		if (Array.isArray(value)) {
			for (const item of value) walk(item);
			return;
		}
		if (value && typeof value === "object") {
			const obj = value as Record<string, unknown>;
			if (typeof obj.Text === "string") parts.push(obj.Text);
			else if (obj.content !== undefined) walk(obj.content);
		}
	};
	walk(content);
	return parts.join(" ").replace(/\s+/g, " ").trim();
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
