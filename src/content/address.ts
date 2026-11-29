export type WorkbookAddress = { kind: "workbook"; path: string };

export type ContentAddress = WorkbookAddress;

/** Tracer scope: workbooks only; plan 04-02 adds other kinds. */
export function parseContentAddress(
	segments: readonly string[],
	_trailingSlash: boolean,
	download: boolean,
): ContentAddress | null {
	for (const segment of segments) {
		if (segment.includes("/") || segment.includes("\0")) return null;
	}
	if (segments.length === 0) return null;
	const last = segments.at(-1) ?? "";
	if (download) return null;
	if (!last.toLowerCase().endsWith(".xlsx")) return null;
	const path = segments.map((s) => s.normalize("NFC")).join("/");
	return { kind: "workbook", path };
}
