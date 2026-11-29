import { BSON } from "mongodb";
import type { Config } from "../config/schema.ts";
import { StorageError } from "../storage/errors.ts";
import { type DocumentImagesTarget, readDocument } from "./docx-read.ts";
import { type ParsedContent, readWorkbook } from "./xlsx-read.ts";
import { inspectZip } from "./zip-limits.ts";

export const CONTENT_FORMAT_VERSION = 1;
export const MAX_CACHE_PAYLOAD_BYTES = 16 * 1024 * 1024 - 65_536;

export type { ParsedContent };

function workbookFailure(name: string, error: string): ParsedContent {
	return {
		failed: true,
		payload: {
			items: [{ name, error }],
			nextCursor: null,
		},
	};
}

function documentFailure(name: string, error: string): ParsedContent {
	return {
		failed: true,
		payload: { name, error },
	};
}

function limitFailure(
	kind: "workbook" | "document",
	name: string,
	message: string,
): ParsedContent {
	if (kind === "document") return documentFailure(name, message);
	return workbookFailure(name, message);
}

export async function parseContent(
	kind: "workbook" | "document",
	name: string,
	read: (maxBytes: number) => Promise<Buffer>,
	limits: Config["limits"],
	maxPayloadBytes: number = MAX_CACHE_PAYLOAD_BYTES,
	documentImages?: DocumentImagesTarget,
): Promise<ParsedContent> {
	let buffer: Buffer;
	try {
		buffer = await read(limits.maxFileBytes);
	} catch (error) {
		if (error instanceof StorageError && error.kind === "too-large") {
			return limitFailure(
				kind,
				name,
				`file exceeds maxFileBytes (${limits.maxFileBytes} bytes)`,
			);
		}
		throw error;
	}

	const zipVerdict = inspectZip(buffer, limits);
	if (!zipVerdict.ok) {
		if (zipVerdict.limit) {
			return limitFailure(kind, name, zipVerdict.message);
		}
	}

	let parsed: ParsedContent;
	if (kind === "workbook") {
		parsed = await readWorkbook(name, buffer);
	} else if (kind === "document") {
		parsed = await readDocument(name, buffer, documentImages);
	} else {
		return workbookFailure(name, "unsupported content kind");
	}

	if (parsed.failed) return parsed;

	if (
		BSON.calculateObjectSize(parsed.payload as Record<string, unknown>) >
		maxPayloadBytes
	) {
		return limitFailure(
			kind,
			name,
			"parsed content exceeds the cache document limit",
		);
	}

	return parsed;
}
