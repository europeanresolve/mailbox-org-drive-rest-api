import { describe, expect, it } from "vitest";
import {
	cacheControl,
	ifNoneMatch,
	responseEtag,
} from "../../src/content/etag.ts";

describe("content etag helpers", () => {
	it("returns a stable quoted 32-hex strong tag", () => {
		const a = responseEtag("etag-1", "workbook");
		const b = responseEtag("etag-1", "workbook");
		expect(a).toMatch(/^"[0-9a-f]{32}"$/);
		expect(a).toBe(b);
		const sheet = responseEtag("etag-1", "sheet:Summary");
		expect(sheet).toMatch(/^"[0-9a-f]{32}"$/);
		expect(sheet).not.toBe(a);
		const other = responseEtag("etag-2", "workbook");
		expect(other).not.toBe(a);
	});

	it("compares If-None-Match with weak and list semantics", () => {
		const tag = responseEtag("v", "workbook");
		expect(tag).toBeDefined();
		expect(ifNoneMatch(tag, tag)).toBe(true);
		expect(ifNoneMatch(`W/${tag}`, tag)).toBe(true);
		expect(ifNoneMatch(`"other", ${tag}`, tag)).toBe(true);
		expect(ifNoneMatch("*", tag)).toBe(true);
		expect(ifNoneMatch(undefined, tag)).toBe(false);
		expect(ifNoneMatch("", tag)).toBe(false);
		expect(ifNoneMatch('"nope"', tag)).toBe(false);
	});

	it("selects Cache-Control by mount policy", () => {
		expect(cacheControl("anonymous", 300)).toBe("public, max-age=300");
		expect(cacheControl("apiKey", 300)).toBe("private, no-cache");
	});
});
