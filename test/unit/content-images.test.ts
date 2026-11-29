import { describe, expect, it } from "vitest";
import { readDocument } from "../../src/content/docx-read.ts";
import { createImageSink } from "../../src/content/images.ts";
import { StorageError } from "../../src/storage/errors.ts";
import { MemoryAdapter } from "../../src/storage/memory-adapter.ts";
import { openMount, type WritableMount } from "../../src/storage/mount-view.ts";
import type { ResolvedPath } from "../../src/storage/mounts.ts";
import { buildMounts } from "../../src/storage/mounts.ts";
import { docxBytes } from "../helpers/zip.ts";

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

const log = { warn: () => {} };

async function assetsMount(
	adapter = new MemoryAdapter(),
): Promise<WritableMount> {
	const built = buildMounts({
		assets: { path: "/assets", mode: "read-write" },
	});
	if (!built.ok) throw new Error("expected mount build to succeed");
	await adapter.mkdir(built.mounts.resolve("assets", ""));
	return openMount(built.mounts, adapter, "assets") as WritableMount;
}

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

function multiImageDocx(): Buffer {
	const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.jpeg"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/chart.emf"/>
</Relationships>`;
	const body = [
		imageParagraph("rId5", "Logo"),
		imageParagraph("rId6", "Photo"),
		imageParagraph("rId7", "Chart"),
	].join("");
	return docxBytes(body, {
		rels,
		media: [
			{ name: "image1.png", data: PNG_BYTES },
			{ name: "image2.jpeg", data: JPEG_BYTES },
			{ name: "chart.emf", data: Buffer.from([0, 1, 2, 3]) },
		],
	});
}

const folder = "content/guides/welcome.docx.images";

describe("createImageSink", () => {
	it("writes, skips, updates and deletes image files", async () => {
		const view = await assetsMount();
		let sink = await createImageSink(view, folder, [], log);
		await sink.write("1.png", PNG_BYTES, "image/png");
		await sink.write("2.jpg", JPEG_BYTES, "image/jpeg");
		let finished = await sink.finish();
		expect(finished.incomplete).toBe(false);
		expect(finished.images.map((row) => row.file)).toEqual(["1.png", "2.jpg"]);

		sink = await createImageSink(view, folder, finished.images, log);
		expect(await sink.write("1.png", PNG_BYTES, "image/png")).toBe(true);
		expect(await sink.write("2.jpg", JPEG_BYTES, "image/jpeg")).toBe(true);
		finished = await sink.finish();
		expect(finished.images).toHaveLength(2);

		const changedJpeg = Buffer.concat([JPEG_BYTES, Buffer.from([0xff])]);
		sink = await createImageSink(view, folder, finished.images, log);
		await sink.write("1.png", PNG_BYTES, "image/png");
		await sink.write("2.jpg", changedJpeg, "image/jpeg");
		finished = await sink.finish();
		expect(
			finished.images.find((row) => row.file === "2.jpg")?.sha256,
		).not.toBe(finished.images.find((row) => row.file === "1.png")?.sha256);

		sink = await createImageSink(view, folder, finished.images, log);
		await sink.write("1.png", PNG_BYTES, "image/png");
		finished = await sink.finish();
		const listed = await view.list(folder);
		expect(listed.map((row) => row.name)).toEqual(["1.png"]);

		await view.delete(`${folder}/1.png`);
		sink = await createImageSink(view, folder, finished.images, log);
		expect(await sink.write("1.png", PNG_BYTES, "image/png")).toBe(true);
		finished = await sink.finish();
		expect(finished.images).toHaveLength(1);
	});

	it("creates no folder when there are zero images", async () => {
		const view = await assetsMount();
		const sink = await createImageSink(view, folder, [], log);
		const finished = await sink.finish();
		expect(finished.images).toEqual([]);
		await expect(view.list(folder)).rejects.toThrow(StorageError);
	});

	it("marks incomplete when write fails", async () => {
		class FailSecond extends MemoryAdapter {
			override async write(p: ResolvedPath, body: Buffer) {
				if (p.segments.at(-1) === "2.jpg") {
					throw new StorageError("unavailable", "write");
				}
				return super.write(p, body);
			}
		}
		const view = await assetsMount(new FailSecond());
		const sink = await createImageSink(view, folder, [], log);
		expect(await sink.write("1.png", PNG_BYTES, "image/png")).toBe(true);
		expect(await sink.write("2.jpg", JPEG_BYTES, "image/jpeg")).toBe(false);
		const finished = await sink.finish();
		expect(finished.incomplete).toBe(true);
	});
});

describe("readDocument images", () => {
	it("links extracted images and drops unknown types", async () => {
		const view = await assetsMount();
		const sink = await createImageSink(view, folder, [], log);
		const base = "/v1/content/guides/welcome.docx/images";
		const { payload } = await readDocument("welcome.docx", multiImageDocx(), {
			urlBase: base,
			sink,
		});
		await sink.finish();
		const md = (payload as { markdown: string }).markdown;
		expect(md).toContain(`![Logo](${base}/1.png)`);
		expect(md).toContain(`![Photo](${base}/2.jpg)`);
		expect(md).toContain("Chart");
		expect(md).not.toMatch(/Chart.*!\[/);
	});

	it("keeps alt text when an image write fails", async () => {
		class FailSecond extends MemoryAdapter {
			override async write(p: ResolvedPath, body: Buffer) {
				if (p.segments.at(-1) === "2.jpg") {
					throw new StorageError("unavailable", "write");
				}
				return super.write(p, body);
			}
		}
		const view = await assetsMount(new FailSecond());
		const sink = await createImageSink(view, folder, [], log);
		const base = "/v1/content/guides/welcome.docx/images";
		const { payload } = await readDocument("welcome.docx", multiImageDocx(), {
			urlBase: base,
			sink,
		});
		const finished = await sink.finish();
		const md = (payload as { markdown: string }).markdown;
		expect(md).toContain(`![Logo](${base}/1.png)`);
		expect(md).toContain("Photo");
		expect(md).not.toContain("/2.jpg");
		expect(finished.incomplete).toBe(true);
	});
});
