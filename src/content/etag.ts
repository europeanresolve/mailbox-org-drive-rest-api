import { createHash } from "node:crypto";
import type { MountPolicy } from "../config/schema.ts";
import { CONTENT_FORMAT_VERSION } from "./parse.ts";

export function responseEtag(
	validator: string | null,
	representation: string,
): string | undefined {
	if (validator === null) return undefined;
	const hash = createHash("sha256")
		.update(
			[String(CONTENT_FORMAT_VERSION), representation, validator].join("\0"),
		)
		.digest("hex")
		.slice(0, 32);
	return `"${hash}"`;
}

export function ifNoneMatch(
	header: string | undefined,
	etag: string | undefined,
): boolean {
	if (etag === undefined || header === undefined) return false;
	const trimmed = header.trim();
	if (trimmed === "") return false;
	if (trimmed === "*") return true;
	const tag = etag.startsWith("W/") ? etag.slice(2) : etag;
	for (const entry of trimmed.split(",")) {
		let candidate = entry.trim();
		if (candidate.startsWith("W/")) candidate = candidate.slice(2);
		if (candidate === tag) return true;
	}
	return false;
}

export function cacheControl(policy: MountPolicy, ttlSeconds: number): string {
	if (policy === "apiKey") return "private, no-cache";
	return `public, max-age=${ttlSeconds}`;
}
