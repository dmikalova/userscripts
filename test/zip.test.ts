import { crc32, inflateRawSync } from "node:zlib";
import { describe, expect, test } from "vite-plus/test";
import { zip } from "../scripts/zip.ts";

type Read = { name: string; method: number; crc: number; data: Buffer };

/** unzip reads an archive back through its central directory. */
function unzip(buf: Buffer): Read[] {
  const eocd = buf.length - 22;
  expect(buf.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  expect(p + buf.readUInt32LE(eocd + 12)).toBe(eocd);
  const out: Read[] = [];
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    expect(buf.toString("utf8", local + 30, local + 30 + nameLen)).toBe(name);
    const start = local + 30 + nameLen + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    expect(data.length).toBe(size);
    out.push({ name, method, crc, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("zip", () => {
  test("round-trips names, sizes, CRCs and contents", () => {
    const files = [
      { name: "manifest.json", data: Buffer.from('{"version":"0.1.0"}\n') },
      { name: "dist/bg.js", data: Buffer.from("x".repeat(5000)) },
      { name: "dist/empty.css", data: Buffer.alloc(0) },
    ];
    const got = unzip(zip(files));
    expect(got.map((f) => f.name)).toEqual(files.map((f) => f.name));
    for (const [i, f] of got.entries()) {
      expect(f.data.equals(files[i]!.data)).toBe(true);
      expect(f.crc).toBe(crc32(files[i]!.data));
    }
    expect(got[1]!.method).toBe(8);
  });

  test("is the same for the same input", () => {
    const files = [{ name: "a.txt", data: Buffer.from("a") }];
    expect(zip(files).equals(zip(files))).toBe(true);
  });
});
