import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";

const LOG_DENY = /reports|budget|broken|Rent/i;

const defaultMounts = {
	content: {
		mode: "read" as const,
		policy: "anonymous" as const,
		cors: { origins: ["https://site.example"] },
	},
	forms: { mode: "read-write" as const },
	private: { mode: "read" as const, policy: "apiKey" as const },
	limited: {
		mode: "read" as const,
		policy: "anonymous" as const,
		rateLimit: { max: 2, windowSeconds: 60 },
	},
	live: {
		mode: "read" as const,
		policy: "anonymous" as const,
		ttlSeconds: 0,
	},
};

describe("read-only content tracer", () => {
	let app: ReadApp;
	const budgetBytes = () =>
		xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount", "paid"],
					["Rent", 1200, true],
					["Power", 80.5, false],
				],
			},
		]);

	beforeAll(async () => {
		app = await readApp({ mounts: defaultMounts });
		await app.put("content", "reports/budget.xlsx", await budgetBytes());
		await app.put(
			"limited",
			"a.xlsx",
			await xlsxBytes([{ name: "S", rows: [["a"], [1]] }]),
		);
		await app.put(
			"live",
			"b.xlsx",
			await xlsxBytes([{ name: "S", rows: [["v"], [1]] }]),
		);
	});

	afterAll(async () => {
		await app.close();
	});

	it("serves workbook JSON with cache, ETag and Cache-Control", async () => {
		const res = await app.fetch("/v1/content/reports/budget.xlsx");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toMatch(/application\/json/);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
		expect(res.headers.get("x-ratelimit-limit")).toBe("120");
		const body = await res.json();
		expect(body).toEqual({
			items: [
				{
					name: "Summary",
					rowCount: 2,
					items: [
						{ name: "Rent", amount: 1200, paid: true },
						{ name: "Power", amount: 80.5, paid: false },
					],
				},
			],
			nextCursor: null,
		});
		const doc = await app.db
			.collection<{ _id: string; failed: boolean; validator: string | null }>(
				"content_cache",
			)
			.findOne({
				_id: "workbook:content:reports/budget.xlsx",
			});
		expect(doc?.failed).toBe(false);
		expect(doc?.validator).toBeTruthy();
	});

	it("returns 304 when If-None-Match matches", async () => {
		const first = await app.fetch("/v1/content/reports/budget.xlsx");
		const etag = first.headers.get("etag");
		expect(etag).toBeTruthy();
		const res = await app.fetch("/v1/content/reports/budget.xlsx", {
			headers: { "If-None-Match": etag ?? "" },
		});
		expect(res.status).toBe(304);
		expect(await res.text()).toBe("");
		expect(res.headers.get("etag")).toBe(etag);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
	});

	it("serves stale body within TTL after Drive replace", async () => {
		await app.put(
			"content",
			"reports/budget.xlsx",
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount", "paid"],
						["Rent", 999, true],
					],
				},
			]),
		);
		const res = await app.fetch("/v1/content/reports/budget.xlsx");
		const body = (await res.json()) as {
			items: { items: { amount: number }[] }[];
		};
		expect(body.items[0]?.items[0]?.amount).toBe(1200);
	});

	it("rejects corrupt xlsx with 500 and caches failure", async () => {
		await app.put("content", "reports/broken.xlsx", Buffer.from("not xlsx"));
		const res = await app.fetch("/v1/content/reports/broken.xlsx");
		expect(res.status).toBe(500);
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("etag")).toBeNull();
		const body = await res.json();
		expect(body).toEqual({
			items: [{ name: "broken.xlsx", error: "file is not a readable .xlsx" }],
			nextCursor: null,
		});
	});

	it("returns 404 for missing, unserved and future kinds", async () => {
		for (const path of [
			"/v1/content/reports/missing.xlsx",
			"/v1/forms/anything.xlsx",
			"/v1/content/notes.txt",
			"/v1/content/reports%2Fbudget.xlsx",
		]) {
			const res = await app.fetch(path);
			expect(res.status).toBe(404);
			expect(res.headers.get("content-type")).toMatch(/problem\+json/);
		}
	});

	it("refreshes on ttlSeconds 0 when file changes", async () => {
		const r1 = await app.fetch("/v1/live/b.xlsx");
		const j1 = (await r1.json()) as {
			items: { items: { v: number }[] }[];
		};
		expect(j1.items[0]?.items[0]?.v).toBe(1);
		await app.put(
			"live",
			"b.xlsx",
			await xlsxBytes([{ name: "S", rows: [["v"], [2]] }]),
		);
		const r2 = await app.fetch("/v1/live/b.xlsx");
		const j2 = (await r2.json()) as {
			items: { items: { v: number }[] }[];
		};
		expect(j2.items[0]?.items[0]?.v).toBe(2);
		expect(r2.headers.get("cache-control")).toBe("public, max-age=0");
		const etag2 = r2.headers.get("etag");
		const before = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "workbook:live:b.xlsx" });
		const r3 = await app.fetch("/v1/live/b.xlsx");
		expect(r3.headers.get("etag")).toBe(etag2);
		const after = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "workbook:live:b.xlsx" });
		expect(after?.checkedAt.getTime()).toBeGreaterThanOrEqual(
			before?.checkedAt.getTime() ?? 0,
		);
	});

	it("rate limits per mount", async () => {
		expect((await app.fetch("/v1/limited/a.xlsx")).status).toBe(200);
		expect((await app.fetch("/v1/limited/a.xlsx")).status).toBe(200);
		const third = await app.fetch("/v1/limited/a.xlsx");
		expect(third.status).toBe(429);
		expect(third.headers.get("retry-after")).toBeTruthy();
		expect((await app.fetch("/v1/content/reports/budget.xlsx")).status).toBe(
			200,
		);
	});

	it("scopes browser origins per mount", async () => {
		const ok = await app.fetch("/v1/content/reports/budget.xlsx", {
			headers: { Origin: "https://site.example" },
		});
		expect(ok.status).toBe(200);
		expect(ok.headers.get("access-control-allow-origin")).toBe(
			"https://site.example",
		);
		expect(ok.headers.get("vary")?.toLowerCase()).toContain("origin");
		await app.put("content", "reports/other.xlsx", await budgetBytes());
		const bad = await app.fetch("/v1/content/reports/other.xlsx", {
			headers: { Origin: "https://evil.example" },
		});
		expect(bad.status).toBe(403);
		const miss = await app.db
			.collection<{ _id: string }>("content_cache")
			.findOne({
				_id: "workbook:content:reports/other.xlsx",
			});
		expect(miss).toBeNull();
		const preflight = await app.fetch("/v1/content/reports/budget.xlsx", {
			method: "OPTIONS",
			headers: {
				Origin: "https://site.example",
				"Access-Control-Request-Method": "GET",
			},
		});
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("x-ratelimit-limit")).toBeNull();
	});

	it("does not log paths or cell values", () => {
		const text = app.logs.lines().join("\n");
		expect(text).not.toMatch(LOG_DENY);
	});
});

describe("apiKey content mounts", () => {
	let app: ReadApp;
	let websiteKey = "";
	let privateKey = "";

	beforeAll(async () => {
		websiteKey = newKey();
		privateKey = newKey();
		app = await readApp({
			mounts: defaultMounts,
			keys: [
				{ name: "site", key: websiteKey, grants: ["content:read"] },
				{ name: "private", key: privateKey, grants: ["private:read"] },
			],
		});
		await app.put(
			"private",
			"reports/budget.xlsx",
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount"],
						["Rent", 1],
					],
				},
			]),
		);
	});

	afterAll(async () => {
		await app.close();
	});

	it("requires a bearer token on apiKey mounts", async () => {
		const res = await app.fetch("/v1/private/reports/budget.xlsx");
		expect(res.status).toBe(401);
		expect(res.headers.get("content-type")).toMatch(/problem\+json/);
		expect(res.headers.get("www-authenticate")).toMatch(/Bearer/i);
	});

	it("rejects a key without the mount read grant", async () => {
		const res = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: { Authorization: `Bearer ${websiteKey}` },
		});
		expect(res.status).toBe(403);
	});

	it("serves private mounts with private Cache-Control and no rate limit", async () => {
		const res = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: { Authorization: `Bearer ${privateKey}` },
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("private, no-cache");
		expect(res.headers.get("x-ratelimit-limit")).toBeNull();
	});

	it("answers 304 on apiKey mounts when If-None-Match matches", async () => {
		const first = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: { Authorization: `Bearer ${privateKey}` },
		});
		const etag = first.headers.get("etag");
		expect(etag).toBeTruthy();
		const res = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: {
				Authorization: `Bearer ${privateKey}`,
				"If-None-Match": etag ?? "",
			},
		});
		expect(res.status).toBe(304);
		expect(await res.text()).toBe("");
	});

	it("requires auth for conditional requests", async () => {
		const first = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: { Authorization: `Bearer ${privateKey}` },
		});
		const etag = first.headers.get("etag");
		const res = await app.fetch("/v1/private/reports/budget.xlsx", {
			headers: { "If-None-Match": etag ?? "" },
		});
		expect(res.status).toBe(401);
	});
});

describe("anonymous If-None-Match variants", () => {
	let app: ReadApp;

	beforeAll(async () => {
		app = await readApp({ mounts: defaultMounts });
		await app.put(
			"content",
			"reports/budget.xlsx",
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount"],
						["Rent", 1],
					],
				},
			]),
		);
	});

	afterAll(async () => {
		await app.close();
	});

	it("accepts weak and list If-None-Match", async () => {
		const first = await app.fetch("/v1/content/reports/budget.xlsx");
		const etag = first.headers.get("etag");
		expect(etag).toBeTruthy();
		const weak = await app.fetch("/v1/content/reports/budget.xlsx", {
			headers: { "If-None-Match": `W/${etag}` },
		});
		expect(weak.status).toBe(304);
		const list = await app.fetch("/v1/content/reports/budget.xlsx", {
			headers: { "If-None-Match": `"nope", ${etag}` },
		});
		expect(list.status).toBe(304);
	});
});

describe("read content roles", () => {
	it("worker serves no content routes", async () => {
		const worker = await readApp({
			mounts: {
				content: {
					mode: "read",
					policy: "anonymous",
					cors: { origins: ["https://site.example"] },
				},
			},
			role: "worker",
		});
		await worker.put(
			"content",
			"reports/budget.xlsx",
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount"],
						["Rent", 1],
					],
				},
			]),
		);
		const res = await worker.fetch("/v1/content/reports/budget.xlsx");
		expect(res.status).toBe(404);
		const count = await worker.db.collection("content_cache").countDocuments();
		expect(count).toBe(0);
		await worker.close();
	});

	it("all role serves content", async () => {
		const all = await readApp({
			mounts: {
				content: {
					mode: "read",
					policy: "anonymous",
					cors: { origins: ["https://site.example"] },
				},
			},
			role: "all",
		});
		await all.put(
			"content",
			"reports/budget.xlsx",
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount"],
						["Rent", 1],
					],
				},
			]),
		);
		expect((await all.fetch("/v1/content/reports/budget.xlsx")).status).toBe(
			200,
		);
		await all.close();
	});
});
