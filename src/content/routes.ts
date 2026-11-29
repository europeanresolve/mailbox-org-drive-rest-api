import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { KeyStore } from "../auth/api-keys.ts";
import { anonymousRateLimit, originGuard } from "../collections/hardening.ts";
import type { Config } from "../config/schema.ts";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
import { parseContentAddress } from "./address.ts";
import type { CacheEntry } from "./cache-store.ts";
import { cacheControl, ifNoneMatch, responseEtag } from "./etag.ts";
import { ContentError, type ContentService } from "./service.ts";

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
	const trailingSlash = rest.endsWith("/") && rest.length > 0;
	if (trailingSlash) rest = rest.slice(0, -1);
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

async function handleContent(
	request: FastifyRequest,
	reply: FastifyReply,
	mountName: string,
	effectiveTtl: number,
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
	let entry: CacheEntry;
	try {
		entry = await service.get(mountName, address.path, address.kind);
	} catch (error) {
		if (error instanceof ContentError) {
			if (error.kind === "not-found") return reject(reply, 404);
			if (error.kind === "unavailable") return reject(reply, 503);
			return reject(reply, 502);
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
	const etag = responseEtag(entry.validator, "workbook");
	const cc = cacheControl(effectiveTtl);
	if (etag !== undefined) reply.header("etag", etag);
	reply.header("cache-control", cc);
	const inm = request.headers["if-none-match"];
	if (ifNoneMatch(inm, etag)) {
		return reply.status(304).send();
	}
	return reply.type("application/json").send(entry.payload);
}

export function registerContentRoutes(
	app: FastifyInstance,
	options: {
		config: Config;
		service: ContentService;
		keyStore: KeyStore;
	},
): void {
	const { config, service } = options;
	app.register(rateLimit, { global: false });

	for (const [name, mount] of Object.entries(config.mounts)) {
		if (mount.policy !== "anonymous") continue;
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
				const limited = anonymousRateLimit(scope, mount.rateLimit);
				const routeOpts = { onRequest: limited };
				const handler = async (request: FastifyRequest, reply: FastifyReply) =>
					handleContent(request, reply, name, effectiveTtl, service);
				scope.get("/", routeOpts, handler);
				scope.get("/*", routeOpts, handler);
			},
			{ prefix: `/v1/${name}` },
		);
	}
}
