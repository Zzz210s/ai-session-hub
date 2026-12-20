import assert from "node:assert/strict";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { decompressZstdFrames, measureZstdFrame, splitZstdFrames } from "../src/scan/zstd-frames.ts";

const frame = (text) => zstdCompressSync(Buffer.from(text, "utf8"));

test("splitZstdFrames:两帧拼接切成两帧,逐帧解回原文", () => {
	const a = frame('{"type":"user/message"}\n');
	const b = frame('{"type":"assistant/message"}\n');
	const buf = Buffer.concat([a, b]);
	const { frames, droppedBytes } = splitZstdFrames(buf);
	assert.equal(frames.length, 2);
	assert.equal(droppedBytes, 0);
	assert.deepEqual(frames[0], a);
	assert.deepEqual(frames[1], b);
	assert.equal(decompressZstdFrames(buf).text, '{"type":"user/message"}\n{"type":"assistant/message"}\n');
});

test("splitZstdFrames:截断的尾帧丢掉,前面的完整帧照解(前缀读取时会遇到)", () => {
	const a = frame("hello world hello world hello world");
	const b = frame("second frame content second frame content");
	const cut = Buffer.concat([a, b.subarray(0, 8)]);
	const { frames, droppedBytes } = splitZstdFrames(cut);
	assert.equal(frames.length, 1);
	assert.equal(droppedBytes, cut.length - a.length);
	const decoded = decompressZstdFrames(cut);
	assert.equal(decoded.text, "hello world hello world hello world");
	assert.equal(decoded.failedFrames, 0);
});

test("decompressZstdFrames:压缩内容里本身含 zstd 魔数字节也不会被误切", () => {
	// 不可压缩的魔数字节序列反复出现:压缩后多以 raw 块出现,块内容里就带 28 B5 2F FD
	const payload = Buffer.concat(Array.from({ length: 64 }, (_, i) => Buffer.from([0x28, 0xb5, 0x2f, 0xfd, i, 0x00, 0x11, 0x22])));
	const buf = zstdCompressSync(payload);
	assert.equal(splitZstdFrames(buf).frames.length, 1);
	const decoded = decompressZstdFrames(buf);
	assert.equal(decoded.bytes, payload.length);
});

test("splitZstdFrames:魔数不对(不是 zstd)返回 0 帧", () => {
	const raw = Buffer.from("not a zstd frame at all");
	const { frames, droppedBytes } = splitZstdFrames(raw);
	assert.deepEqual(frames, []);
	assert.equal(droppedBytes, raw.length);
});

test("measureZstdFrame:单帧长度等于整段,非 zstd 返回 undefined", () => {
	const one = frame("abc".repeat(100));
	assert.deepEqual(measureZstdFrame(one, 0), { size: one.length, complete: true });
	assert.equal(measureZstdFrame(Buffer.from([1, 2, 3, 4, 5]), 0), undefined);
});

test("decompressZstdFrames:maxBytes 截断,不超上限", () => {
	const buf = Buffer.concat(Array.from({ length: 20 }, () => frame("0123456789")));
	const decoded = decompressZstdFrames(buf, 35);
	assert.ok(decoded.bytes <= 35, `bytes=${decoded.bytes}`);
	assert.equal(decoded.text.length, decoded.bytes);
});
