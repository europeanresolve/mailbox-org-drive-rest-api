import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/config/schema.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";
import { docxBytes } from "../helpers/zip.ts";

const CANARY = "CANARY-5d1b";
const CANARY_PATTERN = /canary-5d1b/i;
const DIR = `${CANARY}-dir`;
const SHEET = `${CANARY} sheet`;
const HEADER = `${CANARY} header`;
const CELL = `${CANARY}@example.invalid`;

const PNG_BYTES = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48,
	0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 0x08, 0x06, 0, 0, 0, 0x1f, 0x15, 0xc4,
	0x89, 0, 0, 0, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff,
	0xff, 0x3f, 0, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59, 0xe6, 0, 0, 0, 0,
	0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function sweepLogs(lines: string[]): void {
	for (const line of lines) {
		expect(line).not.toMatch(CANARY_PATTERN);
	}
}

function canaryDocx(): Buffer {
	const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
	const body = `
    <w:p><w:r><w:t>Body text ${CANARY} in document</w:t></w:r></w:p>
    <w:p><w:r>
      <w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <wp:docPr descr="${CANARY} logo alt"/>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic>
        </a:graphicData></a:graphic>
      </wp:inline></w:drawing>
    </w:r></w:p>`;
	return docxBytes(body, {
		rels,
		media: [{ name: "image1.png", data: PNG_BYTES }],
	});
}

describe("read content log canary (04-10)", () => {
	let app: ReadApp;
	const opsKey = newKey();
	const privateKey = newKey();
	let okLimit = 0;
	let bigXlsx: Buffer;

	const encSheet = encodeURIComponent(SHEET);
	const base = `/v1/content/${DIR}`;

	beforeAll(async () => {
		const okXlsx = await xlsxBytes([
			{
				name: SHEET,
				rows: [
					[HEADER, "value"],
					[CELL, 1],
				],
			},
		]);
		okLimit = okXlsx.length;
		bigXlsx = await xlsxBytes([
			{
				name: SHEET,
				rows: [
					[HEADER, "value"],
					["big", "x".repeat(8000)],
				],
			},
		]);

		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				private: { mode: "read", policy: "apiKey" },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
			limits: { ...DEFAULT_LIMITS, maxFileBytes: okLimit },
			keys: [
				{ name: "ops", key: opsKey, grants: ["cache:refresh"] },
				{ name: "reader", key: privateKey, grants: ["private:read"] },
			],
		});

		await app.put("content", `${DIR}/${CANARY}.xlsx`, okXlsx);
		await app.put("content", `${DIR}/${CANARY}.docx`, canaryDocx());
		await app.put(
			"content",
			`${DIR}/${CANARY}.txt`,
			Buffer.from(`plain ${CANARY} text`, "utf8"),
		);
		await app.put(
			"content",
			`${DIR}/${CANARY}-bad.xlsx`,
			Buffer.from("not xlsx", "utf8"),
		);
		await app.put("content", `${DIR}/${CANARY}-big.xlsx`, bigXlsx);

		await app.put("private", `${DIR}/${CANARY}.xlsx`, okXlsx);
	});

	afterAll(async () => {
		await app.close();
	});

	it("hits every content route without leaking staff-authored text into logs", async () => {
		const listing = await app.fetch(`${base}/`);
		expect(listing.status).toBe(200);
		const listEtag = listing.headers.get("etag");
		expect(
			await app.fetch(`${base}/`, {
				headers: { "If-None-Match": listEtag ?? "" },
			}),
		).toMatchObject({ status: 304 });

		const workbook = await app.fetch(`${base}/${CANARY}.xlsx`);
		expect(workbook.status).toBe(200);
		const wbEtag = workbook.headers.get("etag");
		expect(
			await app.fetch(`${base}/${CANARY}.xlsx`, {
				headers: { "If-None-Match": wbEtag ?? "" },
			}),
		).toMatchObject({ status: 304 });

		const sheet = await app.fetch(`${base}/${CANARY}.xlsx/${encSheet}`);
		expect(sheet.status).toBe(200);
		const sheetEtag = sheet.headers.get("etag");
		expect(
			await app.fetch(`${base}/${CANARY}.xlsx/${encSheet}`, {
				headers: { "If-None-Match": sheetEtag ?? "" },
			}),
		).toMatchObject({ status: 304 });

		expect(
			(await app.fetch(`${base}/${CANARY}.xlsx/Unknown-sheet`)).status,
		).toBe(404);

		const doc = await app.fetch(`${base}/${CANARY}.docx`);
		expect(doc.status).toBe(200);
		const docEtag = doc.headers.get("etag");
		expect(
			await app.fetch(`${base}/${CANARY}.docx`, {
				headers: { "If-None-Match": docEtag ?? "" },
			}),
		).toMatchObject({ status: 304 });

		const image = await app.fetch(
			`${base}/${CANARY}.docx/images/1.png`,
		);
		expect(image.status).toBe(200);
		expect(image.headers.get("content-type")).toMatch(/^image\//);
		const imageEtag = image.headers.get("etag");
		expect(
			await app.fetch(`${base}/${CANARY}.docx/images/1.png`, {
				headers: { "If-None-Match": imageEtag ?? "" },
			}),
		).toMatchObject({ status: 304 });

		const download = await app.fetch(
			`${base}/${CANARY}.txt?download`,
		);
		expect(download.status).toBe(200);
		expect(download.headers.get("content-type")).toBe(
			"application/octet-stream",
		);

		expect((await app.fetch(`${base}/missing.xlsx`)).status).toBe(404);

		const corrupt = await app.fetch(`${base}/${CANARY}-bad.xlsx`);
		expect(corrupt.status).toBe(500);
		expect((await app.fetch(`${base}/${CANARY}-big.xlsx`)).status).toBe(500);

		expect((await app.fetch(`/v1/private/${DIR}/${CANARY}.xlsx`)).status).toBe(
			401,
		);
		const priv = await app.fetch(`/v1/private/${DIR}/${CANARY}.xlsx`, {
			headers: { Authorization: `Bearer ${privateKey}` },
		});
		expect(priv.status).toBe(200);

		const refresh = await app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${opsKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				mount: "content",
				path: `${DIR}/${CANARY}.xlsx`,
			}),
		});
		expect(refresh.status).toBe(200);

		const lines = app.logs.lines();
		sweepLogs(lines);
	});
});

describe("anonymous images startup warning", () => {
	let warned: ReadApp;

	afterAll(async () => {
		await warned?.close();
	});

	it("logs one mount.ANONYMOUS_IMAGES warning without paths", async () => {
		warned = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				assets: { mode: "read-write", policy: "anonymous" },
			},
			images: { mount: "assets" },
		});
		const matches = warned.logs.lines().filter((line) => {
			try {
				const row = JSON.parse(line) as Record<string, unknown>;
				return (
					row.msg === "configuration warning" &&
					row.code === "mount.ANONYMOUS_IMAGES" &&
					row.at === "/mounts/assets/policy"
				);
			} catch {
				return false;
			}
		});
		expect(matches).toHaveLength(1);
		for (const line of matches) {
			const row = JSON.parse(line) as Record<string, unknown>;
			expect(row).not.toHaveProperty("path");
			expect(row).not.toHaveProperty("folder");
			expect(row).not.toHaveProperty("name");
		}
	});
});