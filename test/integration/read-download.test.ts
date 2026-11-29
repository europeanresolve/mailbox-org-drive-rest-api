import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { responseEtag } from "../../src/content/etag.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";
import { docxBytes } from "../helpers/zip.ts";

describe("attachment downloads", () => {
	let app: ReadApp;
	let capped: ReadApp;
	const privateKey = newKey();

	const reportBytes = Buffer.from("%PDF-1.4 minimal");
	const budgetBytes = () =>
		xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount"],
					["Rent", 1],
				],
			},
		]);

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				private: { mode: "read", policy: "apiKey" },
				forms: { mode: "read-write" },
			},
			keys: [{ name: "reader", key: privateKey, grants: ["private:read"] }],
		});
		await app.put("content", "files/report.pdf", reportBytes);
		await app.put("content", "reports/budget.xlsx", await budgetBytes());
		await app.put(
			"content",
			"guides/welcome.docx",
			docxBytes("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>"),
		);
		await app.put("content", "files/.env", Buffer.from("SECRET=1"));
		await app.put("content", "files/empty.bin", Buffer.alloc(0));
		await app.put("private", "secret/report.pdf", reportBytes);

		capped = await readApp({
			limits: { maxDownloadBytes: 10 },
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				forms: { mode: "read-write" },
			},
		});
		await capped.put("content", "files/ten.bin", Buffer.alloc(10));
		await capped.put("content", "files/big.bin", Buffer.alloc(11));
	});

	afterAll(async () => {
		await app.close();
		await capped.close();
	});

	it("downloads arbitrary files with nosniff attachment headers", async () => {
		const res = await app.fetch("/v1/content/files/report.pdf");
		expect(res.status).toBe(200);
		expect(Buffer.from(await res.arrayBuffer())).toEqual(reportBytes);
		expect(res.headers.get("content-type")).toBe("application/octet-stream");
		expect(res.headers.get("content-disposition")).toBe(
			'attachment; filename="report.pdf"; filename*=UTF-8\'\'report.pdf',
		);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");

		const etag = res.headers.get("etag");
		const hit = await app.fetch("/v1/content/files/report.pdf", {
			headers: { "If-None-Match": etag ?? "" },
		});
		expect(hit.status).toBe(304);
		expect(await hit.text()).toBe("");
	});

	it("serves raw office bytes with a download ETag distinct from JSON", async () => {
		const json = await app.fetch("/v1/content/reports/budget.xlsx");
		const jsonEtag = json.headers.get("etag");
		const raw = await app.fetch("/v1/content/reports/budget.xlsx?download");
		expect(raw.status).toBe(200);
		expect(raw.headers.get("content-type")).toBe("application/octet-stream");
		const dlEtag = raw.headers.get("etag");
		expect(dlEtag).not.toBe(jsonEtag);
		const stored = await app.db
			.collection<{ _id: string }>("content_cache")
			.findOne({ _id: "workbook:content:reports/budget.xlsx" });
		expect(stored).toBeTruthy();
		expect(
			await app.db
				.collection<{ _id: string }>("content_cache")
				.countDocuments({ _id: /download/ }),
		).toBe(0);

		const docx = await app.fetch("/v1/content/guides/welcome.docx?download");
		expect(docx.status).toBe(200);
		expect(docx.headers.get("content-type")).toBe("application/octet-stream");
		expect(docx.headers.get("etag")).not.toBe(
			(
				await app.fetch("/v1/content/guides/welcome.docx")
			).headers.get("etag"),
		);
	});

	it("downloads dotfiles and zero-byte files", async () => {
		const dot = await app.fetch("/v1/content/files/.env");
		expect(dot.status).toBe(200);
		expect(Buffer.from(await dot.arrayBuffer()).toString()).toBe("SECRET=1");
		const empty = await app.fetch("/v1/content/files/empty.bin");
		expect(empty.status).toBe(200);
		expect(empty.headers.get("content-length")).toBe("0");
	});

	it("enforces maxDownloadBytes without reading oversized files", async () => {
		const ok = await capped.fetch("/v1/content/files/ten.bin");
		expect(ok.status).toBe(200);
		const big = await capped.fetch("/v1/content/files/big.bin");
		expect(big.status).toBe(500);
		expect(big.headers.get("cache-control")).toBe("no-store");
		expect(await big.json()).toEqual({
			name: "big.bin",
			error: "file exceeds maxDownloadBytes (10 bytes)",
		});
	});

	it("protects private mounts and follows apiKey cache headers", async () => {
		expect((await app.fetch("/v1/private/secret/report.pdf")).status).toBe(401);
		const res = await app.fetch("/v1/private/secret/report.pdf", {
			headers: { Authorization: `Bearer ${privateKey}` },
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("private, no-cache");
	});

	it("serves a replaced file immediately without download cache", async () => {
		const v1 = await app.fetch("/v1/content/files/report.pdf");
		const etag1 = v1.headers.get("etag");
		const updated = Buffer.from("%PDF-1.4 v2");
		await app.put("content", "files/report.pdf", updated);
		const v2 = await app.fetch("/v1/content/files/report.pdf");
		expect(Buffer.from(await v2.arrayBuffer())).toEqual(updated);
		expect(v2.headers.get("etag")).not.toBe(etag1);
		expect(
			responseEtag(
				(await app.db
					.collection<{ validator: string }>("content_cache")
					.findOne({ _id: "workbook:content:reports/budget.xlsx" }))!
					.validator,
				"workbook",
			),
		).toBeTruthy();
	});
});