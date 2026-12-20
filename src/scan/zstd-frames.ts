/**
 * 多帧 zstd 切分 + 解压。
 *
 * 为什么需要:DeepSeek Harness 的会话文件是「一个事件一帧」拼起来的 zstd;Node 的
 * `zstdDecompressSync` 只解第一帧就停,流式解压读到第二帧还报 Unknown frame descriptor。
 * 所以先按 zstd 帧头(见 RFC 8878 §3.1.1)把每帧的长度算出来,再逐帧解。
 */
import { zstdDecompressSync } from "node:zlib";

const MAGIC = 0xfd2fb528; // 小端读 4 字节 = 28 B5 2F FD

/** 算一帧占多少字节;magic 不对或帧头毁坏返回 undefined,帧不完整返回 { complete: false } */
export function measureZstdFrame(buf: Buffer, offset: number): { size: number; complete: boolean } | undefined {
	if (offset + 4 > buf.length) return undefined;
	if (buf.readUInt32LE(offset) !== MAGIC) return undefined;
	let pos = offset + 4;
	if (pos + 1 > buf.length) return undefined;
	const descriptor = buf[pos++];
	const fcsFlag = (descriptor >> 6) & 3;
	const singleSegment = (descriptor >> 5) & 1;
	const checksum = (descriptor >> 2) & 1;
	const dictFlag = descriptor & 3;
	if (!singleSegment) pos += 1; // Window_Descriptor
	pos += [0, 1, 2, 4][dictFlag]; // Dictionary_ID
	pos += fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag]; // Frame_Content_Size
	if (pos > buf.length) return { size: 0, complete: false };
	for (;;) {
		if (pos + 3 > buf.length) return { size: 0, complete: false };
		const header = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
		pos += 3;
		const last = (header & 1) === 1;
		const type = (header >> 1) & 3;
		const blockSize = header >> 3;
		if (type === 3) return undefined; // Reserved:帧坏了
		pos += type === 1 ? 1 : blockSize; // RLE 块只占 1 字节
		if (pos > buf.length) return { size: 0, complete: false };
		if (last) break;
	}
	if (checksum) pos += 4;
	if (pos > buf.length) return { size: 0, complete: false };
	return { size: pos - offset, complete: true };
}

export interface ZstdFrames {
	frames: Buffer[];
	/** 末尾被截断/损坏(前缀读取时会遇到)—— 已丢掉的字节数 */
	droppedBytes: number;
}

/** 把拼接的多帧 zstd 切成单帧;遇到截断尾帧或垃圾尾巴就停在那里 */
export function splitZstdFrames(buf: Buffer): ZstdFrames {
	const frames: Buffer[] = [];
	let offset = 0;
	while (offset < buf.length) {
		const measured = measureZstdFrame(buf, offset);
		if (!measured || !measured.complete) break;
		frames.push(buf.subarray(offset, offset + measured.size));
		offset += measured.size;
	}
	return { frames, droppedBytes: buf.length - offset };
}

export interface ZstdDecoded {
	text: string;
	/** 解出来的原始字节数(用来判断是否读够了) */
	bytes: number;
	/** 丢掉了几帧(解压失败的单帧不拖累其余帧) */
	failedFrames: number;
}

/** 逐帧解压并拼成一段字符串(只保留完整帧;单帧解压失败计入 failedFrames 继续) */
export function decompressZstdFrames(buf: Buffer, maxBytes = 32 * 1024 * 1024): ZstdDecoded {
	const { frames } = splitZstdFrames(buf);
	const parts: Buffer[] = [];
	let bytes = 0;
	let failedFrames = 0;
	for (const frame of frames) {
		if (bytes >= maxBytes) break;
		try {
			const piece = zstdDecompressSync(frame);
			if (bytes + piece.length > maxBytes) break; // 不切半帧:下一帧整体不要
			parts.push(piece);
			bytes += piece.length;
		} catch {
			failedFrames += 1;
		}
	}
	return { text: Buffer.concat(parts).toString("utf8"), bytes, failedFrames };
}
