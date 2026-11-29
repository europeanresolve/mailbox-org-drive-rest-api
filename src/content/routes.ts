import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { type KeyStore, requireGrant } from "../auth/api-keys.ts";
import { anonymousRateLimit, originGuard } from "../collections/hardening.ts";
import type { Config, MountPolicy } from "../config/schema.ts";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
import { parseContentAddress } from "./address.ts";
import type { CacheEntry } from "./cache-store.ts";
import { sendDownload } from "./download.ts";
import { cacheControl, ifNoneMatch, responseEtag } from "./etag.ts";
import { sendContentProblem } from "./problem.ts";
import { ContentError, type ContentService } from "./service.ts";

function fileBaseName(path: string): string {
	return path.includes("/") ? (path.split("/").at(-1) ?? path) : path;
}

function reject(reply: FastifyReply, status: number) {
	return reply.status(status).type(PROBLEM_JSON).send(problem(status));
}

function parseRequestPath(
	request: FastifyRequest,
	mountName: string,
): {
	segments: string[];
	trailingSlash: boolean;
	download: boolean;
} | null {
	const pathOnly = request.url.split("?")[0] ?? "";
	const prefix = `/v1/${mountName}`;
	if (!pathOnly.startsWith(prefix)) return null;
	let rest = pathOnly.slice(prefix.length);
	if (rest.startsWith("/")) rest = rest.slice(1);
	let trailingSlash = rest.endsWith("/") && rest.length > 0;
	if (trailingSlash) rest = rest.slice(0, -1);
	else if (rest.length === 0 && pathOnly.endsWith("/")) {
		trailingSlash = true;
	}
	const segments: string[] = [];
	if (rest.length > 0) {
		for (const part of rest.split("/")) {
			try {
				segments.push(decodeURIComponent(part));
			} catch {
				return null;
			}
		}
	}
	const download = new URL(request.url, "http://localhost").searchParams.has(
		"download",
	);
	return { segments, trailingSlash, download };
}

function cachedJson(
	request: FastifyRequest,
	reply: FastifyReply,
	validator: string | null,
	representation: string,
	policy: MountPolicy,
	effectiveTtl: number,
	payload: unknown,
) {
	if (validator === null && typeof payload === "object") {
		return reply.type("application/json").send(payload);
	}
	const etag = responseEtag(validator, representation);
	const cc = cacheControl(policy, effectiveTtl);
	if (etag !== undefined) reply.header("etag", etag);
	reply.header("cache-control", cc);
	if (ifNoneMatch(request.headers["if-none-match"], etag)) {
		return reply.status(304).send();
	}
	return reply.type("application/json").send(payload);
}

async function serveListing(
	request: FastifyRequest,
	reply: FastifyReply,
	mountName: string,
	policy: MountPolicy,
	effectiveTtl: number,
	service: ContentService,
	listPath: string,
): Promise<unknown> {
	let entry: CacheEntry;
	try {
		entry = await service.get(mountName, listPath, "listing");
	} catch (error) {
		if (error instanceof ContentError) {
			return sendContentProblem(reply, error);
		}
		throw error;
	}
	return cachedJson(
		request,
		reply,
		entry.validator,
		"listing",
		policy,
		effectiveTtl,
		entry.payload,
	);
}

async function sendPathDownload(
	request: FastifyRequest,
	reply: FastifyReply,
	mountName: string,
	path: string,
	policy: MountPolicy,
	effectiveTtl: number,
	maxDownloadBytes: number,
	service: ContentService,
): Promise<unknown> {
	return sendDownload(reply, request, {
		view: service.mountView(mountName),
		path,
		name: fileBaseName(path),
		policy,
		ttlSeconds: effectiveTtl,
		maxDownloadBytes,
	});
}

async function handleContent(
	request: FastifyRequest,
	reply: FastifyReply,
	mountName: string,
	policy: MountPolicy,
	effectiveTtl: number,
	maxDownloadBytes: number,
	service: ContentService,
): Promise<unknown> {
	const parsed = parseRequestPath(request, mountName);
	if (parsed === null) return reject(reply, 404);
	const address = parseContentAddress(
		parsed.segments,
		parsed.trailingSlash,
		parsed.download,
	);
	if (address === null) return reject(reply, 404);

	if (address.kind === "listing") {
		return serveListing(
			request,
			reply,
			mountName,
			policy,
			effectiveTtl,
			service,
			address.path,
		);
	}

	if (address.kind === "file") {
		try {
			const stat = await service.stat(mountName, address.path);
			if (stat.kind === "dir") {
				return serveListing(
					request,
					reply,
					mountName,
					policy,
					effectiveTtl,
					service,
					address.path,
				);
			}
		} catch (error) {
			if (error instanceof ContentError) {
				return sendContentProblem(reply, error);
			}
			throw error;
		}
		return sendPathDownload(
			request,
			reply,
			mountName,
			address.path,
			policy,
			effectiveTtl,
			maxDownloadBytes,
			service,
		);
	}

	if (address.kind === "image") {
		let entry: CacheEntry;
		try {
			entry = await service.get(mountName, address.path, "document");
		} catch (error) {
			if (error instanceof ContentError) {
				return sendContentProblem(reply, error);
			}
			throw error;
		}
		if (entry.failed) return reject(reply, 404);
		const record = entry.images?.find((row) => row.file === address.image);
		if (record === undefined) return reject(reply, 404);
		const etag = responseEtag(record.sha256, `image:${address.image}`);
		const cc = cacheControl(policy, effectiveTtl);
		if (etag !== undefined) reply.header("etag", etag);
		reply.header("cache-control", cc);
		if (ifNoneMatch(request.headers["if-none-match"], etag)) {
			return reply.status(304).send();
		}
		try {
			const body = await service.readImage(
				mountName,
				address.path,
				address.image,
				maxDownloadBytes,
			);
			return reply
				.header("x-content-type-options", "nosniff")
				.type(record.contentType)
				.send(body);
		} catch (error) {
			if (error instanceof ContentError) {
				return sendContentProblem(reply, error);
			}
			throw error;
		}
	}

	if (
		address.kind !== "workbook" &&
		address.kind !== "sheet" &&
		address.kind !== "document"
	) {
		return reject(reply, 404);
	}
	if (
		(address.kind === "workbook" || address.kind === "document") &&
		parsed.download
	) {
		try {
			const stat = await service.stat(mountName, address.path);
			if (stat.kind === "dir") return reject(reply, 404);
		} catch (error) {
			if (error instanceof ContentError) {
				return sendContentProblem(reply, error);
			}
			throw error;
		}
		return sendPathDownload(
			request,
			reply,
			mountName,
			address.path,
			policy,
			effectiveTtl,
			maxDownloadBytes,
			service,
		);
	}

	const cacheKind = address.kind === "document" ? "document" : "workbook";
	let entry: CacheEntry;
	try {
		entry = await service.get(mountName, address.path, cacheKind);
	} catch (error) {
		if (error instanceof ContentError) {
			return sendContentProblem(reply, error);
		}
		throw error;
	}
	if (entry.failed) {
		return reply
			.status(500)
			.header("cache-control", "no-store")
			.type("application/json")
			.send(entry.payload);
	}
	if (address.kind === "workbook" || address.kind === "document") {
		return cachedJson(
			request,
			reply,
			entry.validator,
			address.kind === "document" ? "markdown" : "workbook",
			policy,
			effectiveTtl,
			entry.payload,
		);
	}
	type SheetItem = {
		name: string;
		rowCount: number;
		items: unknown[];
		error?: string;
	};
	const workbook = entry.payload as {
		items: SheetItem[];
		nextCursor: null;
	};
	const sheet = workbook.items.find((item) => item.name === address.sheet);
	if (sheet === undefined || sheet.error !== undefined) {
		return reject(reply, 404);
	}
	const body = {
		name: sheet.name,
		rowCount: sheet.rowCount,
		items: sheet.items,
		nextCursor: null,
	};
	return cachedJson(
		request,
		reply,
		entry.validator,
		`sheet:${sheet.name}`,
		policy,
		effectiveTtl,
		body,
	);
}

export function registerContentRoutes(
	app: FastifyInstance,
	options: {
		config: Config;
		service: ContentService;
		keyStore: KeyStore;
	},
): void {
	const { config, service, keyStore } = options;
	app.register(rateLimit, { global: false });

	for (const [name, mount] of Object.entries(config.mounts)) {
		const policy = mount.policy;
		if (policy === undefined) continue;
		const effectiveTtl = mount.ttlSeconds ?? config.cache.ttlSeconds;

		app.register(
			async (scope) => {
				scope.addHook("onRequest", originGuard(mount.cors?.origins ?? []));
				await scope.register(cors, {
					origin: [...(mount.cors?.origins ?? [])],
					methods: ["GET", "HEAD", "OPTIONS"],
					allowedHeaders: ["Authorization", "If-None-Match"],
					exposedHeaders: ["ETag", "Retry-After"],
					credentials: false,
					maxAge: 600,
				});
				const guard =
					policy === "apiKey"
						? requireGrant(keyStore, name, "read")
						: anonymousRateLimit(scope, mount.rateLimit);
				const routeOpts = { onRequest: guard };
				const maxDownloadBytes = config.limits.maxDownloadBytes;
				const handler = async (request: FastifyRequest, reply: FastifyReply) =>
					handleContent(
						request,
						reply,
						name,
						policy,
						effectiveTtl,
						maxDownloadBytes,
						service,
					);
				scope.get("/", routeOpts, handler);
				scope.get("/*", routeOpts, handler);
			},
			{ prefix: `/v1/${name}` },
		);
	}
}
