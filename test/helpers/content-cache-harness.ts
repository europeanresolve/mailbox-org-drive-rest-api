import type { Db } from "mongodb";
import { MongoClient } from "mongodb";
import { inject } from "vitest";
import type { Config } from "../../src/config/schema.ts";
import { ContentCacheStore } from "../../src/content/cache-store.ts";
import { ContentError, ContentService } from "../../src/content/service.ts";
import type { DriveState } from "../../src/http/health.ts";
import type {
	ReadOptions,
	StatEntry,
	StorageAdapter,
} from "../../src/storage/adapter.ts";
import type { StorageError } from "../../src/storage/errors.ts";
import { MemoryAdapter } from "../../src/storage/memory-adapter.ts";
import { openMount } from "../../src/storage/mount-view.ts";
import type { ResolvedPath } from "../../src/storage/mounts.ts";
import { buildMounts } from "../../src/storage/mounts.ts";
import { STACK } from "../integration/global-setup.ts";
import { xlsxBytes } from "./content-fixtures.ts";

export class InstrumentedAdapter implements StorageAdapter {
	readonly #inner = new MemoryAdapter();
	statCalls = 0;
	readCalls = 0;
	statReject: StorageError | undefined;
	#statGate: Promise<void> = Promise.resolve();
	#releaseStat: (() => void) | undefined;

	holdNextStat(): void {
		this.#statGate = new Promise<void>((resolve) => {
			this.#releaseStat = resolve;
		});
	}

	releaseStat(): void {
		this.#releaseStat?.();
		this.#statGate = Promise.resolve();
		this.#releaseStat = undefined;
	}

	async stat(p: ResolvedPath): Promise<StatEntry> {
		this.statCalls++;
		await this.#statGate;
		if (this.statReject !== undefined) throw this.statReject;
		return this.#inner.stat(p);
	}

	async list(p: ResolvedPath): Promise<StatEntry[]> {
		return this.#inner.list(p);
	}

	async read(p: ResolvedPath, opts?: ReadOptions): Promise<Buffer> {
		this.readCalls++;
		return this.#inner.read(p, opts);
	}

	async write(p: ResolvedPath, body: Buffer): Promise<StatEntry> {
		return this.#inner.write(p, body);
	}

	async mkdir(p: ResolvedPath): Promise<void> {
		return this.#inner.mkdir(p);
	}

	async move(
		from: ResolvedPath,
		to: ResolvedPath,
		opts: { overwrite: boolean },
	): Promise<void> {
		return this.#inner.move(from, to, opts);
	}

	async delete(p: ResolvedPath): Promise<void> {
		return this.#inner.delete(p);
	}
}

let harnessCounter = 0;

export type CacheHarness = {
	service: ContentService;
	adapter: InstrumentedAdapter;
	db: Db;
	mongo: MongoClient;
	nowMs: number;
	bumpNow: (ms: number) => void;
	driveState: { value: DriveState; set: (s: DriveState) => void };
	seedWorkbook: (
		path: string,
		rows?: unknown[][],
	) => Promise<{ etag: string | null }>;
	replaceWorkbook: (path: string, bytes: Buffer) => Promise<void>;
	close: () => Promise<void>;
};

export async function cacheHarness(
	ttlSeconds = 60,
	limitsOverride?: Partial<Config["limits"]>,
): Promise<CacheHarness> {
	const runId = inject("runId");
	const dbName = `it-${runId}-cache-${harnessCounter++}`;
	const mongo = new MongoClient(STACK.mongoUri);
	await mongo.connect();
	const db = mongo.db(dbName);

	const built = buildMounts({
		content: { path: "/content", mode: "read" },
	});
	if (!built.ok) throw new Error("mount build failed");

	const adapter = new InstrumentedAdapter();
	await adapter.mkdir(built.mounts.resolve("content", ""));
	const views = new Map([
		["content", openMount(built.mounts, adapter, "content")],
	]);
	const ttlByMount = new Map([["content", ttlSeconds]]);
	const limits: Config["limits"] = {
		maxFileBytes: 10_485_760,
		maxUncompressedBytes: 104_857_600,
		maxCompressionRatio: 100,
		maxDownloadBytes: 26_214_400,
		...limitsOverride,
	};

	const clock = { ms: 1_700_000_000_000 };
	const drive = { value: "up" as DriveState };

	const service = new ContentService({
		store: new ContentCacheStore(db),
		views,
		ttlSeconds: ttlByMount,
		limits,
		driveState: () => drive.value,
		now: () => clock.ms,
		log: { warn: () => {} },
	});

	const seedWorkbook = async (
		path: string,
		rows: unknown[][] = [
			["name", "amount"],
			["Rent", 1200],
		],
	) => {
		const resolved = built.mounts.resolve("content", path);
		const written = await adapter.write(
			resolved,
			await xlsxBytes([{ name: "Summary", rows }]),
		);
		return { etag: written.etag };
	};

	const replaceWorkbook = async (path: string, bytes: Buffer) => {
		const resolved = built.mounts.resolve("content", path);
		await adapter.write(resolved, bytes);
	};

	return {
		service,
		adapter,
		db,
		mongo,
		get nowMs() {
			return clock.ms;
		},
		bumpNow(ms: number) {
			clock.ms += ms;
		},
		driveState: {
			get value() {
				return drive.value;
			},
			set(s: DriveState) {
				drive.value = s;
			},
		},
		seedWorkbook,
		replaceWorkbook,
		close: async () => {
			await db.dropDatabase().catch(() => undefined);
			await mongo.close();
		},
	};
}

export { ContentError };
