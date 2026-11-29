import type { Config } from "../config/schema.ts";
import type { DriveState } from "../http/health.ts";
import type { StatEntry } from "../storage/adapter.ts";
import { StorageError } from "../storage/errors.ts";
import type { ReadableMount, WritableMount } from "../storage/mount-view.ts";
import {
	type CacheEntry,
	type CacheKind,
	type ContentCacheStore,
	cacheId,
} from "./cache-store.ts";
import type { DocumentImagesTarget } from "./docx-read.ts";
import {
	createImageSink,
	documentImageUrlBase,
	type ImageSink,
} from "./images.ts";
import { type ListingItem, listingItem, listingValidator } from "./listing.ts";
import {
	CONTENT_FORMAT_VERSION,
	MAX_CACHE_PAYLOAD_BYTES,
	parseContent,
} from "./parse.ts";
import { SingleFlight } from "./single-flight.ts";
import { storageUnreachableForStale } from "./unreachable.ts";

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

export type ContentGetOptions = { force?: boolean; stat?: StatEntry };

type SheetSummary = { name: string; rowCount: number; error?: string };

export class ContentService {
	readonly #store: ContentCacheStore;
	readonly #views: ReadonlyMap<string, ReadableMount | WritableMount>;
	readonly #ttlSeconds: ReadonlyMap<string, number>;
	readonly #limits: Config["limits"];
	readonly #driveState: () => DriveState;
	readonly #now: () => number;
	readonly #log: { warn: (fields: object, msg: string) => void };
	readonly #images: WritableMount | undefined;
	readonly #refreshFlight = new SingleFlight<CacheEntry>();

	constructor(options: {
		store: ContentCacheStore;
		views: ReadonlyMap<string, ReadableMount | WritableMount>;
		ttlSeconds: ReadonlyMap<string, number>;
		limits: Config["limits"];
		driveState: () => DriveState;
		now?: () => number;
		log: { warn: (fields: object, msg: string) => void };
		images?: WritableMount;
	}) {
		this.#store = options.store;
		this.#views = options.views;
		this.#ttlSeconds = options.ttlSeconds;
		this.#limits = options.limits;
		this.#driveState = options.driveState;
		this.#now = options.now ?? (() => Date.now());
		this.#log = options.log;
		this.#images = options.images;
	}

	mountView(mount: string): ReadableMount | WritableMount {
		const view = this.#views.get(mount);
		if (view === undefined) throw new ContentError("not-found");
		return view;
	}

	async readImage(
		mount: string,
		docPath: string,
		file: string,
		maxBytes: number,
	): Promise<Buffer> {
		const view = this.#images;
		if (view === undefined) throw new ContentError("not-found");
		const rel = `${mount}/${docPath}.images/${file}`;
		try {
			return await view.read(rel, { maxBytes });
		} catch (error) {
			if (error instanceof StorageError) {
				if (error.kind === "not-found" || error.kind === "invalid-path") {
					throw new ContentError("not-found");
				}
				if (error.kind === "too-large") {
					throw new ContentError("upstream");
				}
				throw mapStorageError(error);
			}
			throw error;
		}
	}

	async stat(mount: string, path: string): Promise<StatEntry> {
		const view = this.#views.get(mount);
		if (view === undefined) throw new ContentError("not-found");
		try {
			return await view.stat(path);
		} catch (error) {
			if (error instanceof StorageError) {
				if (error.kind === "not-found" || error.kind === "invalid-path") {
					throw new ContentError("not-found");
				}
				throw mapStorageError(error);
			}
			throw error;
		}
	}

	async get(
		mount: string,
		path: string,
		kind: CacheKind,
		options?: ContentGetOptions,
	): Promise<CacheEntry> {
		const force = options?.force === true;
		const statOverride = options?.stat;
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
			const staleStat =
				statOverride !== undefined &&
				existing.validator !== null &&
				statOverride.etag !== existing.validator;
			if (!staleStat) {
				return existing;
			}
		}
		if (!force && this.#driveState() === "unavailable" && existing !== null) {
			return existing;
		}
		return this.#refreshFlight.run(id, () =>
			this.#refresh(
				mount,
				path,
				kind,
				id,
				existing,
				nowMs,
				force,
				view,
				options,
			),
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
		options?: ContentGetOptions,
	): Promise<CacheEntry> {
		if (kind === "listing") {
			return this.#refreshListing(
				mount,
				path,
				id,
				existing,
				nowMs,
				force,
				view,
			);
		}
		try {
			const stat = options?.stat ?? (await view.stat(path));
			if (stat.kind === "dir" && (kind === "workbook" || kind === "document")) {
				throw new ContentError("not-found");
			}
			if (
				!force &&
				existing !== null &&
				existing.validator !== null &&
				existing.validator === stat.etag &&
				existing.version === CONTENT_FORMAT_VERSION &&
				existing.incomplete !== true
			) {
				const checkedAt = new Date(nowMs);
				await this.#store.touch(id, checkedAt);
				return { ...existing, checkedAt };
			}
			const fileName = path.includes("/")
				? (path.split("/").at(-1) ?? path)
				: path;
			let imageSink: ImageSink | undefined;
			let documentImages: DocumentImagesTarget | undefined;
			if (kind === "document" && this.#images !== undefined) {
				const folder = `${mount}/${path}.images`;
				imageSink = await createImageSink(
					this.#images,
					folder,
					existing?.images ?? [],
					this.#log,
				);
				documentImages = {
					urlBase: documentImageUrlBase(mount, path),
					sink: imageSink,
				};
			}
			const parsed = await parseContent(
				kind === "document" ? "document" : "workbook",
				fileName,
				(max) => view.read(path, { maxBytes: max }),
				this.#limits,
				MAX_CACHE_PAYLOAD_BYTES,
				documentImages,
			);
			let images: CacheEntry["images"];
			let incomplete: boolean | undefined;
			if (imageSink !== undefined) {
				if (parsed.failed) {
					images = existing?.images;
					incomplete = existing?.incomplete;
				} else {
					const finished = await imageSink.finish();
					images = finished.images;
					incomplete = finished.incomplete;
				}
			}
			const entry: CacheEntry = {
				kind,
				mount,
				path,
				validator: stat.etag,
				version: CONTENT_FORMAT_VERSION,
				checkedAt: new Date(nowMs),
				failed: parsed.failed,
				payload: parsed.payload,
				...(images === undefined ? {} : { images }),
				...(incomplete === undefined ? {} : { incomplete }),
			};
			await this.#store.put({ ...entry, id });
			return entry;
		} catch (error) {
			return this.#handleRefreshError(error, mount, path, existing, force);
		}
	}

	async #refreshListing(
		mount: string,
		path: string,
		id: string,
		existing: CacheEntry | null,
		nowMs: number,
		force: boolean,
		view: ReadableMount | WritableMount,
	): Promise<CacheEntry> {
		try {
			const children = await view.list(path);
			const validator = listingValidator(children);
			if (
				!force &&
				existing !== null &&
				existing.validator === validator &&
				existing.version === CONTENT_FORMAT_VERSION
			) {
				const checkedAt = new Date(nowMs);
				await this.#store.touch(id, checkedAt);
				return { ...existing, checkedAt };
			}
			const items: ListingItem[] = [];
			for (const child of children) {
				let item = listingItem(child);
				if (item.error !== undefined) {
					items.push(item);
					continue;
				}
				if (item.extension === "xlsx") {
					const childPath =
						path.length === 0 ? child.name : `${path}/${child.name}`;
					try {
						const wb = await this.get(mount, childPath, "workbook", {
							stat: child,
						});
						item = this.#listingItemWithWorkbook(item, wb);
					} catch (error) {
						if (error instanceof ContentError && error.kind === "not-found") {
							items.push(item);
							continue;
						}
						throw error;
					}
				}
				items.push(item);
			}
			const entry: CacheEntry = {
				kind: "listing",
				mount,
				path,
				validator,
				version: CONTENT_FORMAT_VERSION,
				checkedAt: new Date(nowMs),
				failed: false,
				payload: { items, nextCursor: null },
			};
			await this.#store.put({ ...entry, id });
			return entry;
		} catch (error) {
			return this.#handleRefreshError(error, mount, path, existing, force);
		}
	}

	#listingItemWithWorkbook(item: ListingItem, wb: CacheEntry): ListingItem {
		if (wb.failed) {
			const payload = wb.payload as {
				items: { error?: string }[];
			};
			const error = payload.items.find((row) => row.error !== undefined)?.error;
			if (error !== undefined) {
				return { ...item, error };
			}
		}
		const payload = wb.payload as { items: SheetSummary[] };
		const sheets = payload.items
			.filter((sheet) => sheet.error === undefined)
			.map((sheet) => ({
				name: sheet.name,
				rowCount: sheet.rowCount,
			}));
		return { ...item, sheets };
	}

	#handleRefreshError(
		error: unknown,
		mount: string,
		path: string,
		existing: CacheEntry | null,
		force: boolean,
	): Promise<CacheEntry> {
		if (error instanceof ContentError) {
			return Promise.reject(error);
		}
		if (error instanceof StorageError) {
			if (error.kind === "not-found") {
				return this.#store.removePath(mount, path).then(() => {
					throw new ContentError("not-found");
				});
			}
			if (!force && storageUnreachableForStale(error) && existing !== null) {
				return Promise.resolve(existing);
			}
			this.#log.warn(
				{ mount, err: { kind: error.kind } },
				"content refresh failed",
			);
			return Promise.reject(mapStorageError(error));
		}
		this.#log.warn(
			{ mount, err: { type: (error as Error).constructor.name } },
			"content error",
		);
		return Promise.reject(new ContentError("upstream"));
	}
}
