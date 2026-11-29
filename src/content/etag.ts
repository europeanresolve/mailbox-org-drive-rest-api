import { createHash } from "node:crypto";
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
	return header === etag;
}

export function cacheControl(ttlSeconds: number): string {
	return `public, max-age=${ttlSeconds}`;
}
