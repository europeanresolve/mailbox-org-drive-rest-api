import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Config } from "../../src/config/schema.ts";
import { ContentCacheStore, cacheId } from "../../src/content/cache-store.ts";
import { ContentService } from "../../src/content/service.ts";
import { StorageError } from "../../src/storage/errors.ts";
import { openMount } from "../../src/storage/mount-view.ts";
import { buildMounts } from "../../src/storage/mounts.ts";
import {
	ContentError,
	cacheHarness,
	InstrumentedAdapter,
} from "../helpers/content-cache-harness.ts";
import { xlsxBytes } from "../helpers/content-fixtures.ts";
import { newKey } from "../helpers/read-app.ts";
import { STACK } from "./global-setup.ts";

describe("content cache semantics", () => {
	let h: Awaited<ReturnType<typeof cacheHarness>>;

	beforeAll(async () => {
		h = await cacheHarness(60);
		await h.seedWorkbook("budget.xlsx");
	});

	afterAll(async () => {
		await h.close();
	});

	it("does not stat within TTL", async () => {
		h.adapter.statCalls = 0;
		const t0 = h.nowMs;
		await h.service.get("content", "budget.xlsx", "workbook");
		h.bumpNow(59_999);
		await h.service.get("content", "budget.xlsx", "workbook");
		expect(h.nowMs - t0).toBeGreaterThanOrEqual(59_999);
		expect(h.adapter.statCalls).toBe(1);
	});

	it("stats once at exactly the TTL boundary", async () => {
		const fresh = await cacheHarness(60);
		try {
			await fresh.seedWorkbook("a.xlsx");
			await fresh.service.get("content", "a.xlsx", "workbook");
			fresh.adapter.statCalls = 0;
			fresh.bumpNow(60_000);
			await fresh.service.get("content", "a.xlsx", "workbook");
			expect(fresh.adapter.statCalls).toBe(1);
		} finally {
			await fresh.close();
		}
	});

	it("single-flights concurrent refreshes", async () => {
		const sf = await cacheHarness(60);
		try {
			await sf.seedWorkbook("burst.xlsx");
			await sf.service.get("content", "burst.xlsx", "workbook");
			sf.bumpNow(60_000);
			sf.adapter.holdNextStat();
			sf.adapter.statCalls = 0;
			sf.adapter.readCalls = 0;
			const waits = Array.from({ length: 10 }, () =>
				sf.service.get("content", "burst.xlsx", "workbook"),
			);
			await new Promise((r) => setTimeout(r, 20));
			expect(sf.adapter.statCalls).toBe(1);
			sf.adapter.releaseStat();
			const results = await Promise.all(waits);
			expect(sf.adapter.statCalls).toBe(1);
			expect(sf.adapter.readCalls).toBeLessThanOrEqual(1);
			const v = results[0]?.validator;
			for (const entry of results) {
				expect(entry.validator).toBe(v);
				expect(entry.payload).toEqual(results[0]?.payload);
			}
		} finally {
			await sf.close();
		}
	});

	it("serves stale payload when stat is unavailable", async () => {
		const stale = await cacheHarness(60);
		try {
			await stale.seedWorkbook("stale.xlsx");
			const first = await stale.service.get(
				"content",
				"stale.xlsx",
				"workbook",
			);
			stale.bumpNow(60_000);
			stale.adapter.statReject = new StorageError("unavailable", "stat");
			const got = await stale.service.get("content", "stale.xlsx", "workbook");
			expect(got.payload).toEqual(first.payload);
			expect(got.checkedAt.getTime()).toBe(first.checkedAt.getTime());
		} finally {
			await stale.close();
		}
	});

	it("single-flights concurrent stale-if-error waits", async () => {
		const shared = await cacheHarness(60);
		try {
			await shared.seedWorkbook("err.xlsx");
			await shared.service.get("content", "err.xlsx", "workbook");
			shared.bumpNow(60_000);
			shared.adapter.statReject = new StorageError("unavailable", "stat");
			shared.adapter.holdNextStat();
			shared.adapter.statCalls = 0;
			const waits = Array.from({ length: 5 }, () =>
				shared.service.get("content", "err.xlsx", "workbook"),
			);
			await new Promise((r) => setTimeout(r, 30));
			expect(shared.adapter.statCalls).toBe(1);
			shared.adapter.releaseStat();
			const out = await Promise.all(waits);
			expect(out).toHaveLength(5);
		} finally {
			await shared.close();
		}
	});

	it("rejects when unavailable with no cached entry", async () => {
		const empty = await cacheHarness(60);
		try {
			empty.adapter.statReject = new StorageError("unavailable", "stat");
			await expect(
				empty.service.get("content", "ghost.xlsx", "workbook"),
			).rejects.toMatchObject({ kind: "unavailable" });
		} finally {
			await empty.close();
		}
	});

	it("does not serve stale on rate-limited", async () => {
		const limited = await cacheHarness(60);
		try {
			await limited.seedWorkbook("rate.xlsx");
			await limited.service.get("content", "rate.xlsx", "workbook");
			limited.bumpNow(60_000);
			limited.adapter.statReject = new StorageError("rate-limited", "stat");
			await expect(
				limited.service.get("content", "rate.xlsx", "workbook"),
			).rejects.toBeInstanceOf(ContentError);
		} finally {
			await limited.close();
		}
	});

	it("returns expired cache with zero adapter calls when drive is unavailable", async () => {
		const shortcut = await cacheHarness(60);
		try {
			await shortcut.seedWorkbook("drive.xlsx");
			await shortcut.service.get("content", "drive.xlsx", "workbook");
			shortcut.bumpNow(60_000);
			shortcut.driveState.set("unavailable");
			shortcut.adapter.statCalls = 0;
			const entry = await shortcut.service.get(
				"content",
				"drive.xlsx",
				"workbook",
			);
			expect(entry.failed).toBe(false);
			expect(shortcut.adapter.statCalls).toBe(0);
		} finally {
			await shortcut.close();
		}
	});

	it("refreshes under degraded instead of serving stale", async () => {
		const degraded = await cacheHarness(60);
		try {
			await degraded.seedWorkbook("deg.xlsx");
			await degraded.service.get("content", "deg.xlsx", "workbook");
			degraded.bumpNow(60_000);
			degraded.driveState.set("degraded");
			degraded.adapter.statCalls = 0;
			await degraded.service.get("content", "deg.xlsx", "workbook");
			expect(degraded.adapter.statCalls).toBe(1);
		} finally {
			await degraded.close();
		}
	});

	it("returns parse failure instead of an older good payload", async () => {
		const parse = await cacheHarness(60);
		try {
			await parse.seedWorkbook("flip.xlsx");
			const good = await parse.service.get("content", "flip.xlsx", "workbook");
			expect(good.failed).toBe(false);
			await parse.replaceWorkbook("flip.xlsx", Buffer.from("not xlsx"));
			parse.bumpNow(60_000);
			parse.driveState.set("up");
			const failed = await parse.service.get(
				"content",
				"flip.xlsx",
				"workbook",
			);
			expect(failed.failed).toBe(true);
			expect(failed.payload).not.toEqual(good.payload);
		} finally {
			await parse.close();
		}
	});
});

describe("forced refresh while Drive is unreachable", () => {
	it("rejects service force without serving stale", async () => {
		const h = await cacheHarness(60);
		try {
			await h.seedWorkbook("force.xlsx");
			await h.service.get("content", "force.xlsx", "workbook");
			h.bumpNow(60_000);
			h.adapter.statReject = new StorageError("unavailable", "stat");
			await expect(
				h.service.get("content", "force.xlsx", "workbook", { force: true }),
			).rejects.toMatchObject({ kind: "unavailable" });
		} finally {
			await h.close();
		}
	});

	it("answers POST /cache/refresh with 503", async () => {
		const h = await cacheHarness(60);
		const opsKey = newKey();
		try {
			await h.seedWorkbook("ops.xlsx");
			await h.service.get("content", "ops.xlsx", "workbook");
			h.bumpNow(60_000);
			h.adapter.statReject = new StorageError("unavailable", "stat");
			const { buildApp } = await import("../../src/app.ts");
			const { ConfigKeyStore, hashKey } = await import(
				"../../src/auth/api-keys.ts"
			);
			const { DEFAULT_LIMITS } = await import("../../src/config/schema.ts");
			type Config = import("../../src/config/schema.ts").Config;
			const config = {
				role: "api" as const,
				mongo: { uri: STACK.mongoUri },
				storage: {
					webdav: {
						url: STACK.webdavUrl,
						username: STACK.webdavUser,
						password: STACK.webdavPassword,
						concurrency: 2,
					},
				},
				mounts: {
					content: {
						path: "/content",
						mode: "read" as const,
						policy: "anonymous" as const,
						rateLimit: { max: 120, windowSeconds: 60 },
					},
				},
				cache: { ttlSeconds: 300 },
				limits: DEFAULT_LIMITS,
				apiKeys: [
					{
						name: "ops",
						hash: hashKey(opsKey),
						grants: ["cache:refresh"],
					},
				],
				server: {
					port: 0,
					logLevel: "silent" as const,
					trustProxy: [] as const,
					docs: false,
				},
				collections: {},
			} satisfies Config;
			const app = buildApp({
				content: {
					config,
					service: h.service,
					keyStore: new ConfigKeyStore(config.apiKeys),
				},
			});
			await app.listen({ host: "127.0.0.1", port: 0 });
			const port = (app.server.address() as { port: number }).port;
			const res = await fetch(`http://127.0.0.1:${port}/cache/refresh`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${opsKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ mount: "content", path: "ops.xlsx" }),
			});
			expect(res.status).toBe(503);
			expect(res.headers.get("content-type")).toMatch(/problem\+json/);
			const text = await res.text();
			expect(text).not.toMatch(/items/i);
			await app.close();
		} finally {
			await h.close();
		}
	});
});

describe("dual ContentService instances", () => {
	it("leave one cache document after concurrent refresh", async () => {
		const runId = inject("runId");
		const mongo = new MongoClient(STACK.mongoUri);
		await mongo.connect();
		const db = mongo.db(`it-${runId}-dual-${Date.now()}`);
		const built = buildMounts({
			content: { path: "/content", mode: "read" },
		});
		if (!built.ok) throw new Error("mounts");
		const adapter = new InstrumentedAdapter();
		await adapter.mkdir(built.mounts.resolve("content", ""));
		const views = new Map([
			["content", openMount(built.mounts, adapter, "content")],
		]);
		const limits: Config["limits"] = {
			maxFileBytes: 10_485_760,
			maxUncompressedBytes: 104_857_600,
			maxCompressionRatio: 100,
			maxDownloadBytes: 26_214_400,
		};
		const clock = { ms: 1_700_000_000_000 };
		const mk = () =>
			new ContentService({
				store: new ContentCacheStore(db),
				views,
				ttlSeconds: new Map([["content", 60]]),
				limits,
				driveState: () => "up",
				now: () => clock.ms,
				log: { warn: () => {} },
			});
		const a = mk();
		const b = mk();
		const resolved = built.mounts.resolve("content", "same.xlsx");
		await adapter.write(
			resolved,
			await xlsxBytes([
				{
					name: "Summary",
					rows: [
						["name", "amount"],
						["Rent", 1],
					],
				},
			]),
		);
		await a.get("content", "same.xlsx", "workbook");
		clock.ms += 60_000;
		await Promise.all([
			a.get("content", "same.xlsx", "workbook"),
			b.get("content", "same.xlsx", "workbook"),
		]);
		const id = cacheId("workbook", "content", "same.xlsx");
		const count = await db
			.collection<{ _id: string }>("content_cache")
			.countDocuments({ _id: id });
		expect(count).toBe(1);
		await db.dropDatabase();
		await mongo.close();
	});
});
