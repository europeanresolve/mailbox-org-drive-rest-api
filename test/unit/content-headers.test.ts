import { describe, expect, it } from "vitest";
import {
	buildRecord,
	columnLetter,
	headerKeys,
	planRecordShape,
} from "../../src/content/headers.ts";

describe("headerKeys", () => {
	it("assigns trimmed keys, column letters and duplicate suffixes", () => {
		expect(headerKeys([" Email ", "", "Email", "Name", "Email_2"], 5)).toEqual([
			"Email",
			"B",
			"Email_3",
			"Name",
			"Email_2",
		]);
	});

	it("uses AA for column 27 with an empty header", () => {
		const raw = Array.from({ length: 27 }, () => "");
		expect(headerKeys(raw, 27).at(-1)).toBe("AA");
		expect(columnLetter(27)).toBe("AA");
	});

	it("keeps Email and email as distinct keys", () => {
		expect(headerKeys(["Email", "email"], 2)).toEqual(["Email", "email"]);
	});
});

describe("planRecordShape", () => {
	it("accepts nested paths", () => {
		const r = planRecordShape(["address.country", "address.city"]);
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.paths).toEqual([
				["address", "country"],
				["address", "city"],
			]);
		}
	});

	it("rejects prefix conflicts", () => {
		const r = planRecordShape(["address", "address.country"]);
		expect(r).toEqual({
			ok: false,
			error: "conflicting headers: address, address.country",
		});
	});

	it.each([["a..b"], [".a"], ["a."]])("rejects empty segment in %j", (key) => {
		expect(planRecordShape([key])).toEqual({
			ok: false,
			error: `empty segment in header: ${key}`,
		});
	});
});

describe("buildRecord", () => {
	it("unflattens dotted headers", () => {
		const shape = planRecordShape(["address.country", "address.city"]);
		if (!shape.ok) throw new Error("expected ok");
		expect(buildRecord(shape.paths, ["DE", "Berlin"])).toEqual({
			address: { country: "DE", city: "Berlin" },
		});
	});

	it("defines __proto__ as data without polluting prototypes", () => {
		const shape = planRecordShape(["__proto__.polluted"]);
		if (!shape.ok) throw new Error("expected ok");
		const rec = buildRecord(shape.paths, [true]);
		expect(Object.hasOwn(rec, "__proto__")).toBe(true);
		expect(
			(Object.prototype as { polluted?: boolean }).polluted,
		).toBeUndefined();
		expect(Object.getOwnPropertyDescriptor(rec, "__proto__")?.value).toEqual({
			polluted: true,
		});
	});
});
