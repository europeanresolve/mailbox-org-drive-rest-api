import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KEY_PREFIX } from "../../src/auth/api-keys.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";

describe("POST /cache/refresh", () => {
	let app: ReadApp;
	const opsKey = newKey();
	const readerKey = newKey();

	const budgetV1 = () =>
		xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount"],
					["Rent", 100],
				],
			},
		]);
	const budgetV2 = () =>
		xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount"],
					["Rent", 200],
				],
			},
		]);

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				forms: { mode: "read-write" },
			},
			keys: [
				{ name: "ops", key: opsKey, grants: ["cache:refresh"] },
				{ name: "reader", key: readerKey, grants: ["content:read"] },
			],
		});
		await app.put("content", "reports/budget.xlsx", await budgetV1());
	});

	afterAll(async () => {
		await app.close();
	});

	const refresh = (body: unknown, key?: string) =>
		app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
		});

	it("forces a workbook refresh after Drive replace", async () => {
		const warm = await app.fetch("/v1/content/reports/budget.xlsx");
		expect(warm.status).toBe(200);
		await app.put("content", "reports/budget.xlsx", await budgetV2());
		const stale = await app.fetch("/v1/content/reports/budget.xlsx");
		const staleBody = (await stale.json()) as {
			items: { items: { amount: number }[] }[];
		};
		expect(staleBody.items[0]?.items[0]?.amount).toBe(100);
		const res = await refresh(
			{ mount: "content", path: "reports/budget.xlsx" },
			opsKey,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const body = (await res.json()) as {
			status: string;
			kind: string;
			etag: string;
		};
		expect(body.status).toBe("refreshed");
		expect(body.kind).toBe("workbook");
		expect(body.etag).toMatch(/^"[0-9a-f]{32}"$/);
		const fresh = await app.fetch("/v1/content/reports/budget.xlsx");
		const freshBody = (await fresh.json()) as {
			items: { items: { amount: number }[] }[];
		};
		expect(freshBody.items[0]?.items[0]?.amount).toBe(200);
		expect(fresh.headers.get("etag")).toBe(body.etag);
	});

	it("forces sheet refresh with distinct etag", async () => {
		await app.put("content", "reports/budget.xlsx", await budgetV1());
		await app.fetch("/v1/content/reports/budget.xlsx/Summary");
		await app.put("content", "reports/budget.xlsx", await budgetV2());
		const res = await refresh(
			{ mount: "content", path: "reports/budget.xlsx/Summary" },
			opsKey,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			kind: string;
			etag: string;
		};
		expect(body.kind).toBe("sheet");
		const wb = await refresh(
			{ mount: "content", path: "reports/budget.xlsx" },
			opsKey,
		);
		const wbBody = (await wb.json()) as { etag: string };
		expect(body.etag).not.toBe(wbBody.etag);
		const sheet = await app.fetch("/v1/content/reports/budget.xlsx/Summary");
		expect(sheet.headers.get("etag")).toBe(body.etag);
	});

	it("returns 404 for a missing sheet but still refreshes the workbook", async () => {
		const before = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "workbook:content:reports/budget.xlsx" });
		const res = await refresh(
			{ mount: "content", path: "reports/budget.xlsx/Nope" },
			opsKey,
		);
		expect(res.status).toBe(404);
		expect(res.headers.get("content-type")).toMatch(/problem\+json/);
		const after = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "workbook:content:reports/budget.xlsx" });
		expect(after?.checkedAt.getTime()).toBeGreaterThanOrEqual(
			before?.checkedAt.getTime() ?? 0,
		);
	});

	it("re-parses unchanged bytes on force", async () => {
		const doc = await app.db
			.collection<{ _id: string; checkedAt: Date; version: number }>(
				"content_cache",
			)
			.findOne({ _id: "workbook:content:reports/budget.xlsx" });
		const before = doc?.checkedAt.getTime() ?? 0;
		const res = await refresh(
			{ mount: "content", path: "reports/budget.xlsx" },
			opsKey,
		);
		expect(res.status).toBe(200);
		const after = await app.db
			.collection<{ _id: string; checkedAt: Date; version: number }>(
				"content_cache",
			)
			.findOne({ _id: "workbook:content:reports/budget.xlsx" });
		expect(after?.checkedAt.getTime()).toBeGreaterThanOrEqual(before);
		expect(after?.version).toBe(doc?.version);
	});

	it("surfaces parse failure with 500 D-13 envelope", async () => {
		await app.put("content", "reports/budget.xlsx", Buffer.from("not xlsx"));
		const res = await refresh(
			{ mount: "content", path: "reports/budget.xlsx" },
			opsKey,
		);
		expect(res.status).toBe(500);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const body = await res.json();
		expect(body).toEqual({
			items: [
				{
					name: "budget.xlsx",
					error: "file is not a readable .xlsx",
				},
			],
			nextCursor: null,
		});
	});

	it("enforces auth and validation", async () => {
		const body = { mount: "content", path: "reports/budget.xlsx" };
		expect((await refresh(body)).status).toBe(401);
		expect((await refresh(body, readerKey)).status).toBe(403);
		expect(
			(await refresh({ mount: "forms", path: "reports/budget.xlsx" }, opsKey))
				.status,
		).toBe(404);
		expect(
			(await refresh({ mount: "nope", path: "reports/budget.xlsx" }, opsKey))
				.status,
		).toBe(404);
		expect(
			(
				await refresh(
					{ mount: "content", path: "reports/missing.xlsx" },
					opsKey,
				)
			).status,
		).toBe(404);
		expect(
			(await refresh({ mount: "content", path: "notes.txt" }, opsKey)).status,
		).toBe(400);
		expect((await refresh({ mount: "content" }, opsKey)).status).toBe(400);
		expect(
			(
				await refresh(
					{ mount: "content", path: "reports/budget.xlsx", extra: true },
					opsKey,
				)
			).status,
		).toBe(400);
		for (const res of [
			await refresh(body),
			await refresh(body, `${KEY_PREFIX}x`),
			await refresh({ mount: "content", path: "notes.txt" }, opsKey),
		]) {
			expect(res.headers.get("content-type")).toMatch(/problem\+json/);
		}
	});
});
