import { describe, expect, it } from "vitest";
import { contentDisposition } from "../../src/content/download.ts";
import {
	extensionOf,
	listingItem,
	listingValidator,
} from "../../src/content/listing.ts";
import type { StatEntry } from "../../src/storage/adapter.ts";

function child(
	name: string,
	kind: "file" | "dir",
	etag: string | null = '"a"',
): StatEntry {
	return {
		name,
		kind,
		size: kind === "dir" ? 0 : 100,
		etag,
		lastModified: null,
	};
}

describe("extensionOf", () => {
	it("lower-cases the suffix after the last dot", () => {
		expect(extensionOf("Budget.XLSX")).toBe("xlsx");
		expect(extensionOf("a.tar.gz")).toBe("gz");
	});
	it("is null for dotfiles, extensionless names and folders", () => {
		expect(extensionOf(".env")).toBeNull();
		expect(extensionOf("README")).toBeNull();
	});
});

describe("listingItem", () => {
	it("maps directories to folder type with null extension", () => {
		const item = listingItem(child("archive", "dir"));
		expect(item.type).toBe("folder");
		expect(item.extension).toBeNull();
	});
	it("flags NFD names with the NFC marker and leaves NFC names clean", () => {
		const nfdXlsx = listingItem(child("Mu\u0308ller.xlsx", "file"));
		expect(nfdXlsx.error).toBe(
			"name is not in Unicode NFC form; this API cannot read it",
		);
		const nfdDir = listingItem(child("Gru\u0308n", "dir"));
		expect(nfdDir.error).toBe(
			"name is not in Unicode NFC form; this API cannot read it",
		);
		const nfc = listingItem(child("M\u00fcller.xlsx", "file"));
		expect(nfc.error).toBeUndefined();
		expect(listingItem(child("notes.txt", "file")).error).toBeUndefined();
	});
});

describe("contentDisposition", () => {
	it("builds ASCII fallback and RFC 5987 filename*", () => {
		expect(contentDisposition("report.pdf")).toBe(
			"attachment; filename=\"report.pdf\"; filename*=UTF-8''report.pdf",
		);
		expect(contentDisposition('Übersicht "Q1".pdf')).toBe(
			"attachment; filename=\"_bersicht _Q1_.pdf\"; filename*=UTF-8''%C3%9Cbersicht%20%22Q1%22.pdf",
		);
	});
	it("strips CR and LF from the header value", () => {
		const value = contentDisposition("a\r\nb.pdf");
		expect(value).not.toMatch(/[\r\n]/);
		expect(value).toContain('filename="a__b.pdf"');
	});
});

describe("listingValidator", () => {
	it("changes when any child etag, size, name or type changes", () => {
		const a = [child("a.txt", "file", '"1"')];
		const v0 = listingValidator(a);
		const b = [child("a.txt", "file", '"2"')];
		expect(listingValidator(b)).not.toBe(v0);
		const c = [child("a.txt", "file", '"1"'), child("b.txt", "file", '"1"')];
		expect(listingValidator(c)).not.toBe(v0);
		const d = [{ ...child("a.txt", "file", '"1"'), size: 200 }];
		expect(listingValidator(d)).not.toBe(v0);
		const e = [child("b.txt", "file", '"1"')];
		expect(listingValidator(e)).not.toBe(v0);
	});
	it("is equal for equal input", () => {
		const kids = [child("x", "file", '"e"'), child("y", "dir", '"d"')];
		expect(listingValidator(kids)).toBe(listingValidator([...kids]));
	});
});
