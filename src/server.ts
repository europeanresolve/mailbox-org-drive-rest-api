import type { FastifyInstance } from "fastify";
import pino, { type DestinationStream } from "pino";
import { buildApp } from "./app.ts";
import { ConfigKeyStore } from "./auth/api-keys.ts";
import { ensureIndexes, scheduleIndexSetup } from "./collections/indexes.ts";
import { RecordStore } from "./collections/store.ts";
import { ConfigError, configWarnings, loadConfig } from "./config/load.ts";
import { ContentCacheStore } from "./content/cache-store.ts";
import { ContentService } from "./content/service.ts";
import { createMongo } from "./db/mongo.ts";
import { MirrorStateStore } from "./mirror/state.ts";
import { type MirrorTimings, resolveTimings } from "./mirror/timings.ts";
import { MirrorWorker } from "./mirror/worker.ts";
import { createDriveHealth } from "./storage/drive-health.ts";
import { openMount, type WritableMount } from "./storage/mount-view.ts";
import { buildMounts } from "./storage/mounts.ts";
import { WebDavAdapter } from "./storage/webdav-adapter.ts";

const INDEX_RETRY_MS = 30_000;

export type AdapterTimings = {
	retries?: number;
	minTimeout?: number;
	maxTimeout?: number;
};

export async function start(
	options: {
		env?: NodeJS.ProcessEnv;
		logStream?: DestinationStream;
		/** Test-only: shortens the adapter's retry waits. Not a config key. */
		adapterTimings?: AdapterTimings;
		/** Test-only: shortens mirror worker polling and debounce. Not a config key. */
		mirrorTimings?: Partial<MirrorTimings>;
	} = {},
): Promise<{ app: FastifyInstance; close(): Promise<void> }> {
	const config = loadConfig(options.env ?? process.env);
	const mongo = createMongo(config.mongo.uri);
	let worker: MirrorWorker | undefined;
	try {
		const adapter = new WebDavAdapter({
			...config.storage.webdav,
			...(options.adapterTimings ? { retry: options.adapterTimings } : {}),
		});
		const built = buildMounts(config.mounts);
		// loadConfig has already rejected any mount issue, so this is unreachable.
		if (!built.ok) throw new ConfigError(built.issues);
		const { mounts } = built;
		const firstMount = mounts.names()[0];
		// Config requires at least one mount, so this is unreachable too.
		if (firstMount === undefined) throw new ConfigError([]);

		const db = mongo.client.db();
		const timings =
			config.mirror === undefined
				? undefined
				: resolveTimings(config.mirror, options.mirrorTimings);
		const mirrorState =
			timings === undefined ? undefined : new MirrorStateStore(db, timings);
		const keyStore = new ConfigKeyStore(config.apiKeys);
		const collectionNames = Object.keys(config.collections);
		const servedMounts = Object.entries(config.mounts).filter(
			([, m]) => m.policy !== undefined,
		);
		const contentViews = new Map<string, ReturnType<typeof openMount>>();
		const ttlByMount = new Map<string, number>();
		if (config.role !== "worker" && servedMounts.length > 0) {
			for (const [name] of servedMounts) {
				contentViews.set(name, openMount(mounts, adapter, name));
				const mount = config.mounts[name];
				if (mount === undefined) continue;
				ttlByMount.set(name, mount.ttlSeconds ?? config.cache.ttlSeconds);
			}
		}
		// The closure lets the app be built before driveHealth exists.
		let driveHealth: ReturnType<typeof createDriveHealth> | undefined;
		const contentLog = {
			warn: (_fields: object, _message: string) => {},
		};
		let imagesView: WritableMount | undefined;
		if (
			config.role !== "worker" &&
			servedMounts.length > 0 &&
			config.images !== undefined
		) {
			const view = openMount(mounts, adapter, config.images.mount);
			if (view.mode !== "read-write") {
				throw new ConfigError([
					{
						code: "images.MOUNT_NOT_WRITABLE",
						at: "/images/mount",
					},
				]);
			}
			imagesView = view as WritableMount;
		}
		const contentService =
			config.role !== "worker" && servedMounts.length > 0
				? new ContentService({
						store: new ContentCacheStore(db),
						views: contentViews,
						ttlSeconds: ttlByMount,
						limits: config.limits,
						driveState: () => driveHealth?.state() ?? "unknown",
						log: contentLog,
						...(imagesView === undefined ? {} : { images: imagesView }),
					})
				: undefined;
		const app = buildApp({
			logger: {
				level: config.server.logLevel,
				...(options.logStream ? { stream: options.logStream } : {}),
			},
			checks: {
				mongoPing: mongo.ping,
				driveState: () => driveHealth?.state() ?? "unknown",
			},
			...(config.role === "worker"
				? {}
				: {
						collections: {
							config,
							db,
							keyStore,
							...(mirrorState === undefined ? {} : { mirrorState }),
						},
					}),
			...(config.mirror !== undefined && mirrorState !== undefined
				? {
						mirror: {
							keyStore,
							state: mirrorState,
							names: collectionNames,
						},
					}
				: {}),
			trustProxy: config.server.trustProxy,
			docs: config.server.docs,
			...(contentService === undefined
				? {}
				: {
						content: {
							config,
							service: contentService,
							keyStore,
						},
					}),
		});
		contentLog.warn = (fields, message) => app.log.warn(fields, message);
		driveHealth = createDriveHealth({
			probe: () => adapter.stat(mounts.get(firstMount).root),
			log: app.log,
		});

		await app.listen({ host: "0.0.0.0", port: config.server.port });

		if (
			config.mirror !== undefined &&
			timings !== undefined &&
			(config.role === "worker" || config.role === "all")
		) {
			const mount = openMount(mounts, adapter, config.mirror.mount);
			if (mount.mode !== "read-write") {
				throw new ConfigError([
					{
						code: "mirror.MOUNT_NOT_WRITABLE",
						at: "/mirror/mount",
					},
				]);
			}
			worker = new MirrorWorker({
				config,
				db,
				mount: mount as WritableMount,
				state: mirrorState as MirrorStateStore,
				store: new RecordStore(db),
				timings,
				log: app.log,
			});
			worker.start();
		}

		// Names and modes only: real Drive paths never reach a log (D-19).
		for (const warning of configWarnings(config)) {
			app.log.warn(
				{ code: warning.code, at: warning.at },
				"configuration warning",
			);
		}
		app.log.info(
			{
				port: config.server.port,
				logLevel: config.server.logLevel,
				role: config.role,
				mounts: Object.entries(config.mounts).map(([name, { mode }]) => ({
					name,
					mode,
				})),
				// Names only: schemas and keys never reach a log.
				collections: Object.keys(config.collections),
			},
			"configuration loaded",
		);
		// Not awaited: /health and /ready never depend on it, and an outage at boot only delays it.
		const indexSetup = scheduleIndexSetup({
			ensure: () => ensureIndexes(db, config),
			log: { warn: (fields, message) => app.log.warn(fields, message) },
			retryMs: INDEX_RETRY_MS,
		});
		return {
			app,
			close: async () => {
				indexSetup.stop();
				if (worker !== undefined) {
					await worker.stop();
				}
				await app.close();
				await mongo.close();
			},
		};
	} catch (error) {
		await mongo.close().catch(() => undefined);
		throw error;
	}
}

if (import.meta.main) {
	try {
		const { close } = await start();
		const shutdown = (): void => {
			close().then(
				() => process.exit(0),
				() => process.exit(1),
			);
		};
		process.once("SIGTERM", shutdown);
		process.once("SIGINT", shutdown);
	} catch (error) {
		const bootstrap = pino(pino.destination(2));
		if (error instanceof ConfigError) {
			bootstrap.fatal({ issues: error.issues }, "invalid configuration");
		} else {
			bootstrap.fatal(
				{ err: { type: (error as Error).constructor.name } },
				"startup failed",
			);
		}
		process.exitCode = 1;
	}
}
