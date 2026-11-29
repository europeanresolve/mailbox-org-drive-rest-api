import type { FastifyReply, FastifyRequest } from "fastify";
import type { MountPolicy } from "../config/schema.ts";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
import type { StatEntry } from "../storage/adapter.ts";
import { StorageError } from "../storage/errors.ts";
import type { ReadableMount, WritableMount } from "../storage/mount-view.ts";
import { cacheControl, ifNoneMatch, responseEtag } from "./etag.ts";

function asciiFallback(name: string): string {
	let out = "";
	for (const ch of name) {
		const cp = ch.codePointAt(0) ?? 0;
		if (ch === "\r" || ch === "\n") {
			out += "_";
		} else if (cp >= 0x20 && cp <= 0x7e && ch !== '"' && ch !== "\\") {
			out += ch;
		} else {
			out += "_";
		}
	}
	return out;
}

function rfc5987Encode(name: string): string {
	return encodeURIComponent(name).replace(/[!'()*]/g, (ch) => {
		const cp = ch.codePointAt(0) ?? 0;
		return `%${cp.toString(16).toUpperCase()}`;
	});
}

export function contentDisposition(name: string): string {
	const fallback = asciiFallback(name);
	const encoded = rfc5987Encode(name);
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function sendStorageProblem(
	reply: FastifyReply,
	error: StorageError,
): FastifyReply {
	switch (error.kind) {
		case "not-found":
		case "invalid-path":
			return reply.status(404).type(PROBLEM_JSON).send(problem(404));
		case "unavailable":
		case "rate-limited":
			return reply.status(503).type(PROBLEM_JSON).send(problem(503));
		default:
			return reply.status(502).type(PROBLEM_JSON).send(problem(502));
	}
}

function tooLargeEnvelope(name: string, maxDownloadBytes: number): unknown {
	return {
		name,
		error: `file exceeds maxDownloadBytes (${maxDownloadBytes} bytes)`,
	};
}

export async function sendDownload(
	reply: FastifyReply,
	request: FastifyRequest,
	options: {
		view: ReadableMount | WritableMount;
		path: string;
		name: string;
		policy: MountPolicy;
		ttlSeconds: number;
		maxDownloadBytes: number;
	},
): Promise<FastifyReply> {
	const { view, path, name, policy, ttlSeconds, maxDownloadBytes } = options;
	let stat: StatEntry;
	try {
		stat = await view.stat(path);
	} catch (error) {
		if (error instanceof StorageError) {
			return sendStorageProblem(reply, error);
		}
		throw error;
	}
	if (stat.kind === "dir") {
		return reply.status(404).type(PROBLEM_JSON).send(problem(404));
	}

	const etag =
		stat.etag === null ? undefined : responseEtag(stat.etag, "download");
	const cc = cacheControl(policy, ttlSeconds);
	if (etag !== undefined) reply.header("etag", etag);
	reply.header("cache-control", cc);
	if (ifNoneMatch(request.headers["if-none-match"], etag)) {
		return reply.status(304).send();
	}

	if (stat.size > maxDownloadBytes) {
		return reply
			.status(500)
			.header("cache-control", "no-store")
			.type("application/json")
			.send(tooLargeEnvelope(name, maxDownloadBytes));
	}

	let body: Buffer;
	try {
		body = await view.read(path, { maxBytes: maxDownloadBytes });
	} catch (error) {
		if (error instanceof StorageError) {
			if (error.kind === "too-large") {
				return reply
					.status(500)
					.header("cache-control", "no-store")
					.type("application/json")
					.send(tooLargeEnvelope(name, maxDownloadBytes));
			}
			return sendStorageProblem(reply, error);
		}
		throw error;
	}

	return reply
		.header("content-type", "application/octet-stream")
		.header("content-disposition", contentDisposition(name))
		.header("x-content-type-options", "nosniff")
		.send(body);
}
