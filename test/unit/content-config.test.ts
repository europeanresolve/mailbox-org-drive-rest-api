import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import {
	ConfigError,
	type ConfigIssue,
	configWarnings,
	loadConfig,
} from "../../src/config/load.ts";
import {
	DEFAULT_LIMITS,
	DEFAULT_READ_RATE_LIMIT,
	DEFAULT_TTL_SECONDS,
} from "../../src/config/schema.ts";

const ENV = { WEBDAV_APP_PASSWORD: "x" };
const HASH = "a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3";

function has(issues: readonly ConfigIssue[], code: string, at: string) {
	return issues.some((issue) => issue.code === code && issue.at === at);
}

function loadYaml(text: string, extra: NodeJS.ProcessEnv = {}) {
	const dir = mkdtempSync(join(tmpdir(), "snook-content-cfg-"));
	try {
		const file = join(dir, "config.yaml");
		writeFileSync(file, text);
		return loadConfig({ CONFIG_FILE: file, ...ENV, ...extra });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function loadYamlFailure(text: string): ConfigError {
	const dir = mkdtempSync(join(tmpdir(), "snook-content-cfg-"));
	try {
		const file = join(dir, "config.yaml");
		writeFileSync(file, text);
		try {
			loadConfig({ CONFIG_FILE: file, ...ENV });
		} catch (error) {
			if (error instanceof ConfigError) return error;
			throw error;
		}
		return expect.fail("expected loadConfig to throw");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const base = `
mongo:
  uri: mongodb://127.0.0.1:27017/example
storage:
  webdav:
    url: https://dav.example.invalid/
    username: user@example.invalid
    password: \${WEBDAV_APP_PASSWORD}
mounts:
  content:
    path: /content
    mode: read
    policy: anonymous
  private:
    path: /private
    mode: read
    policy: apiKey
`;

describe("content config grants", () => {
	it("accepts mount read grants, cache:refresh and mirror:status", () => {
		const config = loadYaml(`${base}
apiKeys:
  - name: site
    hash: ${HASH}
    grants:
      - content:read
      - private:read
      - cache:refresh
      - mirror:status
`);
		expect(config.apiKeys[0]?.grants).toEqual([
			"content:read",
			"private:read",
			"cache:refresh",
			"mirror:status",
		]);
	});

	it("rejects unknown mounts and non-read mount grants", () => {
		const error = loadYamlFailure(`${base}
apiKeys:
  - name: site
    hash: ${HASH}
    grants:
      - nope:read
      - content:write
      - cache:purge
`);
		const issues = error.issues;
		expect(has(issues, "apiKey.UNKNOWN_GRANT", "/apiKeys/0/grants/0")).toBe(
			true,
		);
		expect(has(issues, "apiKey.UNKNOWN_GRANT", "/apiKeys/0/grants/1")).toBe(
			true,
		);
		expect(has(issues, "apiKey.UNKNOWN_GRANT", "/apiKeys/0/grants/2")).toBe(
			true,
		);
		expect(JSON.stringify(issues)).not.toMatch(/\/mounts\//);
	});
});

describe("content config defaults and bounds", () => {
	it("applies cache, limits and mount rateLimit defaults", () => {
		const config = loadYaml(`
mongo:
  uri: mongodb://127.0.0.1:27017/example
storage:
  webdav:
    url: https://dav.example.invalid/
    username: user@example.invalid
    password: \${WEBDAV_APP_PASSWORD}
mounts:
  content:
    path: /content
    mode: read
    policy: anonymous
    rateLimit:
      max: 5
  private:
    path: /private
    mode: read
    policy: apiKey
`);
		expect(config.cache.ttlSeconds).toBe(DEFAULT_TTL_SECONDS);
		expect(config.limits).toEqual(DEFAULT_LIMITS);
		expect(config.mounts.content?.rateLimit).toEqual({
			max: 5,
			windowSeconds: DEFAULT_READ_RATE_LIMIT.windowSeconds,
		});
		expect(config.mounts.private?.rateLimit).toEqual(DEFAULT_READ_RATE_LIMIT);
	});

	it("reports schema issues for out-of-range ttl and zero limits", () => {
		const dir = mkdtempSync(join(tmpdir(), "snook-content-bad-"));
		try {
			const document = {
				mongo: { uri: "mongodb://127.0.0.1:27017/example" },
				storage: {
					webdav: {
						url: "https://dav.example.invalid/",
						username: "user@example.invalid",
						password: "x",
					},
				},
				mounts: {
					content: {
						path: "/content",
						mode: "read",
						ttlSeconds: -1,
						rateLimit: { max: 0 },
					},
					private: {
						path: "/private",
						mode: "read",
						policy: "apiKey",
						ttlSeconds: 86_401,
					},
				},
				limits: { maxFileBytes: 0 },
			};
			const file = join(dir, "config.yaml");
			writeFileSync(file, stringify(document));
			try {
				loadConfig({ CONFIG_FILE: file, ...ENV });
			} catch (error) {
				if (error instanceof ConfigError) {
					const text = JSON.stringify(error.issues);
					expect(text).toMatch(/schema\.minimum/);
					expect(text).toMatch(/schema\.maximum/);
					return;
				}
				throw error;
			}
			expect.fail("expected loadConfig to throw");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

const MIRROR_OPS = { create: "anonymous", get: "apiKey", list: "apiKey" };
const MIN_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: { n: { type: "string", maxLength: 50 } },
};

function contentDocument(overrides: Record<string, unknown>) {
	return {
		mongo: { uri: "mongodb://127.0.0.1:27017/example" },
		storage: {
			webdav: {
				url: "https://dav.example.invalid/",
				username: "user@example.invalid",
				// biome-ignore lint/suspicious/noTemplateCurlyInString: deployer env placeholder
				password: "${WEBDAV_APP_PASSWORD}",
			},
		},
		mounts: {
			forms: { path: "/forms", mode: "read-write" },
		},
		mirror: { mount: "forms" },
		...overrides,
	};
}

function loadContentDoc(overrides: Record<string, unknown>) {
	const dir = mkdtempSync(join(tmpdir(), "snook-content-ns-"));
	try {
		const file = join(dir, "config.yaml");
		writeFileSync(file, stringify(contentDocument(overrides)));
		return loadConfig({ CONFIG_FILE: file, ...ENV });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function contentDocFailure(overrides: Record<string, unknown>): ConfigError {
	const dir = mkdtempSync(join(tmpdir(), "snook-content-ns-"));
	try {
		const file = join(dir, "config.yaml");
		writeFileSync(file, stringify(contentDocument(overrides)));
		try {
			loadConfig({ CONFIG_FILE: file, ...ENV });
		} catch (error) {
			if (error instanceof ConfigError) return error;
			throw error;
		}
		return expect.fail("expected loadConfig to throw");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("shared /v1 namespace (04-03)", () => {
	it("rejects a mount that clashes with a collection first segment", () => {
		const error = contentDocFailure({
			mounts: {
				events: { path: "/events", mode: "read-write" },
				forms: { path: "/forms", mode: "read-write" },
			},
			collections: {
				"events/2026/signups": {
					schema: MIN_SCHEMA,
					operations: MIRROR_OPS,
				},
			},
		});
		expect(has(error.issues, "mount.COLLECTION_CLASH", "/mounts/events")).toBe(
			true,
		);
		expect(JSON.stringify(error.issues)).not.toMatch(/\/Userstore\//);
	});

	it("does not clash when the collection segment is not the mount name", () => {
		expect(() =>
			loadContentDoc({
				mounts: {
					events: { path: "/events", mode: "read-write" },
					forms: { path: "/forms", mode: "read-write" },
				},
				collections: {
					"x/events": { schema: MIN_SCHEMA, operations: MIRROR_OPS },
				},
			}),
		).not.toThrow();
	});

	for (const name of ["docs", "mirror", "cache", "v1"] as const) {
		it(`rejects reserved mount name ${name}`, () => {
			const error = contentDocFailure({
				mounts: {
					[name]: { path: `/${name}`, mode: "read" },
					forms: { path: "/forms", mode: "read-write" },
				},
			});
			expect(has(error.issues, "mount.RESERVED_NAME", `/mounts/${name}`)).toBe(
				true,
			);
		});
	}

	it("rejects an unknown images mount", () => {
		const error = contentDocFailure({
			images: { mount: "nope" },
		});
		expect(has(error.issues, "images.MOUNT_UNKNOWN", "/images/mount")).toBe(
			true,
		);
	});

	it("rejects images pointing at a read-only mount", () => {
		const error = contentDocFailure({
			mounts: {
				content: { path: "/content", mode: "read" },
				forms: { path: "/forms", mode: "read-write" },
			},
			images: { mount: "content" },
		});
		expect(
			has(error.issues, "images.MOUNT_NOT_WRITABLE", "/images/mount"),
		).toBe(true);
	});

	it("accepts images on a read-write mount", () => {
		expect(() =>
			loadContentDoc({
				mounts: {
					media: { path: "/media", mode: "read-write" },
					forms: { path: "/forms", mode: "read-write" },
				},
				images: { mount: "media" },
			}),
		).not.toThrow();
	});

	it("rejects non-canonical origins on a mount cors list", () => {
		const error = contentDocFailure({
			mounts: {
				site: {
					path: "/site",
					mode: "read",
					policy: "anonymous",
					cors: { origins: ["https://site.example/", "site.example"] },
				},
				forms: { path: "/forms", mode: "read-write" },
			},
		});
		expect(
			has(error.issues, "mount.INVALID_ORIGIN", "/mounts/site/cors/origins/0"),
		).toBe(true);
		expect(
			has(error.issues, "mount.INVALID_ORIGIN", "/mounts/site/cors/origins/1"),
		).toBe(true);
	});

	it("accepts a canonical mount cors origin", () => {
		expect(() =>
			loadContentDoc({
				mounts: {
					site: {
						path: "/site",
						mode: "read",
						policy: "anonymous",
						cors: { origins: ["https://site.example"] },
					},
					forms: { path: "/forms", mode: "read-write" },
				},
			}),
		).not.toThrow();
	});
});
describe("config exposure warnings (04-03)", () => {
	it("warns when the mirror mount is served anonymously", () => {
		const config = loadContentDoc({
			mounts: {
				forms: { path: "/forms", mode: "read-write", policy: "anonymous" },
			},
		});
		expect(configWarnings(config)).toEqual([
			{ code: "mount.ANONYMOUS_MIRROR", at: "/mounts/forms/policy" },
		]);
	});

	it("warns when the images mount is served anonymously", () => {
		const config = loadContentDoc({
			mounts: {
				forms: { path: "/forms", mode: "read-write" },
				media: { path: "/media", mode: "read-write", policy: "anonymous" },
			},
			images: { mount: "media" },
		});
		expect(configWarnings(config)).toEqual([
			{ code: "mount.ANONYMOUS_IMAGES", at: "/mounts/media/policy" },
		]);
	});

	it("returns both warnings when both mounts are anonymous", () => {
		const warnings = configWarnings(
			loadContentDoc({
				mounts: {
					forms: { path: "/forms", mode: "read-write", policy: "anonymous" },
					media: { path: "/media", mode: "read-write", policy: "anonymous" },
				},
				images: { mount: "media" },
			}),
		);
		expect(warnings).toHaveLength(2);
		expect(warnings.map((w) => w.code).sort()).toEqual([
			"mount.ANONYMOUS_IMAGES",
			"mount.ANONYMOUS_MIRROR",
		]);
		expect(JSON.stringify(warnings)).not.toMatch(/Userstore/);
	});

	it("returns no warnings when policies are apiKey or unset", () => {
		expect(
			configWarnings(
				loadContentDoc({
					mounts: {
						forms: { path: "/forms", mode: "read-write", policy: "apiKey" },
						media: { path: "/media", mode: "read-write" },
					},
					images: { mount: "media" },
				}),
			),
		).toEqual([]);
	});
});
