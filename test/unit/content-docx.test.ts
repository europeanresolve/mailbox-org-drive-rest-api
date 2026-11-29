import { describe, expect, it } from "vitest";
import { htmlToMarkdown, readDocument } from "../../src/content/docx-read.ts";
import { docxBytes } from "../helpers/zip.ts";

describe("htmlToMarkdown", () => {
	it("converts headings, emphasis and lists", () => {
		const md = htmlToMarkdown(
			"<h1>Title</h1><p>Hello <strong>you</strong></p><ul><li>a</li><li>b</li></ul>",
		);
		expect(md).toMatch(/^# Title/m);
		expect(md).toMatch(/Hello \*\*you\*\*/);
		expect(md).toMatch(/-\s+a/);
		expect(md).toMatch(/-\s+b/);
	});

	it("allows only safe link schemes", () => {
		const allowed = [
			["https", "https://example.invalid/"],
			["http", "http://example.invalid/"],
			["mailto", "mailto:user@example.invalid"],
			["tel", "tel:+123"],
			["relative", "/about"],
			["file", "about.html"],
			["query", "?q=1"],
			["hash", "#top"],
			["proto", "//example.invalid/x"],
		] as const;
		for (const [, href] of allowed) {
			const md = htmlToMarkdown(`<a href="${href}">link</a>`);
			expect(md).toContain(`](${href}`);
		}
		const blocked = [
			"javascript:alert(1)",
			"JavaScript:alert(1)",
			" java\tscript:alert(1)",
			"data:text/html,x",
			"vbscript:x",
			"file:///etc/passwd",
		];
		for (const href of blocked) {
			const md = htmlToMarkdown(`<a href="${href}">click</a>`);
			expect(md).toBe("click");
			expect(md).not.toContain("javascript:");
			expect(md).not.toContain("JavaScript:");
			expect(md).not.toContain("data:");
			expect(md).not.toContain("vbscript:");
			expect(md).not.toContain("file:");
		}
	});

	it("percent-encodes risky characters inside href", () => {
		const md = htmlToMarkdown('<a href="https://x.invalid/a b)">go</a>');
		expect(md).toContain("%20");
		expect(md).toContain("%29");
	});

	it("escapes angle brackets in text", () => {
		const md = htmlToMarkdown("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
		expect(md).not.toMatch(/[^\\]</);
		expect(md).toContain("\\<");
	});

	it("does not turn markdown-like text into links", () => {
		const md = htmlToMarkdown("<p>[x](javascript:alert(1))</p>");
		expect(md).not.toMatch(/^\[x\]\(/m);
		expect(md).toContain("javascript");
	});

	it("renders GFM tables with and without thead", () => {
		const withHead = htmlToMarkdown(
			"<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
		);
		expect(withHead).toMatch(/\| --- \|/);
		expect(withHead.toLowerCase()).not.toContain("<table");
		const noHead = htmlToMarkdown(
			"<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>",
		);
		expect(noHead).toMatch(/\| --- \|/);
		expect(noHead.toLowerCase()).not.toContain("<table");
	});

	it("strips unknown elements to text", () => {
		expect(htmlToMarkdown("<u>under</u>")).toBe("under");
		expect(htmlToMarkdown("<sup>up</sup>")).toBe("up");
	});

	it("sanitises images", () => {
		expect(
			htmlToMarkdown('<img src="/v1/content/a.docx/images/1.png" alt="Logo">'),
		).toBe("![Logo](/v1/content/a.docx/images/1.png)");
		expect(
			htmlToMarkdown('<img src="data:image/png;base64,AAA" alt="Logo">'),
		).toBe("Logo");
		expect(htmlToMarkdown('<img src="" alt="Logo">')).toBe("Logo");
	});
});

describe("readDocument", () => {
	it("converts heading, bold and hyperlink", async () => {
		const body = `
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Title</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r>
    </w:p>`;
		const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid/" TargetMode="External"/>
</Relationships>`;
		const linkBody = `${body}
    <w:p>
      <w:hyperlink r:id="rId1">
        <w:r><w:t>site</w:t></w:r>
      </w:hyperlink>
    </w:p>`;
		const buffer = docxBytes(linkBody, { rels });
		const { failed, payload } = await readDocument("sample.docx", buffer);
		expect(failed).toBe(false);
		const bodyOut = payload as { name: string; markdown: string };
		expect(bodyOut.markdown).toMatch(/^# /m);
		expect(bodyOut.markdown).toMatch(/\*\*bold\*\*/);
		expect(bodyOut.markdown).toContain("[site](https://example.invalid/)");
	});

	it("publishes insertions but not deletions, comments or hidden text", async () => {
		const body = `
    <w:p>
      <w:ins w:author="t" w:date="2020-01-01T00:00:00Z">
        <w:r><w:t>ADDED-TEXT</w:t></w:r>
      </w:ins>
    </w:p>
    <w:p>
      <w:del w:author="t" w:date="2020-01-01T00:00:00Z">
        <w:r><w:delText>DELETED-TEXT</w:delText></w:r>
      </w:del>
    </w:p>
    <w:commentRangeStart w:id="0"/>
    <w:r><w:t>visible</w:t></w:r>
    <w:commentRangeEnd w:id="0"/>
    <w:r>
      <w:rPr><w:vanish/></w:rPr>
      <w:t>HIDDEN-TEXT</w:t>
    </w:r>`;
		const comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:comment w:id="0" w:author="t" w:date="2020-01-01T00:00:00Z">
    <w:p><w:r><w:t>COMMENT-TEXT</w:t></w:r></w:p>
  </w:comment>
</w:comments>`;
		const buffer = docxBytes(body, { comments });
		const { payload } = await readDocument("tracked.docx", buffer);
		const md = (payload as { markdown: string }).markdown;
		expect(md).toContain("ADDED-TEXT");
		expect(md).not.toContain("DELETED-TEXT");
		expect(md).not.toContain("COMMENT-TEXT");
		expect(md).toContain("HIDDEN-TEXT");
	});

	it("drops embedded images to alt text", async () => {
		const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
		const body = `
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:docPr descr="Logo"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic>
                  <pic:blipFill>
                    <a:blip r:embed="rId5"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>`;
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const buffer = docxBytes(body, {
			rels,
			media: [{ name: "image1.png", data: png }],
		});
		const { payload } = await readDocument("img.docx", buffer);
		const md = (payload as { markdown: string }).markdown;
		expect(md).toContain("Logo");
		expect(md).not.toContain("![");
	});

	it("rejects non-zip bytes", async () => {
		const { failed, payload } = await readDocument(
			"broken.docx",
			Buffer.from("not a zip"),
		);
		expect(failed).toBe(true);
		expect(payload).toEqual({
			name: "broken.docx",
			error: "file is not a readable .docx",
		});
	});
});
