import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/config/schema.ts";
import type { Config } from "../../src/config/schema.ts";
import { inspectZip } from "../../src/content/zip-limits.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { docxBytes, zipBytes } from "../helpers/zip.ts";

const limits = (): Config["limits"] => ({ ...DEFAULT_LIMITS });

describe("inspectZip", () => {
	it("accepts a normal docxBytes archive", () => {
		const archive = docxBytes("<w:p><w:r><w:t>ok</w:t></w:r></w:p>");
		expect(inspectZip(archive, limits())).toEqual({ ok: true });
	});

	it("accepts an exceljs-written workbook archive", async () => {
		const archive = await xlsxBytes([
			{ name: "S", rows: [["a"], [1]] },
		]);
		expect(inspectZip(archive, limits())).toEqual({ ok: true });
	});

	it("rejects non-zip bytes without a limit message", () => {
		const verdict = inspectZip(Buffer.from("not a zip"), limits());
		expect(verdict).toEqual({ ok: false, limit: false });
	});

	it("rejects a truncated archive", () => {
		const archive = docxBytes("<w:p/>");
		const verdict = inspectZip(archive.subarray(0, 40), limits());
		expect(verdict).toEqual({ ok: false, limit: false });
	});

	it("rejects when local header offset points past the end", () => {
		const archive = zipBytes(
			[
				{
					name: "x",
					data: Buffer.from("a"),
					localHeaderOffset: 9_999_999,
				},
			],
			{},
		);
		expect(inspectZip(archive, limits())).toEqual({ ok: false, limit: false });
	});

	it("accepts ratio exactly at maxCompressionRatio", () => {
		const payload = Buffer.alloc(100, 0x61);
		const compressed = deflateRawSync(payload);
		const small: Config["limits"] = {
			...limits(),
			maxCompressionRatio: 10,
		};
		const archive = zipBytes([
			{
				name: "r.txt",
				data: payload,
				method: "deflated",
				declaredCompressed: compressed.length,
				declaredUncompressed: compressed.length * 10,
			},
		]);
		expect(inspectZip(archive, small)).toEqual({ ok: true });
	});

	it("rejects one byte over maxCompressionRatio", () => {
		const payload = Buffer.alloc(101, 0x61);
		const compressed = deflateRawSync(payload);
		const small: Config["limits"] = {
			...limits(),
			maxCompressionRatio: 10,
		};
		const archive = zipBytes([
			{
				name: "r.txt",
				data: payload,
				method: "deflated",
				declaredCompressed: compressed.length,
				declaredUncompressed: compressed.length * 10,
			},
		]);
		expect(inspectZip(archive, small)).toEqual({
			ok: false,
			limit: true,
			message: "an entry exceeds maxCompressionRatio (10)",
		});
	});

	it("accepts total uncompressed exactly at maxUncompressedBytes", () => {
		const cap = 500;
		const small: Config["limits"] = {
			...limits(),
			maxUncompressedBytes: cap,
		};
		const archive = zipBytes([
			{ name: "a", data: Buffer.alloc(250, 1) },
			{ name: "b", data: Buffer.alloc(250, 2) },
		]);
		expect(inspectZip(archive, small)).toEqual({ ok: true });
	});

	it("rejects total uncompressed one byte over maxUncompressedBytes", () => {
		const cap = 500;
		const small: Config["limits"] = {
			...limits(),
			maxUncompressedBytes: cap,
		};
		const archive = zipBytes([
			{ name: "a", data: Buffer.alloc(251, 1) },
			{ name: "b", data: Buffer.alloc(250, 2) },
		]);
		expect(inspectZip(archive, small)).toEqual({
			ok: false,
			limit: true,
			message: `uncompressed size exceeds maxUncompressedBytes (${cap} bytes)`,
		});
	});

	it("rejects stored entry with zero compressed and non-zero declared uncompressed", () => {
		const archive = zipBytes([
			{
				name: "lie",
				data: Buffer.from("x"),
				method: "stored",
				declaredCompressed: 0,
				declaredUncompressed: 10,
			},
		]);
		expect(inspectZip(archive, limits())).toEqual({
			ok: false,
			limit: true,
			message: "an entry inflates beyond its declared size",
		});
	});

	it("rejects inflate beyond declared uncompressed size", () => {
		const huge = Buffer.alloc(10_000, 0x62);
		const compressed = deflateRawSync(huge);
		const archive = zipBytes([
			{
				name: "bomb",
				data: huge,
				method: "deflated",
				declaredCompressed: compressed.length,
				declaredUncompressed: 100,
			},
		]);
		expect(inspectZip(archive, limits())).toEqual({
			ok: false,
			limit: true,
			message: "an entry inflates beyond its declared size",
		});
	});

	it("rejects inflate shorter than declared uncompressed size", () => {
		const short = Buffer.alloc(50, 0x63);
		const compressed = deflateRawSync(short);
		const archive = zipBytes([
			{
				name: "short",
				data: short,
				method: "deflated",
				declaredCompressed: compressed.length,
				declaredUncompressed: 100,
			},
		]);
		expect(inspectZip(archive, limits())).toEqual({
			ok: false,
			limit: true,
			message: "an entry inflates beyond its declared size",
		});
	});

	it("rejects zip64 entry counts in EOCD", () => {
		const archive = zipBytes(
			[{ name: "a", data: Buffer.from("x") }],
			{ eocdEntries: 0xffff },
		);
		expect(inspectZip(archive, limits())).toEqual({
			ok: false,
			limit: true,
			message: "file uses zip64, which is not supported",
		});
	});

	it("rejects unsupported compression method without a limit message", () => {
		const archive = zipBytes([
			{
				name: "m",
				data: Buffer.from("x"),
				method: 12,
			},
		]);
		expect(inspectZip(archive, limits())).toEqual({ ok: false, limit: false });
	});
});