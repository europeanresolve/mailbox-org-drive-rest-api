import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/config/schema.ts";
import {
	MAX_CACHE_PAYLOAD_BYTES,
	parseContent,
} from "../../src/content/parse.ts";
import { StorageError } from "../../src/storage/errors.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { docxBytes } from "../helpers/zip.ts";

describe("parseContent limits", () => {
	it("maps StorageError too-large to the maxFileBytes envelope", async () => {
		const read = async () => {
			throw new StorageError("too-large", "read");
		};
		const limits = { ...DEFAULT_LIMITS, maxFileBytes: 42 };
		const out = await parseContent("workbook", "big.xlsx", read, limits);
		expect(out.failed).toBe(true);
		expect(out.payload).toEqual({
			items: [
				{
					name: "big.xlsx",
					error: "file exceeds maxFileBytes (42 bytes)",
				},
			],
			nextCursor: null,
		});
	});

	it("returns cache document limit with a small maxPayloadBytes cap", async () => {
		const bytes = await xlsxBytes([
			{
				name: "S",
				rows: [["text"], ["x".repeat(200)]],
			},
		]);
		const read = async () => bytes;
		const out = await parseContent(
			"workbook",
			"big.xlsx",
			read,
			DEFAULT_LIMITS,
			100,
		);
		expect(out.failed).toBe(true);
		expect(out.payload).toEqual({
			items: [
				{
					name: "big.xlsx",
					error: "parsed content exceeds the cache document limit",
				},
			],
			nextCursor: null,
		});
	});

	it("parses under the default cache payload cap", async () => {
		const bytes = await xlsxBytes([
			{
				name: "S",
				rows: [["v"], [1]],
			},
		]);
		const read = async () => bytes;
		const out = await parseContent(
			"workbook",
			"tiny.xlsx",
			read,
			DEFAULT_LIMITS,
		);
		expect(out.failed).toBe(false);
		expect(MAX_CACHE_PAYLOAD_BYTES).toBe(16 * 1024 * 1024 - 65_536);
	});

	it("returns document cache limit envelope", async () => {
		const bytes = docxBytes(
			`<w:p><w:r><w:t>${"y".repeat(300)}</w:t></w:r></w:p>`,
		);
		const read = async () => bytes;
		const out = await parseContent(
			"document",
			"big.docx",
			read,
			DEFAULT_LIMITS,
			120,
		);
		expect(out.failed).toBe(true);
		expect(out.payload).toEqual({
			name: "big.docx",
			error: "parsed content exceeds the cache document limit",
		});
	});
});
