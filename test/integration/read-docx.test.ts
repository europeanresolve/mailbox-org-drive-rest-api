import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { responseEtag } from "../../src/content/etag.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";
import { docxBytes } from "../helpers/zip.ts";

const LOG_DENY = /welcome|guides/i;

function welcomeDocx(): Buffer {
	const body = `
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Welcome</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>Staff guide body.</w:t></w:r></w:p>`;
	return docxBytes(body);
}

describe("read-only docx content", () => {
	let app: ReadApp;
	const opsKey = newKey();

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: {
					mode: "read",
					policy: "anonymous",
					cors: { origins: ["https://site.example"] },
				},
				forms: { mode: "read-write" },
			},
			keys: [{ name: "ops", key: opsKey, grants: ["cache:refresh"] }],
		});
		await app.put("content", "guides/welcome.docx", welcomeDocx());
		await app.put("content", "guides/broken.docx", Buffer.from("not-a-docx"));
	});

	afterAll(async () => {
		await app.close();
	});

	it("serves document JSON with cache headers", async () => {
		const res = await app.fetch("/v1/content/guides/welcome.docx");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toMatch(/application\/json/);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
		const body = (await res.json()) as { name: string; markdown: string };
		expect(body.name).toBe("welcome.docx");
		expect(body.markdown).toMatch(/^# Welcome/m);
		const doc = await app.db
			.collection<{ _id: string; validator: string | null }>("content_cache")
			.findOne({ _id: "document:content:guides/welcome.docx" });
		const workbookEtag = responseEtag(doc?.validator ?? null, "workbook");
		expect(res.headers.get("etag")).not.toBe(workbookEtag);
		expect(app.logs.lines().join("\n")).not.toMatch(LOG_DENY);
	});

	it("returns 304 when If-None-Match matches", async () => {
		const first = await app.fetch("/v1/content/guides/welcome.docx");
		const etag = first.headers.get("etag");
		const res = await app.fetch("/v1/content/guides/welcome.docx", {
			headers: { "If-None-Match": etag ?? "" },
		});
		expect(res.status).toBe(304);
		expect(await res.text()).toBe("");
	});

	it("returns 500 for corrupt docx without caching semantics", async () => {
		const res = await app.fetch("/v1/content/guides/broken.docx");
		expect(res.status).toBe(500);
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("etag")).toBeNull();
		const body = (await res.json()) as { name: string; error: string };
		expect(body).toEqual({
			name: "broken.docx",
			error: "file is not a readable .docx",
		});
	});

	it("refreshes document cache via operator route", async () => {
		await app.fetch("/v1/content/guides/welcome.docx");
		const res = await app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${opsKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				mount: "content",
				path: "guides/welcome.docx",
			}),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			status: string;
			kind: string;
			etag: string;
		};
		expect(body.status).toBe("refreshed");
		expect(body.kind).toBe("document");
		expect(body.etag).toMatch(/^"[0-9a-f]{32}"$/);
		expect(app.logs.lines().join("\n")).not.toMatch(LOG_DENY);
	});
});
