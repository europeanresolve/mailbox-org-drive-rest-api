import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";

describe("folder listings", () => {
	let app: ReadApp;
	const opsKey = newKey();

	const budget = () =>
		xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount"],
					["Rent", 100],
					["Power", 50],
				],
			},
			{
				name: "Hidden",
				state: "veryHidden",
				rows: [["k"], ["v"]],
			},
		]);

	const contacts = () =>
		xlsxBytes([
			{
				name: "contact",
				rows: [
					["id", "email", "tags"],
					[1, "a@ex.invalid", "t1"],
				],
			},
			{
				name: "tags",
				rows: [
					["id", "index", "value"],
					[1, 0, "t1"],
				],
			},
		]);

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				live: {
					mode: "read",
					policy: "anonymous",
					ttlSeconds: 0,
				},
				forms: { mode: "read-write" },
			},
			keys: [{ name: "ops", key: opsKey, grants: ["cache:refresh"] }],
		});
		await app.put("content", "reports/budget.xlsx", await budget());
		await app.put("content", "reports/broken.xlsx", Buffer.from("not xlsx"));
		await app.put("content", "reports/notes.txt", Buffer.from("hello"));
		await app.put("content", "reports/.lock", Buffer.from(""));
		await app.put(
			"content",
			"reports/archive/placeholder.txt",
			Buffer.from("x"),
		);
		await app.put("content", "empty/keep.txt", Buffer.from("x"));
		await app.put("content", "contacts.xlsx", await contacts());
		await app.put(
			"content",
			"names/M\u00fcller.xlsx",
			await xlsxBytes([{ name: "A", rows: [["x"], [1]] }]),
		);
		await app.put(
			"content",
			"names/Mu\u0308ller.xlsx",
			await xlsxBytes([{ name: "B", rows: [["y"], [2]] }]),
		);
		await app.put("content", "names/Gru\u0308n.txt", Buffer.from("nfd only"));
	}, 120_000);

	afterAll(async () => {
		await app.close();
	});

	const refresh = (body: unknown) =>
		app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${opsKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
		});

	it("lists a folder with workbook sheets, errors and dotfiles", async () => {
		const res = await app.fetch("/v1/content/reports/");
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
		const body = (await res.json()) as {
			items: {
				name: string;
				type: string;
				sheets?: { name: string; rowCount: number }[];
				error?: string;
			}[];
			nextCursor: null;
		};
		expect(body.nextCursor).toBeNull();
		const names = body.items.map((i) => i.name);
		expect(names).toEqual([
			".lock",
			"archive",
			"broken.xlsx",
			"budget.xlsx",
			"notes.txt",
		]);
		const budgetItem = body.items.find((i) => i.name === "budget.xlsx");
		expect(budgetItem?.sheets).toEqual([
			{ name: "Summary", rowCount: 2 },
			{ name: "Hidden", rowCount: 1 },
		]);
		const broken = body.items.find((i) => i.name === "broken.xlsx");
		expect(broken?.error).toBe("file is not a readable .xlsx");
		expect(broken?.sheets).toBeUndefined();
		expect(body.items.find((i) => i.name === "archive")?.type).toBe("folder");
		const etag = res.headers.get("etag");
		const again = await app.fetch("/v1/content/reports/", {
			headers: { "If-None-Match": etag ?? "" },
		});
		expect(again.status).toBe(304);
	});

	it("omits joined array sheets from mirror-convention workbooks", async () => {
		const res = await app.fetch("/v1/content/contacts.xlsx");
		expect(res.status).toBe(200);
		const wb = (await res.json()) as { items: { name: string }[] };
		expect(wb.items.map((s) => s.name)).toEqual(["contact"]);

		const list = await app.fetch("/v1/content/");
		const body = (await list.json()) as {
			items: { name: string; sheets?: { name: string }[] }[];
		};
		const contactsItem = body.items.find((i) => i.name === "contacts.xlsx");
		expect(contactsItem?.sheets?.map((s) => s.name)).toEqual(["contact"]);
	});

	it("marks NFD names and cannot read them by URL", async () => {
		const res = await app.fetch("/v1/content/names/");
		const body = (await res.json()) as {
			items: { name: string; error?: string; sheets?: unknown }[];
		};
		expect(body.items).toHaveLength(3);
		const nfc = body.items.find((i) => i.name === "M\u00fcller.xlsx");
		expect(nfc?.error).toBeUndefined();
		expect(nfc?.sheets).toEqual([{ name: "A", rowCount: 1 }]);
		const nfdXlsx = body.items.find((i) => i.name === "Mu\u0308ller.xlsx");
		expect(nfdXlsx?.error).toBe(
			"name is not in Unicode NFC form; this API cannot read it",
		);
		expect(nfdXlsx?.sheets).toBeUndefined();
		const nfdTxt = body.items.find((i) => i.name === "Gru\u0308n.txt");
		expect(nfdTxt?.error).toBe(
			"name is not in Unicode NFC form; this API cannot read it",
		);
		const miss = await app.fetch("/v1/content/names/Gru%CC%88n.txt");
		expect(miss.status).toBe(404);
		expect(miss.headers.get("content-type")).toMatch(/problem\+json/);
	});

	it("serves folder listings without a trailing slash and lists the root", async () => {
		const slash = await app.fetch("/v1/content/reports/");
		const noSlash = await app.fetch("/v1/content/reports");
		expect(noSlash.status).toBe(200);
		expect(await noSlash.json()).toEqual(await slash.json());
		const root = await app.fetch("/v1/content/");
		expect(root.status).toBe(200);
		const rootBody = (await root.json()) as { items: unknown[] };
		expect(rootBody.items.length).toBeGreaterThan(0);
	});

	it("returns an empty listing and 404 for missing folders", async () => {
		await app.put("content", "vacant/.keep", Buffer.from("x"));
		await app.remove("content", "vacant/.keep");
		const empty = await app.fetch("/v1/content/vacant/");
		expect(empty.status).toBe(200);
		expect(await empty.json()).toEqual({ items: [], nextCursor: null });
		expect((await app.fetch("/v1/content/nowhere/")).status).toBe(404);
	});

	it("refresh updates listing after Drive changes and stale workbook etag", async () => {
		const warm = await app.fetch("/v1/content/reports/");
		expect(warm.status).toBe(200);
		const before = (await warm.json()) as { items: { name: string }[] };
		expect(before.items.map((i) => i.name)).not.toContain("extra.txt");
		await app.put("content", "reports/extra.txt", Buffer.from("new"));
		const stale = await app.fetch("/v1/content/reports/");
		const staleBody = (await stale.json()) as { items: { name: string }[] };
		expect(staleBody.items.map((i) => i.name)).not.toContain("extra.txt");
		const ref = await refresh({ mount: "content", path: "reports/" });
		expect(ref.status).toBe(200);
		const refBody = (await ref.json()) as { kind: string };
		expect(refBody.kind).toBe("listing");
		const fresh = await app.fetch("/v1/content/reports/");
		const freshBody = (await fresh.json()) as { items: { name: string }[] };
		expect(freshBody.items.map((i) => i.name)).toContain("extra.txt");

		const v3 = await xlsxBytes([
			{
				name: "Summary",
				rows: [
					["name", "amount"],
					["Rent", 100],
					["Extra", 50],
					["More", 25],
				],
			},
			{
				name: "Hidden",
				state: "veryHidden",
				rows: [["k"], ["v"]],
			},
		]);
		await app.put("content", "reports/budget.xlsx", await v3);
		await refresh({ mount: "content", path: "reports/" });
		const listed = await app.fetch("/v1/content/reports/");
		const listedBody = (await listed.json()) as {
			items: { name: string; sheets?: { rowCount: number }[] }[];
		};
		const budget = listedBody.items.find((i) => i.name === "budget.xlsx");
		expect(budget?.sheets?.[0]?.rowCount).toBe(3);
	});

	it("revalidates ttl-zero listings from Drive and touches cache without etag churn", async () => {
		await app.put(
			"live",
			"t.xlsx",
			await xlsxBytes([{ name: "S", rows: [["a"], [1]] }]),
		);
		const r1 = await app.fetch("/v1/live/");
		expect(r1.status).toBe(200);
		const etag1 = r1.headers.get("etag");
		await app.put("live", "fresh.txt", Buffer.from("z"));
		const r2 = await app.fetch("/v1/live/");
		const body2 = (await r2.json()) as { items: { name: string }[] };
		expect(body2.items.map((i) => i.name)).toContain("fresh.txt");
		const etag2 = r2.headers.get("etag");
		expect(etag2).not.toBe(etag1);
		const r3 = await app.fetch("/v1/live/");
		expect(r3.headers.get("etag")).toBe(etag2);
		const before = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "listing:live:" });
		const r4 = await app.fetch("/v1/live/");
		const after = await app.db
			.collection<{ _id: string; checkedAt: Date }>("content_cache")
			.findOne({ _id: "listing:live:" });
		expect(after?.checkedAt.getTime()).toBeGreaterThanOrEqual(
			before?.checkedAt.getTime() ?? 0,
		);
		expect(r4.headers.get("etag")).toBe(etag2);
	}, 60_000);
});
