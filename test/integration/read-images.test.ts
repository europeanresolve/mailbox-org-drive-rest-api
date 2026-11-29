import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchMirror, listMirror, mirrorEtag } from "../helpers/mirror.ts";
import { newKey, type ReadApp, readApp } from "../helpers/read-app.ts";
import { docxBytes } from "../helpers/zip.ts";

const LOG_DENY = /welcome|guides/i;

const PNG_BYTES = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48,
	0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 0x08, 0x06, 0, 0, 0, 0x1f, 0x15, 0xc4,
	0x89, 0, 0, 0, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff,
	0xff, 0x3f, 0, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59, 0xe6, 0, 0, 0, 0,
	0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const JPEG_BYTES = Buffer.from([
	0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0,
	1, 0, 0, 0xff, 0xdb, 0, 0x43, 0, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
	0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b,
	0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c,
	0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37,
	0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
	0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0, 0x0b, 0x08, 0, 0x01, 0, 0x01,
	0x01, 0x01, 0x11, 0, 0xff, 0xc4, 0, 0x1f, 0, 0, 0x01, 0x05, 0x01, 0x01, 0x01,
	0x01, 0x01, 0x01, 0, 0, 0, 0, 0, 0, 0, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06,
	0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xc4, 0, 0xb5, 0x10, 0, 0x02, 0x01, 0x03,
	0x03, 0x02, 0x04, 0x03, 0x05, 0x05, 0x04, 0x04, 0, 0, 0x01, 0x7d, 0x01, 0x02,
	0x03, 0, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61,
	0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1,
	0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17,
	0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37,
	0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54,
	0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
	0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86,
	0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a,
	0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5,
	0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
	0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3,
	0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6,
	0xf7, 0xf8, 0xf9, 0xfa, 0xff, 0xda, 0, 0x08, 0x01, 0x01, 0, 0, 0x3f, 0, 0xfb,
	0xd5, 0xdb, 0x20, 0xa0, 0xf1, 0x4e, 0xff, 0xd9,
]);

function imageParagraph(rId: string, alt: string): string {
	return `
    <w:p><w:r>
      <w:drawing><wp:inline>
        <wp:docPr descr="${alt}"/>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic><pic:blipFill><a:blip r:embed="${rId}"/></pic:blipFill></pic:pic>
        </a:graphicData></a:graphic>
      </wp:inline></w:drawing>
    </w:r></w:p>`;
}

function welcomeImagesDocx(): Buffer {
	const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.jpeg"/>
</Relationships>`;
	const body = `
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Welcome</w:t></w:r>
    </w:p>
    ${imageParagraph("rId5", "Logo")}
    ${imageParagraph("rId6", "Photo")}`;
	return docxBytes(body, {
		rels,
		media: [
			{ name: "image1.png", data: PNG_BYTES },
			{ name: "image2.jpeg", data: JPEG_BYTES },
		],
	});
}

function oneImageDocx(): Buffer {
	const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
	return docxBytes(imageParagraph("rId5", "Logo"), {
		rels,
		media: [{ name: "image1.png", data: PNG_BYTES }],
	});
}

describe("read-only document images", () => {
	let app: ReadApp;
	const opsKey = newKey();

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
			keys: [{ name: "ops", key: opsKey, grants: ["cache:refresh"] }],
		});
		await app.put("content", "guides/welcome.docx", welcomeImagesDocx());
	});

	afterAll(async () => {
		await app.close();
	});

	it("extracts images into the assets mount", async () => {
		const res = await app.fetch("/v1/content/guides/welcome.docx");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { markdown: string };
		expect(body.markdown).toContain(
			"/v1/content/guides/welcome.docx/images/1.png",
		);
		expect(body.markdown).toContain(
			"/v1/content/guides/welcome.docx/images/2.jpg",
		);
		const assetsFolder = app.folders.assets ?? "";
		const files = await listMirror(
			assetsFolder,
			"content/guides/welcome.docx.images",
		);
		expect(files.sort()).toEqual(["1.png", "2.jpg"]);
	});

	it("serves identical markdown on parallel cold reads", async () => {
		const cold = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
		});
		await cold.put("content", "guides/welcome.docx", welcomeImagesDocx());
		const results = await Promise.all(
			Array.from({ length: 5 }, () =>
				cold.fetch("/v1/content/guides/welcome.docx"),
			),
		);
		const bodies = await Promise.all(
			results.map((res) => res.json() as Promise<{ markdown: string }>),
		);
		const first = bodies[0]?.markdown;
		for (const body of bodies) {
			expect(body.markdown).toBe(first);
		}
		await cold.close();
	});

	it("keeps image etags on a forced refresh of an unchanged document", async () => {
		const assetsFolder = app.folders.assets ?? "";
		const etag1 = await mirrorEtag(
			assetsFolder,
			"content/guides/welcome.docx.images/1.png",
		);
		const etag2 = await mirrorEtag(
			assetsFolder,
			"content/guides/welcome.docx.images/2.jpg",
		);
		await app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${opsKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ mount: "content", path: "guides/welcome.docx" }),
		});
		expect(
			await mirrorEtag(
				assetsFolder,
				"content/guides/welcome.docx.images/1.png",
			),
		).toBe(etag1);
		expect(
			await mirrorEtag(
				assetsFolder,
				"content/guides/welcome.docx.images/2.jpg",
			),
		).toBe(etag2);
	});

	it("deletes stale image files when the document changes", async () => {
		await app.put("content", "guides/welcome.docx", oneImageDocx());
		await app.fetch("/cache/refresh", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${opsKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ mount: "content", path: "guides/welcome.docx" }),
		});
		const files = await listMirror(
			app.folders.assets ?? "",
			"content/guides/welcome.docx.images",
		);
		expect(files).toEqual(["1.png"]);
	});

	it("serves extracted images with cache headers", async () => {
		const res = await app.fetch("/v1/content/guides/welcome.docx/images/1.png");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("image/png");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
		const body = Buffer.from(await res.arrayBuffer());
		expect(body.equals(PNG_BYTES)).toBe(true);
	});

	it("returns 304 without reading storage when If-None-Match matches", async () => {
		const first = await app.fetch(
			"/v1/content/guides/welcome.docx/images/1.png",
		);
		const etag = first.headers.get("etag");
		await app.remove("assets", "content/guides/welcome.docx.images/1.png");
		const res = await app.fetch(
			"/v1/content/guides/welcome.docx/images/1.png",
			{ headers: { "If-None-Match": etag ?? "" } },
		);
		expect(res.status).toBe(304);
	});

	it("returns 404 for images not in the document", async () => {
		const res = await app.fetch("/v1/content/guides/welcome.docx/images/3.png");
		expect(res.status).toBe(404);
	});

	it("does not log document text", () => {
		expect(app.logs.lines().join("\n")).not.toMatch(LOG_DENY);
	});
});

describe("read-only images without config", () => {
	let app: ReadApp;

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				assets: { mode: "read-write" },
			},
		});
		await app.put("content", "guides/welcome.docx", welcomeImagesDocx());
	});

	afterAll(async () => {
		await app.close();
	});

	it("keeps alt text only and writes no files", async () => {
		const res = await app.fetch("/v1/content/guides/welcome.docx");
		const body = (await res.json()) as { markdown: string };
		expect(body.markdown).toContain("Logo");
		expect(body.markdown).not.toContain("/images/");
		expect(
			await fetchMirror(
				app.folders.assets ?? "",
				"content/guides/welcome.docx.images",
			),
		).toBeNull();
	});
});

describe("read-only image policy", () => {
	let app: ReadApp;
	const readerKey = newKey();

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				private: { mode: "read", policy: "apiKey", ttlSeconds: 300 },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
			keys: [{ name: "reader", key: readerKey, grants: ["private:read"] }],
		});
		await app.put("private", "guides/welcome.docx", welcomeImagesDocx());
		await app.fetch("/v1/private/guides/welcome.docx", {
			headers: { Authorization: `Bearer ${readerKey}` },
		});
	});

	afterAll(async () => {
		await app.close();
	});

	it("requires the document mount policy for images", async () => {
		const unauthorized = await app.fetch(
			"/v1/private/guides/welcome.docx/images/1.png",
		);
		expect(unauthorized.status).toBe(401);
		const authorized = await app.fetch(
			"/v1/private/guides/welcome.docx/images/1.png",
			{ headers: { Authorization: `Bearer ${readerKey}` } },
		);
		expect(authorized.status).toBe(200);
		expect(authorized.headers.get("cache-control")).toBe("private, no-cache");
	});

	it("does not expose images on the storage mount", async () => {
		const res = await app.fetch(
			"/v1/assets/content/guides/welcome.docx.images/1.png",
		);
		expect(res.status).toBe(404);
	});
});

describe("incomplete document images", () => {
	let app: ReadApp;

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				live: { mode: "read", policy: "anonymous", ttlSeconds: 0 },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
		});
		await app.put("live", "guides/welcome.docx", welcomeImagesDocx());
		await app.put(
			"assets",
			"live/guides/welcome.docx.images",
			Buffer.from("blocker"),
		);
	});

	afterAll(async () => {
		await app.close();
	});

	it("re-parses incomplete entries after the folder blocker is removed", async () => {
		const blocked = await app.fetch("/v1/live/guides/welcome.docx");
		const blockedBody = (await blocked.json()) as { markdown: string };
		expect(blockedBody.markdown).toContain("Logo");
		expect(blockedBody.markdown).not.toContain("/images/");

		await app.remove("assets", "live/guides/welcome.docx.images");
		const recovered = await app.fetch("/v1/live/guides/welcome.docx");
		const recoveredBody = (await recovered.json()) as { markdown: string };
		expect(recoveredBody.markdown).toContain(
			"/v1/live/guides/welcome.docx/images/1.png",
		);
	});
});

describe("corrupt document images", () => {
	let app: ReadApp;

	beforeAll(async () => {
		app = await readApp({
			mounts: {
				content: { mode: "read", policy: "anonymous" },
				assets: { mode: "read-write" },
			},
			images: { mount: "assets" },
		});
		await app.put("content", "guides/broken.docx", Buffer.from("not-a-docx"));
		await app.fetch("/v1/content/guides/broken.docx");
	});

	afterAll(async () => {
		await app.close();
	});

	it("returns 404 for images of a failed document", async () => {
		const res = await app.fetch("/v1/content/guides/broken.docx/images/1.png");
		expect(res.status).toBe(404);
	});
});
