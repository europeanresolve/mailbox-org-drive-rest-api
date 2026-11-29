import mammoth from "mammoth";
import TurndownService from "turndown";
import { strikethrough, taskListItems } from "turndown-plugin-gfm";
import { IMAGE_TYPES, type ImageSink } from "./images.ts";
import type { ParsedContent } from "./xlsx-read.ts";

export type DocumentImagesTarget = {
	readonly urlBase: string;
	readonly sink: ImageSink;
};

type TurndownNode = {
	nodeName: string;
	textContent?: string | null;
	getAttribute(name: string): string | null;
	getElementsByTagName(name: string): ArrayLike<TurndownNode>;
	childNodes: ArrayLike<TurndownNode>;
};

const ALLOWED_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

function stripHrefNoise(href: string): string {
	let out = "";
	for (const ch of href) {
		const code = ch.charCodeAt(0);
		if (code <= 0x20 || code === 0x7f) continue;
		out += ch;
	}
	return out.toLowerCase();
}

export function isAllowedHref(href: string): boolean {
	const normalized = stripHrefNoise(href);
	const colon = normalized.indexOf(":");
	if (colon === -1) return true;
	const slash = normalized.search(/[/?#]/);
	if (slash !== -1 && colon > slash) return true;
	const scheme = normalized.slice(0, colon);
	return ALLOWED_SCHEMES.has(scheme);
}

function encodeMarkdownHref(href: string): string {
	let out = "";
	for (const ch of href) {
		const code = ch.charCodeAt(0);
		if (code <= 0x20 || code === 0x7f) {
			out += encodeURIComponent(ch);
			continue;
		}
		if (ch === "(") {
			out += "%28";
			continue;
		}
		if (ch === ")") {
			out += "%29";
			continue;
		}
		if (ch === "<") {
			out += "%3C";
			continue;
		}
		if (ch === ">") {
			out += "%3E";
			continue;
		}
		out += ch;
	}
	return out;
}

function linkReplacement(content: string, node: TurndownNode): string {
	const element = node;
	const href = element.getAttribute("href") ?? "";
	if (!isAllowedHref(href)) return content;
	const text = content.trim() === "" ? href : content;
	return `[${text}](${encodeMarkdownHref(href)})`;
}

function imageReplacement(content: string, node: TurndownNode): string {
	const element = node;
	const src = element.getAttribute("src") ?? "";
	const alt = element.getAttribute("alt") ?? content;
	if (src.startsWith("/v1/")) {
		return `![${alt}](${encodeMarkdownHref(src)})`;
	}
	return alt;
}

function keepReplacement(_content: string, node: TurndownNode): string {
	const text = node.textContent ?? "";
	const block = /^(P|DIV|TABLE|UL|OL|LI|H[1-6]|BLOCKQUOTE|PRE)$/.test(
		node.nodeName,
	);
	return block ? `\n\n${text}\n\n` : text;
}

function tableRows(node: TurndownNode): string[][] {
	const rows: string[][] = [];
	const trSource = node.getElementsByTagName?.("tr") ?? [];
	const trList = Array.from(trSource);
	for (const tr of trList) {
		const cells: string[] = [];
		for (const cell of Array.from(tr.childNodes ?? [])) {
			if (cell.nodeName !== "TH" && cell.nodeName !== "TD") continue;
			cells.push((cell.textContent ?? "").trim());
		}
		if (cells.length > 0) rows.push(cells);
	}
	return rows;
}

function gfmTableMarkdown(rows: string[][]): string {
	if (rows.length === 0) return "";
	const lines = rows.map((row) => `| ${row.join(" | ")} |`);
	const cols = rows[0]?.length ?? 0;
	lines.splice(
		1,
		0,
		`| ${Array.from({ length: cols }, () => "---").join(" | ")} |`,
	);
	return `\n\n${lines.join("\n")}\n\n`;
}

function tableReplacement(_content: string, node: TurndownNode): string {
	return gfmTableMarkdown(tableRows(node));
}

function turndownEscape(string: string): string {
	return string
		.replace(/\\/g, "\\\\")
		.replace(/\*/g, "\\*")
		.replace(/^-/g, "\\-")
		.replace(/^\+ /g, "\\+ ")
		.replace(/^(=+)/g, "\\$1")
		.replace(/^(#+)/g, "\\$1")
		.replace(/\//g, "\\/")
		.replace(/`/g, "\\`")
		.replace(/^>/g, "\\>")
		.replace(/_/g, "\\_")
		.replace(/^~/g, "\\~")
		.replace(/</g, "\\<")
		.replace(/\[/g, "\\[")
		.replace(/\]/g, "\\]")
		.replace(/\(/g, "\\(")
		.replace(/\)/g, "\\)");
}

const turndown = new TurndownService({
	headingStyle: "atx",
	codeBlockStyle: "fenced",
	bulletListMarker: "-",
	emDelimiter: "_",
	strongDelimiter: "**",
	keepReplacement,
});

turndown.use([strikethrough, taskListItems]);
turndown.escape = turndownEscape;

turndown.addRule("gfmTables", {
	filter: "table",
	replacement: tableReplacement,
});

turndown.addRule("safeLinks", {
	filter: "a",
	replacement: linkReplacement,
});

turndown.addRule("safeImages", {
	filter: "img",
	replacement: imageReplacement,
});

export function htmlToMarkdown(html: string): string {
	return turndown.turndown(html).trim();
}

export async function readDocument(
	name: string,
	buffer: Buffer,
	images?: DocumentImagesTarget,
): Promise<ParsedContent> {
	try {
		let ordinal = 0;
		const result = await mammoth.convertToHtml(
			{ buffer },
			{
				externalFileAccess: false,
				convertImage: mammoth.images.imgElement(async (image) => {
					const alt =
						(image as { altText?: string; description?: string }).altText ??
						(image as { description?: string }).description ??
						"";
					if (images === undefined) {
						return { src: "", alt };
					}
					const spec = IMAGE_TYPES[image.contentType];
					if (spec === undefined) {
						return { src: "", alt };
					}
					const bytes = await image.readAsBuffer();
					ordinal += 1;
					const file = `${ordinal}.${spec.ext}`;
					const ok = await images.sink.write(file, bytes, spec.contentType);
					if (!ok) {
						return { src: "", alt };
					}
					return {
						src: `${images.urlBase}/${file}`,
						alt,
					};
				}),
			},
		);
		const markdown = htmlToMarkdown(result.value);
		return {
			failed: false,
			payload: { name, markdown },
		};
	} catch {
		return {
			failed: true,
			payload: { name, error: "file is not a readable .docx" },
		};
	}
}
