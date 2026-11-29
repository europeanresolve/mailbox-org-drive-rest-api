const IMAGE_NAME = /^[1-9][0-9]{0,4}\.(png|jpg|gif|webp|bmp)$/i;
const OFFICE_EXT = /\.(xlsx|docx)$/i;

export type ListingAddress = { kind: "listing"; path: string };
export type WorkbookAddress = { kind: "workbook"; path: string };
export type SheetAddress = {
	kind: "sheet";
	path: string;
	sheet: string;
};
export type DocumentAddress = { kind: "document"; path: string };
export type ImageAddress = {
	kind: "image";
	path: string;
	image: string;
};
export type FileAddress = { kind: "file"; path: string };

export type ContentAddress =
	| ListingAddress
	| WorkbookAddress
	| SheetAddress
	| DocumentAddress
	| ImageAddress
	| FileAddress;

function joinPath(segments: readonly string[]): string {
	return segments.map((s) => s.normalize("NFC")).join("/");
}

function badSegment(segments: readonly string[]): boolean {
	return segments.some((s) => s.includes("/") || s.includes("\0"));
}

function sheetAddress(
	segments: readonly string[],
	download: boolean,
): SheetAddress | null {
	for (let index = 0; index < segments.length; index++) {
		const segment = segments[index] ?? "";
		if (!segment.toLowerCase().endsWith(".xlsx")) continue;
		if (segments.length === index + 2) {
			if (download) return null;
			return {
				kind: "sheet",
				path: joinPath(segments.slice(0, index + 1)),
				sheet: segments[index + 1] ?? "",
			};
		}
		if (segments.length > index + 2) return null;
	}
	return null;
}

function imageAddress(segments: readonly string[]): ImageAddress | null {
	if (segments.length < 3 || segments.at(-2) !== "images") return null;
	const document = segments.at(-3) ?? "";
	if (!document.toLowerCase().endsWith(".docx")) return null;
	const image = segments.at(-1) ?? "";
	if (!IMAGE_NAME.test(image)) return null;
	return { kind: "image", path: joinPath(segments.slice(0, -2)), image };
}

/** D-01 URL grammar; unimplemented kinds still 404 at the route layer. */
export function parseContentAddress(
	segments: readonly string[],
	trailingSlash: boolean,
	download: boolean,
): ContentAddress | null {
	if (badSegment(segments)) return null;
	if (segments.length === 0) {
		return trailingSlash ? { kind: "listing", path: "" } : null;
	}

	const path = joinPath(segments);
	if (segments.length >= 3 && segments.at(-2) === "images") {
		const document = segments.at(-3) ?? "";
		if (document.toLowerCase().endsWith(".docx")) {
			const parsed = imageAddress(segments);
			return parsed;
		}
	}

	if (download) {
		for (let index = 0; index < segments.length; index++) {
			if ((segments[index] ?? "").toLowerCase().endsWith(".xlsx")) {
				if (segments.length === index + 2) return null;
			}
		}
	}
	const sheet = sheetAddress(segments, download);
	if (sheet !== null) return sheet;

	for (let index = 0; index < segments.length; index++) {
		if ((segments[index] ?? "").toLowerCase().endsWith(".xlsx")) {
			if (segments.length > index + 2) return null;
		}
	}

	if (trailingSlash) return { kind: "listing", path };

	const last = segments.at(-1) ?? "";
	const lower = last.toLowerCase();
	if (lower.endsWith(".xlsx")) {
		return download ? { kind: "file", path } : { kind: "workbook", path };
	}
	if (lower.endsWith(".docx")) {
		return download ? { kind: "file", path } : { kind: "document", path };
	}
	return { kind: "file", path };
}

export function isOfficeFile(segment: string): boolean {
	return OFFICE_EXT.test(segment);
}
