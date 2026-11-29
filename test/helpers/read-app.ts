import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { type Db, MongoClient } from "mongodb";
import { inject } from "vitest";
import { stringify } from "yaml";
import type { MirrorTimings } from "../../src/mirror/timings.ts";
import { start } from "../../src/server.ts";
import { STACK } from "../integration/global-setup.ts";
import { type KeySpec, newKey } from "./collections-app.ts";
import { captureLogs, type LogCapture } from "./log-capture.ts";
import { deleteMirror, putMirrorRaw } from "./mirror.ts";

export type { KeySpec };
export { newKey };

export type ReadAppMount = {
	mode?: "read" | "read-write";
	policy?: "anonymous" | "apiKey";
	ttlSeconds?: number;
	rateLimit?: { max?: number; windowSeconds?: number };
	cors?: { origins: string[] };
};

export type ReadAppOptions = {
	mounts: Record<string, ReadAppMount>;
	cache?: { ttlSeconds?: number };
	limits?: Record<string, number>;
	images?: { mount: string };
	collections?: Record<string, unknown>;
	mirror?: Record<string, unknown> | boolean;
	keys?: KeySpec[];
	role?: "api" | "worker" | "all";
	mirrorTimings?: Partial<MirrorTimings>;
	server?: Record<string, unknown>;
	dbName?: string;
};

export type ReadApp = {
	app: FastifyInstance;
	url: string;
	db: Db;
	logs: LogCapture;
	folders: Record<string, string>;
	fetch(path: string, init?: RequestInit): Promise<Response>;
	put(mount: string, rel: string, bytes: Buffer): Promise<void>;
	remove(mount: string, rel: string): Promise<void>;
	close(): Promise<void>;
};

function sha256Hex(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function webdavAuth(): string {
	const raw = `${STACK.webdavUser}:${STACK.webdavPassword}`;
	return `Basic ${Buffer.from(raw).toString("base64")}`;
}

async function ensureFolder(path: string): Promise<void> {
	const res = await fetch(new URL(`.${path}/`, STACK.webdavUrl), {
		method: "MKCOL",
		headers: { Authorization: webdavAuth() },
	});
	if (![201, 405, 409].includes(res.status)) {
		throw new Error(`MKCOL failed with status ${res.status}`);
	}
}

async function mkcolPath(folder: string, rel: string): Promise<void> {
	const parts = rel.split("/").slice(0, -1);
	let built = "";
	for (const part of parts) {
		built = built.length === 0 ? part : `${built}/${part}`;
		await ensureFolder(`${folder}/${built}`);
	}
}

export async function readApp(options: ReadAppOptions): Promise<ReadApp> {
	const runId = inject("runId");
	const scratch = mkdtempSync(join(tmpdir(), "snook-read-"));
	const dbName =
		options.dbName ?? `it-${runId}-read-${randomUUID().slice(0, 8)}`;
	const mongoUri = `${STACK.mongoUri}/${dbName}`;
	const role = options.role ?? "api";
	const base = `/run-${runId}/c-${dbName}`;

	const folders: Record<string, string> = {};
	const mountsYaml: Record<string, Record<string, unknown>> = {};
	await ensureFolder(base);
	for (const [name, spec] of Object.entries(options.mounts)) {
		const folder = `${base}/${name}`;
		folders[name] = folder;
		await ensureFolder(folder);
		mountsYaml[name] = {
			path: folder,
			mode: spec.mode ?? "read",
			...(spec.policy === undefined ? {} : { policy: spec.policy }),
			...(spec.ttlSeconds === undefined ? {} : { ttlSeconds: spec.ttlSeconds }),
			...(spec.rateLimit === undefined ? {} : { rateLimit: spec.rateLimit }),
			...(spec.cors === undefined ? {} : { cors: spec.cors }),
		};
	}

	const hasCollections =
		options.collections !== undefined &&
		Object.keys(options.collections).length > 0;
	const document: Record<string, unknown> = {
		mongo: { uri: mongoUri },
		storage: {
			webdav: {
				url: STACK.webdavUrl,
				username: STACK.webdavUser,
				password: STACK.webdavPassword,
			},
		},
		mounts: mountsYaml,
		...(options.cache === undefined ? {} : { cache: options.cache }),
		...(options.limits === undefined ? {} : { limits: options.limits }),
		...(options.images === undefined ? {} : { images: options.images }),
		...(options.server === undefined ? {} : { server: options.server }),
		...(hasCollections
			? {
					collections: options.collections,
					mirror:
						options.mirror === true || options.mirror === undefined
							? {
									mount:
										Object.keys(options.mounts).find(
											(n) => options.mounts[n]?.mode === "read-write",
										) ?? "forms",
								}
							: options.mirror,
				}
			: {}),
		apiKeys: (options.keys ?? []).map((k) => ({
			name: k.name,
			hash: sha256Hex(k.key),
			grants: k.grants,
		})),
	};
	const file = join(scratch, "config.yaml");
	writeFileSync(file, stringify(document));

	const logs = captureLogs();
	const service = await start({
		env: { CONFIG_FILE: file, PORT: "0", ROLE: role },
		logStream: logs.stream,
		adapterTimings: { retries: 1, minTimeout: 1, maxTimeout: 5 },
		...(options.mirrorTimings === undefined
			? {}
			: { mirrorTimings: options.mirrorTimings }),
	});
	const address = service.app.server.address();
	if (address === null || typeof address === "string") {
		throw new Error("service is not listening on a TCP port");
	}
	const url = `http://127.0.0.1:${address.port}`;
	const mongo = new MongoClient(mongoUri);
	const db = mongo.db();
	const dropOnClose = options.dbName === undefined;

	return {
		app: service.app,
		url,
		db,
		logs,
		folders,
		fetch: (path, init) => fetch(`${url}${path}`, init),
		put: async (mount, rel, bytes) => {
			const folder = folders[mount];
			if (folder === undefined) throw new Error("unknown mount");
			if (rel.includes("/")) await mkcolPath(folder, rel);
			await putMirrorRaw(folder, rel, bytes);
		},
		remove: async (mount, rel) => {
			const folder = folders[mount];
			if (folder === undefined) throw new Error("unknown mount");
			await deleteMirror(folder, rel);
		},
		close: async () => {
			await service.close();
			if (dropOnClose) {
				await db.dropDatabase().catch(() => undefined);
			}
			await mongo.close().catch(() => undefined);
			rmSync(scratch, { recursive: true, force: true });
		},
	};
}
