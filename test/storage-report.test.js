import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathUsage } from "../src/storage-report.ts";

test("pathUsage:递归统计目录文件字节数和直接子项数", async () => {
	const root = await mkdtemp(join(tmpdir(), "ais-usage-"));
	const dir = join(root, "data");
	await mkdir(dir);
	await writeFile(join(dir, "a.txt"), "12345");
	await mkdir(join(dir, "nested"));
	await writeFile(join(dir, "nested", "b.txt"), "678");
	assert.deepEqual(await pathUsage(dir), { bytes: 8, entries: 2 });
	assert.deepEqual(await pathUsage(join(dir, "a.txt")), { bytes: 5, entries: 1 });
	assert.deepEqual(await pathUsage(join(dir, "missing")), { bytes: 0, entries: 0 });
});
