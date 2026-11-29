import type { Db } from "mongodb";
import type { ImageRecord } from "./images.ts";

export type CacheKind = "listing" | "workbook" | "document";

export type CacheEntry = {
	readonly kind: CacheKind;
	readonly mount: string;
	readonly path: string;
	readonly validator: string | null;
	readonly version: number;
	checkedAt: Date;
	readonly failed: boolean;
	readonly payload: unknown;
	readonly images?: readonly ImageRecord[];
	readonly incomplete?: boolean;
};

const COLLECTION = "content_cache";

type CacheDoc = CacheEntry & { _id: string };

export function cacheId(kind: CacheKind, mount: string, path: string): string {
	return `${kind}:${mount}:${path}`;
}

export class ContentCacheStore {
	readonly #db: Db;

	constructor(db: Db) {
		this.#db = db;
	}

	async get(id: string): Promise<CacheEntry | null> {
		const doc = await this.#db
			.collection<CacheDoc>(COLLECTION)
			.findOne({ _id: id });
		if (doc === null) return null;
		const { _id: _ignored, ...entry } = doc;
		return entry;
	}

	async put(entry: CacheEntry & { id: string }): Promise<void> {
		const { id, ...rest } = entry;
		const doc: CacheDoc = { _id: id, ...rest };
		await this.#db
			.collection<CacheDoc>(COLLECTION)
			.replaceOne({ _id: id }, doc, { upsert: true });
	}

	async touch(id: string, checkedAt: Date): Promise<void> {
		await this.#db
			.collection<{ _id: string; checkedAt: Date }>(COLLECTION)
			.updateOne({ _id: id }, { $set: { checkedAt } });
	}

	async removePath(mount: string, path: string): Promise<void> {
		await this.#db.collection(COLLECTION).deleteMany({ mount, path });
	}
}
