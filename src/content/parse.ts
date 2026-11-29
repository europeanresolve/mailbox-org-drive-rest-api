import type { Config } from "../config/schema.ts";
import { type ParsedContent, readWorkbook } from "./xlsx-read.ts";

export const CONTENT_FORMAT_VERSION = 1;

export type { ParsedContent };

export async function parseContent(
	kind: "workbook",
	name: string,
	read: (maxBytes: number) => Promise<Buffer>,
	limits: Config["limits"],
): Promise<ParsedContent> {
	const buffer = await read(limits.maxFileBytes);
	if (kind === "workbook") {
		return readWorkbook(name, buffer);
	}
	return {
		failed: true,
		payload: {
			items: [{ name, error: "unsupported content kind" }],
			nextCursor: null,
		},
	};
}
