import { describe, expect, it } from "vitest";
import type { RecordDocument } from "../../src/collections/store.ts";
import {
	type FlatSheet,
	joinArraySheets,
} from "../../src/content/array-join.ts";
import { readWorkbook } from "../../src/content/xlsx-read.ts";
import { buildWorkbook } from "../../src/mirror/workbook.ts";

const arraySchema = {
	type: "object",
	properties: {
		email: { type: "string" },
		tags: { type: "array", items: { type: "string" } },
		address: {
			type: "object",
			properties: {
				lines: { type: "array", items: { type: "string" } },
			},
		},
		systems: {
			type: "array",
			items: {
				type: "object",
				properties: {
					name: { type: "string" },
					planets: { type: "array", items: { type: "string" } },
				},
			},
		},
	},
} as const;

function record(
	id: string,
	data: Record<string, unknown>,
	createdAt = "2026-01-15T10:00:00.000Z",
): RecordDocument {
	return { _id: id, _v: 1, createdAt, updatedAt: createdAt, data };
}

const trio = [
	record("r1", {
		email: "a@ex.invalid",
		tags: ["a", "b", "c"],
		address: { lines: ["l1"] },
		systems: [
			{ name: "s1", planets: ["p1", "p2"] },
			{ name: "s2", planets: ["p3"] },
		],
	}),
	record("r2", {
		email: "b@ex.invalid",
		tags: [],
		address: { lines: [] },
		systems: [],
	}),
	record("r3", {
		email: "c@ex.invalid",
		tags: ["d"],
		address: { lines: ["l2", "l3"] },
		systems: [{ name: "s3", planets: ["p4"] }],
	}),
];

function sheet(
	name: string,
	keys: string[],
	rows: Record<string, unknown>[],
	order: number,
): FlatSheet {
	return { name, keys, rows, order };
}

describe("joinArraySheets on flat rows", () => {
	it("joins scalar tags in index order and drops orphans", () => {
		const joined = joinArraySheets([
			sheet(
				"contact",
				["id", "email", "tags"],
				[
					{ id: "r1", email: "a", tags: "summary" },
					{ id: "r2", email: "b", tags: "" },
				],
				0,
			),
			sheet(
				"tags",
				["id", "index", "value"],
				[
					{ id: "r1", index: 2, value: "c" },
					{ id: "r1", index: 0, value: "a" },
					{ id: "orphan", index: 0, value: "z" },
				],
				1,
			),
		]);
		expect(joined.map((s) => s.name)).toEqual(["contact"]);
		expect(joined[0]?.rows[0]?.tags).toEqual(["a", "c"]);
		expect(joined[0]?.rows[1]?.tags).toEqual([]);
	});

	it("joins nested address.lines", () => {
		const joined = joinArraySheets([
			sheet(
				"contact",
				["id", "address.lines"],
				[{ id: "r1", "address.lines": "x" }],
				0,
			),
			sheet(
				"address.lines",
				["id", "index", "value"],
				[{ id: "r1", index: 0, value: "l1" }],
				1,
			),
		]);
		expect(joined[0]?.rows[0]?.["address.lines"]).toEqual(["l1"]);
	});

	it("joins object arrays and nested element sheets", () => {
		const joined = joinArraySheets([
			sheet("contact", ["id", "systems"], [{ id: "r1", systems: 2 }], 0),
			sheet(
				"systems",
				["id", "index", "name", "planets"],
				[
					{ id: "r1", index: 0, name: "s1", planets: "p" },
					{ id: "r1", index: 1, name: "s2", planets: "" },
				],
				1,
			),
			sheet(
				"systems(0).planets",
				["id", "index", "value"],
				[
					{ id: "r1", index: 0, value: "p1" },
					{ id: "r1", index: 1, value: "p2" },
				],
				2,
			),
		]);
		const systems = joined[0]?.rows[0]?.systems as unknown[];
		expect(systems).toEqual([
			{ name: "s1", planets: ["p1", "p2"] },
			{ name: "s2", planets: [] },
		]);
		expect(joined.map((s) => s.name)).toEqual(["contact"]);
	});

	it("joins array-of-arrays via tags(0)", () => {
		const joined = joinArraySheets([
			sheet("contact", ["id", "tags"], [{ id: "r1", tags: [] }], 0),
			sheet(
				"tags",
				["id", "index", "value"],
				[{ id: "r1", index: 0, value: "old" }],
				1,
			),
			sheet(
				"tags(0)",
				["id", "index", "value"],
				[
					{ id: "r1", index: 1, value: "b" },
					{ id: "r1", index: 0, value: "a" },
				],
				2,
			),
		]);
		expect(joined[0]?.rows[0]?.tags).toEqual([["a", "b"]]);
	});

	it("keeps id/index sheets without a parent field", () => {
		const joined = joinArraySheets([
			sheet("main", ["id", "x"], [{ id: "1", x: 1 }], 0),
			sheet(
				"orphanArray",
				["id", "index", "value"],
				[{ id: "1", index: 0, value: "v" }],
				1,
			),
		]);
		expect(joined.map((s) => s.name)).toEqual(["main", "orphanArray"]);
	});
});

describe("mirror workbook round trip", () => {
	it("matches collection DTOs for array cases", async () => {
		const built = await buildWorkbook("contact", arraySchema, trio, {
			maxCellLength: 32767,
		});
		const { failed, payload } = await readWorkbook(
			"contact.xlsx",
			built.buffer,
		);
		expect(failed).toBe(false);
		const items = (payload as { items: { name: string; items: unknown[] }[] })
			.items;
		const main = items.find((s) => s.name === "contact");
		expect(main).toBeTruthy();
		expect(main?.items).toHaveLength(trio.length);

		for (const doc of trio) {
			const dto = toDto(doc);
			const found = main?.items.find(
				(r) => (r as Record<string, unknown>).id === doc._id,
			) as Record<string, unknown> | undefined;
			expect(found).toBeTruthy();
			if (found === undefined) throw new Error("expected row");
			expect(normalizeDates(found)).toEqual(normalizeDates(dto));
		}
		expect(items.map((s) => s.name)).toEqual(["contact"]);
	});
});

function toDto(document: RecordDocument): Record<string, unknown> {
	return {
		...document.data,
		id: document._id,
		createdAt: document.createdAt,
		updatedAt: document.updatedAt,
	};
}

function normalizeDates(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(normalizeDates);
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			out[k] = normalizeDates(v);
		}
		return out;
	}
	if (typeof value === "string" && /\d{4}-\d{2}-\d{2}T/.test(value)) {
		return new Date(value).toISOString();
	}
	return value;
}
