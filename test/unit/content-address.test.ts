import { describe, expect, it } from "vitest";
import { parseContentAddress } from "../../src/content/address.ts";

describe("parseContentAddress", () => {
	it("parses listings, workbooks, sheets and documents", () => {
		expect(parseContentAddress([], true, false)).toEqual({
			kind: "listing",
			path: "",
		});
		expect(parseContentAddress(["reports"], true, false)).toEqual({
			kind: "listing",
			path: "reports",
		});
		expect(
			parseContentAddress(["reports", "budget.xlsx"], false, false),
		).toEqual({
			kind: "workbook",
			path: "reports/budget.xlsx",
		});
		expect(
			parseContentAddress(["reports", "Budget.XLSX"], false, false),
		).toEqual({
			kind: "workbook",
			path: "reports/Budget.XLSX",
		});
		expect(
			parseContentAddress(
				["reports", "budget.xlsx", "Q1 Übersicht"],
				false,
				false,
			),
		).toEqual({
			kind: "sheet",
			path: "reports/budget.xlsx",
			sheet: "Q1 Übersicht",
		});
		expect(parseContentAddress(["a.docx"], false, false)).toEqual({
			kind: "document",
			path: "a.docx",
		});
	});

	it("parses images, files and download shapes", () => {
		expect(
			parseContentAddress(["a.docx", "images", "3.png"], false, false),
		).toEqual({
			kind: "image",
			path: "a.docx",
			image: "3.png",
		});
		expect(parseContentAddress(["notes.txt"], false, false)).toEqual({
			kind: "file",
			path: "notes.txt",
		});
		expect(parseContentAddress([".env"], false, false)).toEqual({
			kind: "file",
			path: ".env",
		});
		expect(
			parseContentAddress(["reports", "budget.xlsx"], false, true),
		).toEqual({
			kind: "file",
			path: "reports/budget.xlsx",
		});
	});

	it("rejects illegal paths and sheet downloads", () => {
		expect(
			parseContentAddress(["a.docx", "images", "0.png"], false, false),
		).toBeNull();
		expect(
			parseContentAddress(["a.docx", "images", "x.svg"], false, false),
		).toBeNull();
		expect(parseContentAddress(["a.xlsx", "b", "c"], false, false)).toBeNull();
		expect(
			parseContentAddress(["reports", "budget.xlsx", "Summary"], false, true),
		).toBeNull();
		expect(parseContentAddress(["a/b"], false, false)).toBeNull();
		expect(parseContentAddress(["a\u0000b"], false, false)).toBeNull();
	});
});
