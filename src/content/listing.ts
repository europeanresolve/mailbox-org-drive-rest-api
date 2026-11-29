import { createHash } from "node:crypto";
import type { StatEntry } from "../storage/adapter.ts";

export const NFC_ERROR =
	"name is not in Unicode NFC form; this API cannot read it";

export function extensionOf(name: string): string | null {
	const dot = name.lastIndexOf(".");
	if (dot <= 0) return null;
	return name.slice(dot + 1).toLowerCase();
}

export type ListingItem = {
	name: string;
	type: "file" | "folder";
	extension: string | null;
	size: number;
	etag: string | null;
	sheets?: { name: string; rowCount: number }[];
	error?: string;
};

export function listingItem(child: StatEntry): ListingItem {
	const type = child.kind === "dir" ? "folder" : "file";
	const item: ListingItem = {
		name: child.name,
		type,
		extension: type === "folder" ? null : extensionOf(child.name),
		size: child.size,
		etag: child.etag,
	};
	if (child.name !== child.name.normalize("NFC")) {
		item.error = NFC_ERROR;
	}
	return item;
}

export function listingValidator(children: readonly StatEntry[]): string {
	const body = children
		.map((child) =>
			[child.name, child.kind, String(child.size), child.etag ?? ""].join("\0"),
		)
		.join("\n");
	return createHash("sha256").update(body).digest("hex");
}
