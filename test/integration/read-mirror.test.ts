import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchMirror, readRows, waitUntil } from "../helpers/mirror.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";

const collections = {
	contact: {
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["email"],
			properties: {
				email: { type: "string", maxLength: 254 },
				address: {
					type: "object",
					additionalProperties: false,
					properties: {
						lines: {
							type: "array",
							items: { type: "string", maxLength: 200 },
						},
					},
				},
				tags: {
					type: "array",
					items: { type: "string", maxLength: 200 },
				},
			},
		},
		operations: {
			create: "apiKey",
			list: "apiKey",
		},
		rateLimit: { max: 10_000, windowSeconds: 60 },
	},
} as const;

describe("mirror workbook read", () => {
	let app: ReadApp;
	const key = newKey();

	beforeAll(async () => {
		app = await readApp({
			role: "all",
			mirrorTimings: { debounceMs: 50, pollMs: 25 },
			mounts: {
				forms: { mode: "read-write", policy: "apiKey" },
			},
			collections,
			keys: [
				{
					name: "reader",
					key,
					grants: ["forms:read", "contact:list", "contact:create"],
				},
			],
		});
		const headers = {
			authorization: `Bearer ${key}`,
			"content-type": "application/json",
		};
		await app.fetch("/v1/contact", {
			method: "POST",
			headers,
			body: JSON.stringify({
				email: "one@ex.invalid",
				address: { lines: ["a"] },
				tags: ["t1"],
			}),
		});
		await app.fetch("/v1/contact", {
			method: "POST",
			headers,
			body: JSON.stringify({
				email: "two@ex.invalid",
				address: { lines: ["b", "c"] },
				tags: [],
			}),
		});
		await waitUntil(
			async () => {
				const file = await fetchMirror(app.folders.forms ?? "", "contact.xlsx");
				// Header plus both records: an earlier debounced upload can hold only one.
				if (file === null || file.length === 0) return false;
				return (await readRows(file, "contact")).rows.length >= 3;
			},
			30_000,
			50,
		);
	}, 60_000);

	afterAll(async () => {
		await app?.close();
	});

	it("matches collection list items on the contact sheet", async () => {
		const headers = { authorization: `Bearer ${key}` };
		const [collRes, sheetRes] = await Promise.all([
			app.fetch("/v1/contact", { headers }),
			app.fetch("/v1/forms/contact.xlsx/contact", { headers }),
		]);
		expect(collRes.status).toBe(200);
		expect(sheetRes.status).toBe(200);
		const coll = (await collRes.json()) as { items: Record<string, unknown>[] };
		const sheet = (await sheetRes.json()) as {
			items: Record<string, unknown>[];
		};
		for (const row of coll.items) {
			const mirror = sheet.items.find((r) => r.id === row.id);
			expect(mirror).toEqual(row);
		}
	});

	it("lists only the parent sheet on the workbook", async () => {
		const res = await app.fetch("/v1/forms/contact.xlsx", {
			headers: { authorization: `Bearer ${key}` },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { items: { name: string }[] };
		expect(body.items.map((s) => s.name)).toEqual(["contact"]);
	});

	it("returns 404 for a joined array sheet path", async () => {
		const res = await app.fetch("/v1/forms/contact.xlsx/tags", {
			headers: { authorization: `Bearer ${key}` },
		});
		expect(res.status).toBe(404);
	});
});
