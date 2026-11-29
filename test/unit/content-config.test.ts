import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import {
	ConfigError,
	type ConfigIssue,
	loadConfig,
} from "../../src/config/load.ts";
import {
	DEFAULT_LIMITS,
	DEFAULT_READ_RATE_LIMIT,
	DEFAULT_TTL_SECONDS,
} from "../../src/config/schema.ts";

const ENV = { WEBDAV_APP_PASSWORD: "x" };
const HASH =
	"a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3";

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
						password: "${WEBDAV_APP_PASSWORD}",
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