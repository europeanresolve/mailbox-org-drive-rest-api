import type { Config } from "../config/schema.ts";
import type { DriveState } from "../http/health.ts";
import { StorageError } from "../storage/errors.ts";
import type { ReadableMount, WritableMount } from "../storage/mount-view.ts";
import {
	type CacheEntry,
	type CacheKind,
	type ContentCacheStore,
	cacheId,
} from "./cache-store.ts";
import { CONTENT_FORMAT_VERSION, parseContent } from "./parse.ts";
import { SingleFlight } from "./single-flight.ts";
import {
	driveUnreachableForStale,
	storageUnreachableForStale,
} from "./unreachable.ts";

export type ContentErrorKind = "not-found" | "unavailable" | "upstream";

export class ContentError extends Error {
	readonly kind: ContentErrorKind;

	constructor(kind: ContentErrorKind) {
		super(`content: ${kind}`);
		this.name = "ContentError";
		this.kind = kind;
	}
}

function mapStorageError(error: StorageError): ContentError {
	switch (error.kind) {
		case "not-found":
		case "invalid-path":
			return new ContentError("not-found");
		case "unavailable":
		case "rate-limited":
			return new ContentError("unavailable");
		default:
			return new ContentError("upstream");
	}
}

export type ContentGetOptions = { force?: boolean };

export class ContentService {
	readonly #store: ContentCacheStore;
	readonly #views: ReadonlyMap<string, ReadableMount | WritableMount>;
	readonly #ttlSeconds: ReadonlyMap<string, number>;
	readonly #limits: Config["limits"];
	readonly #driveState: () => DriveState;
	readonly #now: () => number;
	readonly #log: { warn: (fields: object, msg: string) => void };
	readonly #refreshFlight = new SingleFlight<CacheEntry>();

	constructor(options: {
		store: ContentCacheStore;
		views: ReadonlyMap<string, ReadableMount | WritableMount>;
		ttlSeconds: ReadonlyMap<string, number>;
		limits: Config["limits"];
		driveState: () => DriveState;
		now?: () => number;
		log: { warn: (fields: object, msg: string) => void };
	}) {
		this.#store = options.store;
		this.#views = options.views;
		this.#ttlSeconds = options.ttlSeconds;
		this.#limits = options.limits;
		this.#driveState = options.driveState;
		this.#now = options.now ?? (() => Date.now());
		this.#log = options.log;
	}

	async get(
		mount: string,
		path: string,
		kind: CacheKind,
		options?: ContentGetOptions,
	): Promise<CacheEntry> {
		const force = options?.force === true;
		const view = this.#views.get(mount);
		if (view === undefined) throw new ContentError("not-found");
		const ttl = this.#ttlSeconds.get(mount) ?? 300;
		const id = cacheId(kind, mount, path);
		const existing = await this.#store.get(id);
		const nowMs = this.#now();
		if (
			!force &&
			existing !== null &&
			existing.version === CONTENT_FORMAT_VERSION &&
			nowMs - existing.checkedAt.getTime() < ttl * 1000
		) {
			return existing;
		}
		if (
			!force &&
			driveUnreachableForStale(this.#driveState) &&
			existing !== null
		) {
			return existing;
		}
		return this.#refreshFlight.run(id, () =>
			this.#refresh(mount, path, kind, id, existing, nowMs, force, view),
		);
	}

	async #refresh(
		mount: string,
		path: string,
		kind: CacheKind,
		id: string,
		existing: CacheEntry | null,
		nowMs: number,
		force: boolean,
		view: ReadableMount | WritableMount,
	): Promise<CacheEntry> {
		try {
			const stat = await view.stat(path);
			if (stat.kind === "dir" && (kind === "workbook" || kind === "document")) {
				throw new ContentError("not-found");
			}
			if (
				!force &&
				existing !== null &&
				existing.validator !== null &&
				existing.validator === stat.etag &&
				existing.version === CONTENT_FORMAT_VERSION
			) {
				const checkedAt = new Date(nowMs);
				await this.#store.touch(id, checkedAt);
				return { ...existing, checkedAt };
			}
			const fileName = path.includes("/")
				? (path.split("/").at(-1) ?? path)
				: path;
			const parsed = await parseContent(
				kind === "workbook" ? "workbook" : "workbook",
				fileName,
				(max) => view.read(path, { maxBytes: max }),
				this.#limits,
			);
			const entry: CacheEntry = {
				kind,
				mount,
				path,
				validator: stat.etag,
				version: CONTENT_FORMAT_VERSION,
				checkedAt: new Date(nowMs),
				failed: parsed.failed,
				payload: parsed.payload,
			};
			await this.#store.put({ ...entry, id });
			return entry;
		} catch (error) {
			if (error instanceof ContentError) throw error;
			if (error instanceof StorageError) {
				if (error.kind === "not-found") {
					await this.#store.removePath(mount, path);
					throw new ContentError("not-found");
				}
				if (!force && storageUnreachableForStale(error) && existing !== null) {
					return existing;
				}
				this.#log.warn(
					{ mount, err: { kind: error.kind } },
					"content refresh failed",
				);
				throw mapStorageError(error);
			}
			this.#log.warn(
				{ mount, err: { type: (error as Error).constructor.name } },
				"content error",
			);
			throw new ContentError("upstream");
		}
	}
}
