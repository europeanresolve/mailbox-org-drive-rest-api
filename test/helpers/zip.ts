import { crc32, deflateRawSync } from "node:zlib";

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

export type ZipMethod = "stored" | "deflated";

export type ZipEntryInput = {
	name: string;
	data: Buffer;
	method?: ZipMethod | number;
	declaredCompressed?: number;
	declaredUncompressed?: number;
	localHeaderOffset?: number;
};

export type ZipBytesOptions = {
	eocdEntries?: number;
};

function writeUInt16LE(buf: Buffer, off: number, value: number): void {
	buf.writeUInt16LE(value, off);
}

function writeUInt32LE(buf: Buffer, off: number, value: number): void {
	buf.writeUInt32LE(value, off);
}

export function zipBytes(
	entries: ZipEntryInput[],
	options: ZipBytesOptions = {},
): Buffer {
	const chunks: Buffer[] = [];
	const central: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const name = Buffer.from(entry.name, "utf8");
		const methodCode =
			entry.method === "deflated"
				? 8
				: entry.method === "stored" || entry.method === undefined
					? 0
					: entry.method;
		const uncompressed = entry.data;
		const crc = crc32(uncompressed) >>> 0;
		const compressed =
			methodCode === 8 ? deflateRawSync(uncompressed) : uncompressed;
		const declaredCompressed = entry.declaredCompressed ?? compressed.length;
		const declaredUncompressed =
			entry.declaredUncompressed ?? uncompressed.length;
		const localOffset = entry.localHeaderOffset ?? offset;

		const local = Buffer.alloc(30);
		writeUInt32LE(local, 0, LOCAL_SIG);
		writeUInt16LE(local, 4, 20);
		writeUInt16LE(local, 6, 0);
		writeUInt16LE(local, 8, methodCode);
		writeUInt32LE(local, 10, 0);
		writeUInt32LE(local, 14, crc);
		writeUInt32LE(local, 18, declaredCompressed);
		writeUInt32LE(local, 22, declaredUncompressed);
		writeUInt16LE(local, 26, name.length);
		writeUInt16LE(local, 28, 0);

		chunks.push(local, name, compressed);

		const centralHdr = Buffer.alloc(46);
		writeUInt32LE(centralHdr, 0, CENTRAL_SIG);
		writeUInt16LE(centralHdr, 4, 20);
		writeUInt16LE(centralHdr, 6, 20);
		writeUInt16LE(centralHdr, 8, 0);
		writeUInt16LE(centralHdr, 10, methodCode);
		writeUInt32LE(centralHdr, 12, 0);
		writeUInt32LE(centralHdr, 16, crc);
		writeUInt32LE(centralHdr, 20, declaredCompressed);
		writeUInt32LE(centralHdr, 24, declaredUncompressed);
		writeUInt16LE(centralHdr, 28, name.length);
		writeUInt16LE(centralHdr, 30, 0);
		writeUInt16LE(centralHdr, 32, 0);
		writeUInt16LE(centralHdr, 34, 0);
		writeUInt16LE(centralHdr, 36, 0);
		writeUInt32LE(centralHdr, 38, 0);
		writeUInt32LE(centralHdr, 42, localOffset);

		central.push(centralHdr, name);
		offset += local.length + name.length + compressed.length;
	}

	const centralBytes = Buffer.concat(central);
	const eocd = Buffer.alloc(22);
	writeUInt32LE(eocd, 0, EOCD_SIG);
	writeUInt16LE(eocd, 4, 0);
	writeUInt16LE(eocd, 6, 0);
	const entryCount = options.eocdEntries ?? entries.length;
	writeUInt16LE(eocd, 8, entryCount);
	writeUInt16LE(eocd, 10, entryCount);
	writeUInt32LE(eocd, 12, centralBytes.length);
	writeUInt32LE(eocd, 16, offset);
	writeUInt16LE(eocd, 20, 0);

	return Buffer.concat([...chunks, centralBytes, eocd]);
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP_NS =
	"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

export type DocxParts = {
	comments?: string;
	media?: { name: string; data: Buffer }[];
	rels?: string;
};

export function docxBytes(bodyXml: string, parts: DocxParts = {}): Buffer {
	const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="emf" ContentType="image/x-emf"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
${
	parts.comments === undefined
		? ""
		: '  <Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>\n'
}\
</Types>`;

	const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
${
	parts.comments === undefined
		? ""
		: `  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="word/comments.xml"/>
`
}\
</Relationships>`;

	const documentRels =
		parts.rels ??
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}"></Relationships>`;

	const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}">
  <w:body>
${bodyXml}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>
  </w:body>
</w:document>`;

	const files: ZipEntryInput[] = [
		{ name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
		{ name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
		{ name: "word/document.xml", data: Buffer.from(documentXml, "utf8") },
		{
			name: "word/_rels/document.xml.rels",
			data: Buffer.from(documentRels, "utf8"),
		},
	];

	if (parts.comments !== undefined) {
		files.push({
			name: "word/comments.xml",
			data: Buffer.from(parts.comments, "utf8"),
		});
	}

	for (const file of parts.media ?? []) {
		files.push({
			name: `word/media/${file.name}`,
			data: file.data,
		});
	}

	return zipBytes(files);
}
