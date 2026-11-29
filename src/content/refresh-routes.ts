import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { type KeyStore, requireGrant } from "../auth/api-keys.ts";
import { type Config, MOUNT_NAME_PATTERN } from "../config/schema.ts";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
import { parseContentAddress } from "./address.ts";
import type { CacheEntry, CacheKind } from "./cache-store.ts";
import { responseEtag } from "./etag.ts";
import { sendContentProblem } from "./problem.ts";
import { ContentError, type ContentService } from "./service.ts";

function parseRefreshPath(rawPath: string): {
	segments: string[];
	trailingSlash: boolean;
} {
	let rest = rawPath;
	const trailingSlash = rest.endsWith("/") && rest.length > 0;
	if (trailingSlash) rest = rest.slice(0, -1);
	const segments = rest === "" ? [] : rest.split("/");
	return { segments, trailingSlash };
}

type SheetItem = {
	name: string;
	rowCount: number;
	items: unknown[];
	error?: string;
};

export function registerCacheRoutes(
	app: FastifyInstance,
	options: {
		config: Config;
		service: ContentService;
		keyStore: KeyStore;
	},
): void {
	const served = new Set(
		Object.entries(options.config.mounts)
			.filter(([, mount]) => mount.policy !== undefined)
			.map(([name]) => name),
	);

	app.post(
		"/cache/refresh",
		{
			onRequest: requireGrant(options.keyStore, "cache", "refresh"),
		},
		async (request: FastifyRequest, reply: FastifyReply) => {
			const raw = request.body;
			if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
				return reply.status(400).type(PROBLEM_JSON).send(problem(400));
			}
			const keys = Object.keys(raw);
			if (
				keys.length !== 2 ||
				!keys.includes("mount") ||
				!keys.includes("path") ||
				keys.some((key) => key !== "mount" && key !== "path")
			) {
				return reply.status(400).type(PROBLEM_JSON).send(problem(400));
			}
			const body = raw as { mount?: unknown; path?: unknown };
			if (typeof body.mount !== "string" || typeof body.path !== "string") {
				return reply.status(400).type(PROBLEM_JSON).send(problem(400));
			}
			if (
				body.path.length > 1024 ||
				!new RegExp(MOUNT_NAME_PATTERN).test(body.mount)
			) {
				return reply.status(400).type(PROBLEM_JSON).send(problem(400));
			}
			if (!served.has(body.mount)) {
				return reply.status(404).type(PROBLEM_JSON).send(problem(404));
			}
			const parsed = parseRefreshPath(body.path);
			const address = parseContentAddress(
				parsed.segments,
				parsed.trailingSlash,
				false,
			);
			if (
				address === null ||
				address.kind === "file" ||
				address.kind === "image"
			) {
				return reply
					.status(400)
					.type(PROBLEM_JSON)
					.send(problem(400, [{ keyword: "kind", pointer: "/path" }]));
			}
			let cacheKind: CacheKind;
			let servicePath: string;
			let responseKind: "workbook" | "sheet" | "document" | "listing";
			let representation: string;
			if (address.kind === "sheet") {
				cacheKind = "workbook";
				servicePath = address.path;
				responseKind = "sheet";
				representation = `sheet:${address.sheet}`;
			} else if (address.kind === "workbook") {
				cacheKind = "workbook";
				servicePath = address.path;
				responseKind = "workbook";
				representation = "workbook";
			} else if (address.kind === "document") {
				cacheKind = "document";
				servicePath = address.path;
				responseKind = "document";
				representation = "markdown";
			} else {
				cacheKind = "listing";
				servicePath = address.path;
				responseKind = "listing";
				representation = "listing";
			}
			let entry: CacheEntry;
			try {
				entry = await options.service.get(body.mount, servicePath, cacheKind, {
					force: true,
				});
			} catch (error) {
				if (error instanceof ContentError) {
					return sendContentProblem(reply, error);
				}
				throw error;
			}
			if (address.kind === "sheet") {
				const workbook = entry.payload as {
					items: SheetItem[];
					nextCursor: null;
				};
				const sheet = workbook.items.find(
					(item) => item.name === address.sheet,
				);
				if (sheet === undefined || sheet.error !== undefined) {
					return reply.status(404).type(PROBLEM_JSON).send(problem(404));
				}
			}
			if (entry.failed) {
				return reply
					.status(500)
					.header("cache-control", "no-store")
					.type("application/json")
					.send(entry.payload);
			}
			const etag = responseEtag(entry.validator, representation);
			return reply.status(200).header("cache-control", "no-store").send({
				status: "refreshed",
				kind: responseKind,
				etag,
			});
		},
	);
}
