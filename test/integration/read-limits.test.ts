import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/config/schema.ts";
import {
	type CacheHarness,
	cacheHarness,
} from "../helpers/content-cache-harness.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { type ReadApp, readApp } from "../helpers/read-app.ts";
import { docxBytes, zipBytes } from "../helpers/zip.ts";

describe("read limits integration", () => {
	let sizeApp: ReadApp;
	let okXlsx: Buffer;
	let okLimit: number;

	beforeAll(async () => {
		okXlsx = await xlsxBytes([
			{
				name: "Data",
				rows: [
					["name", "value"],
					["ok", 1],
				],
			},
		]);
		okLimit = okXlsx.length;
		sizeApp = await readApp({
			mounts: { content: { mode: "read", policy: "anonymous" } },
			limits: {
				...DEFAULT_LIMITS,
				maxFileBytes: okLimit,
			},
		});
		const big = await xlsxBytes([
			{
				name: "Data",
				rows: [
					["name", "value"],
					["big", "x".repeat(5000)],
				],
			},
		]);
		await sizeApp.put("content", "ok.xlsx", okXlsx);
		await sizeApp.put("content", "big.xlsx", big);
		const bigDoc = docxBytes(
			"<w:p><w:r><w:t>long</w:t></w:r></w:p>".repeat(800),
		);
		await sizeApp.put("content", "big.docx", bigDoc);
		await sizeApp.put(
			"content",
			"reports/corrupt.xlsx",
			Buffer.from("not xlsx"),
		);
	});

	afterAll(async () => {
		await sizeApp.close();
	});

	it("serves ok.xlsx at exactly maxFileBytes", async () => {
		const res = await sizeApp.fetch("/v1/content/ok.xlsx");
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toMatch(/max-age/);
	});

	it("rejects an xlsx one byte over maxFileBytes", async () => {
		const res = await sizeApp.fetch("/v1/content/big.xlsx");
		expect(res.status).toBe(500);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const body = await res.json();
		expect(body).toEqual({
			items: [
				{
					name: "big.xlsx",
					error: `file exceeds maxFileBytes (${okLimit} bytes)`,
				},
			],
			nextCursor: null,
		});
		const again = await sizeApp.fetch("/v1/content/big.xlsx");
		expect(again.status).toBe(500);
		expect(await again.json()).toEqual(body);
	});

	it("rejects an over-limit docx", async () => {
		const res = await sizeApp.fetch("/v1/content/big.docx");
		expect(res.status).toBe(500);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const body = await res.json();
		expect(body).toEqual({
			name: "big.docx",
			error: `file exceeds maxFileBytes (${okLimit} bytes)`,
		});
	});

	it("keeps corrupt xlsx on the parser error message", async () => {
		const res = await sizeApp.fetch("/v1/content/reports/corrupt.xlsx");
		expect(res.status).toBe(500);
		const body = await res.json();
		expect(body).toEqual({
			items: [{ name: "corrupt.xlsx", error: "file is not a readable .xlsx" }],
			nextCursor: null,
		});
	});

	it("lists an over-limit workbook with its error", async () => {
		const res = await sizeApp.fetch("/v1/content/");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			items: { name: string; error?: string }[];
		};
		const big = body.items.find((item) => item.name === "big.xlsx");
		expect(big?.error).toBe(`file exceeds maxFileBytes (${okLimit} bytes)`);
	});
});

describe("compression ratio limits", () => {
	let ratioApp: ReadApp;

	beforeAll(async () => {
		ratioApp = await readApp({
			mounts: { content: { mode: "read", policy: "anonymous" } },
			limits: {
				...DEFAULT_LIMITS,
				maxCompressionRatio: 5,
			},
		});
		const xlsx = await xlsxBytes([
			{
				name: "S",
				rows: [["text"], ["a".repeat(120_000)]],
			},
		]);
		const doc = zipBytes([
			{
				name: "word/document.xml",
				data: Buffer.alloc(100_000, 0x62),
				method: "deflated",
			},
			{
				name: "[Content_Types].xml",
				data: Buffer.from("<Types/>", "utf8"),
			},
		]);
		await ratioApp.put("content", "ratio.xlsx", xlsx);
		await ratioApp.put("content", "ratio.docx", doc);
	});

	afterAll(async () => {
		await ratioApp.close();
	});

	it("rejects a high-ratio xlsx", async () => {
		const res = await ratioApp.fetch("/v1/content/ratio.xlsx");
		expect(res.status).toBe(500);
		const body = await res.json();
		expect(body).toEqual({
			items: [
				{
					name: "ratio.xlsx",
					error: "an entry exceeds maxCompressionRatio (5)",
				},
			],
			nextCursor: null,
		});
	});

	it("rejects a high-ratio docx", async () => {
		const res = await ratioApp.fetch("/v1/content/ratio.docx");
		expect(res.status).toBe(500);
		const body = await res.json();
		expect(body).toEqual({
			name: "ratio.docx",
			error: "an entry exceeds maxCompressionRatio (5)",
		});
	});
});

describe("cached limit failures", () => {
	let h: CacheHarness;
	let fileLimit: number;

	beforeAll(async () => {
		const small = await xlsxBytes([
			{
				name: "S",
				rows: [["v"], [1]],
			},
		]);
		fileLimit = small.length;
		h = await cacheHarness(300, { maxFileBytes: fileLimit });
		const big = await xlsxBytes([
			{
				name: "S",
				rows: [["v"], ["x".repeat(4000)]],
			},
		]);
		await h.seedWorkbook("over.xlsx", [["v"], [1]]);
		await h.replaceWorkbook("over.xlsx", big);
		await h.service.get("content", "over.xlsx", "workbook");
	});

	afterAll(async () => {
		await h.close();
	});

	it("does not reread Drive within the TTL", async () => {
		h.adapter.readCalls = 0;
		h.bumpNow(1_000);
		const second = await h.service.get("content", "over.xlsx", "workbook");
		expect(second.failed).toBe(true);
		expect(h.adapter.readCalls).toBe(0);
		expect(second.payload).toEqual({
			items: [
				{
					name: "over.xlsx",
					error: `file exceeds maxFileBytes (${fileLimit} bytes)`,
				},
			],
			nextCursor: null,
		});
	});
});
