import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { buildApp } from "../../src/app.ts";
import { DEFAULT_LIMIT, MAX_LIMIT } from "../../src/collections/list-query.ts";
import { ConfigError, loadConfig } from "../../src/config/load.ts";

// biome-ignore lint/suspicious/noExplicitAny: the test walks an untyped JSON document
type Json = Record<string, any>;

const CONTACT_SCHEMA = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	type: "object",
	additionalProperties: false,
	required: ["name", "email", "status"],
	properties: {
		name: { type: "string", maxLength: 100 },
		email: { type: "string", maxLength: 254, format: "email" },
		status: { type: "string", maxLength: 20 },
		address: { $ref: "#/$defs/address" },
	},
	$defs: {
		address: {
			type: "object",
			additionalProperties: false,
			properties: { city: { type: "string", maxLength: 50 } },
		},
	},
};

const STAFF_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: { name: { type: "string", maxLength: 100 } },
};

const COLLECTIONS = {
	contact: {
		schema: CONTACT_SCHEMA,
		operations: {
			create: "anonymous",
			get: "apiKey",
			list: "apiKey",
			patch: "apiKey",
		},
		indexes: ["status"],
		cors: { origins: ["https://www.example.org"] },
	},
	staff: {
		schema: STAFF_SCHEMA,
		operations: { create: "apiKey", delete: "apiKey" },
	},
};

function writeConfig(
	server: Record<string, unknown> | undefined,
	collections: Record<string, unknown> | undefined,
	options: { mirror?: boolean } = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "snook-docs-"));
	try {
		const file = join(dir, "config.yaml");
		const includeMirror = options.mirror !== false;
		writeFileSync(
			file,
			stringify({
				...(server ? { server } : {}),
				mongo: { uri: "mongodb://127.0.0.1:1/docs" },
				storage: {
					webdav: {
						url: "http://localhost:8080",
						username: "u",
						password: "p",
					},
				},
				mounts: { live: { path: "/live", mode: "read-write" } },
				...(includeMirror ? { mirror: { mount: "live" } } : {}),
				...(collections ? { collections } : {}),
			}),
		);
		return loadConfig({ CONFIG_FILE: file });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** The Mongo client connects lazily and no request here reaches it. */
function docsApp(
	server?: Record<string, unknown>,
	collections: Record<string, unknown> | null = COLLECTIONS,
	mirror = true,
) {
	const config = writeConfig(server, collections ?? undefined, { mirror });
	const db = new MongoClient(config.mongo.uri).db();
	return buildApp({
		logger: { level: "silent" },
		checks: { mongoPing: async () => {}, driveState: () => "up" },
		collections: { config, db },
		docs: config.server.docs,
	});
}

async function documentOf(
	server: Record<string, unknown> | undefined = { docs: true },
	collections: Record<string, unknown> | null = COLLECTIONS,
	mirror = true,
): Promise<{ text: string; doc: Json }> {
	const app = docsApp(server, collections, mirror);
	try {
		const res = await app.inject({ method: "GET", url: "/docs/json" });
		expect(res.statusCode).toBe(200);
		return { text: res.body, doc: res.json() };
	} finally {
		await app.close();
	}
}

/** Every $ref in the document, walked without following it. */
function refsIn(node: unknown, found: string[] = []): string[] {
	if (Array.isArray(node)) {
		for (const item of node) refsIn(item, found);
	} else if (typeof node === "object" && node !== null) {
		for (const [key, value] of Object.entries(node)) {
			if (key === "$ref" && typeof value === "string") found.push(value);
			else refsIn(value, found);
		}
	}
	return found;
}

function resolve(doc: Json, ref: string): unknown {
	if (!ref.startsWith("#")) return undefined;
	let node: unknown = doc;
	for (const raw of ref.slice(1).split("/").slice(1)) {
		const segment = raw.replaceAll("~1", "/").replaceAll("~0", "~");
		if (typeof node !== "object" || node === null || !(segment in node)) {
			return undefined;
		}
		node = (node as Json)[segment];
	}
	return node;
}

describe("server.docs config key", () => {
	it("defaults to false and accepts true", () => {
		expect(writeConfig(undefined, undefined).server.docs).toBe(false);
		expect(writeConfig({ docs: true }, undefined).server.docs).toBe(true);
	});

	it("rejects a non-boolean with schema.type at /server/docs", () => {
		try {
			writeConfig({ docs: "yes" }, undefined);
			expect.fail("expected a ConfigError");
		} catch (error) {
			if (!(error instanceof ConfigError)) throw error;
			expect(
				error.issues.map((issue) => `${issue.code} ${issue.at}`),
			).toContain("schema.type /server/docs");
		}
	});
});

describe("docs switched off (the default)", () => {
	it("answers /docs and /docs/json with a 404 problem+json", async () => {
		const app = docsApp(undefined);
		try {
			for (const url of ["/docs", "/docs/json", "/docs/yaml"]) {
				const res = await app.inject({ method: "GET", url });
				expect(res.statusCode).toBe(404);
				expect(res.headers["content-type"]).toMatch(
					/^application\/problem\+json/,
				);
			}
		} finally {
			await app.close();
		}
	});
});

describe("GET /docs/json", () => {
	it("is an OpenAPI 3.1.0 document with a bearer security scheme", async () => {
		const { doc } = await documentOf();
		expect(doc.openapi).toBe("3.1.0");
		expect(doc.info.title).toBe("mailbox-org-drive-rest-api");
		expect(doc.info.version).toEqual(expect.any(String));
		expect(doc.components.securitySchemes.bearerAuth).toEqual({
			type: "http",
			scheme: "bearer",
		});
	});

	it("lists exactly the configured routes and operations", async () => {
		const { doc } = await documentOf();
		expect(Object.keys(doc.paths)).toEqual([
			"/health",
			"/ready",
			"/mirror/status",
			"/mirror",
			"/v1/contact",
			"/v1/contact/{id}",
			"/v1/staff",
			"/v1/staff/{id}",
		]);
		const methods = (path: string) => Object.keys(doc.paths[path]).sort();
		expect(methods("/v1/contact")).toEqual(["get", "post"]);
		expect(methods("/v1/contact/{id}")).toEqual(["get", "patch"]);
		expect(methods("/v1/staff")).toEqual(["post"]);
		expect(methods("/v1/staff/{id}")).toEqual(["delete"]);
		for (const path of Object.keys(doc.paths)) {
			expect(path).not.toContain("*");
			expect(path).not.toContain("/docs");
		}
	});

	it("generates the component schemas from config, in config order", async () => {
		const { doc } = await documentOf();
		expect(Object.keys(doc.components.schemas)).toEqual([
			"contact.input",
			"contact.record",
			"contact.page",
			"staff.input",
			"staff.record",
			"staff.page",
			"MirrorStatus",
			"AnonymousCreated",
			"Problem",
		]);
		expect(doc.components.schemas["contact.input"]).toEqual({
			...CONTACT_SCHEMA,
			properties: {
				...CONTACT_SCHEMA.properties,
				address: {
					$ref: "#/components/schemas/contact.input/$defs/address",
				},
			},
		});
		expect(doc.components.schemas["staff.input"]).toEqual(STAFF_SCHEMA);
		const record = doc.components.schemas["contact.record"];
		expect(Object.keys(record.properties)).toEqual(
			expect.arrayContaining(["name", "email", "status", "id"]),
		);
		expect(record.required).toEqual(
			expect.arrayContaining(["name", "id", "createdAt", "updatedAt"]),
		);
		expect(doc.components.schemas["contact.page"].properties.items).toEqual({
			type: "array",
			items: { $ref: "#/components/schemas/contact.record" },
		});
	});

	it("documents anonymous create: no security, id and createdAt only, Idempotency-Key", async () => {
		const { doc } = await documentOf();
		const post = doc.paths["/v1/contact"].post;
		expect(post.security).toEqual([]);
		expect(post.responses["201"].content["application/json"].schema).toEqual({
			$ref: "#/components/schemas/AnonymousCreated",
		});
		expect(post.requestBody.content["application/json"].schema).toEqual({
			$ref: "#/components/schemas/contact.input",
		});
		const key = post.parameters.find((p: Json) => p.name === "Idempotency-Key");
		expect(key).toMatchObject({ in: "header", required: false });
		for (const status of ["400", "403", "409", "413", "415", "422", "429"]) {
			expect(post.responses[status], status).toBeDefined();
		}
		expect(post.responses["401"]).toBeUndefined();
	});

	it("documents apiKey operations with bearerAuth, 401 and 403", async () => {
		const { doc } = await documentOf();
		const get = doc.paths["/v1/contact/{id}"].get;
		expect(get.security).toEqual([{ bearerAuth: [] }]);
		expect(get.responses["200"].content["application/json"].schema).toEqual({
			$ref: "#/components/schemas/contact.record",
		});
		expect(get.parameters).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "id", in: "path", required: true }),
			]),
		);
		for (const status of ["401", "403", "404"]) {
			expect(get.responses[status], status).toBeDefined();
		}
		expect(get.responses["429"]).toBeUndefined();
		const staffPost = doc.paths["/v1/staff"].post;
		expect(staffPost.security).toEqual([{ bearerAuth: [] }]);
		expect(
			staffPost.responses["201"].content["application/json"].schema,
		).toEqual({ $ref: "#/components/schemas/staff.record" });
	});

	it("documents PATCH as merge-patch with If-Match, and delete as 204", async () => {
		const { doc } = await documentOf();
		const patch = doc.paths["/v1/contact/{id}"].patch;
		expect(Object.keys(patch.requestBody.content)).toEqual([
			"application/merge-patch+json",
		]);
		expect(patch.parameters).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "If-Match", in: "header" }),
			]),
		);
		for (const status of ["400", "404", "412", "413", "415"]) {
			expect(patch.responses[status], status).toBeDefined();
		}
		const remove = doc.paths["/v1/staff/{id}"].delete;
		expect(remove.responses["204"]).toBeDefined();
		expect(remove.responses["204"].content).toBeUndefined();
		expect(remove.requestBody).toBeUndefined();
	});

	it("gives every error status a problem+json body", async () => {
		const { doc } = await documentOf();
		let seen = 0;
		for (const [path, item] of Object.entries<Json>(doc.paths)) {
			if (!path.startsWith("/v1/")) continue;
			for (const operation of Object.values<Json>(item)) {
				for (const [status, response] of Object.entries<Json>(
					operation.responses,
				)) {
					if (Number(status) < 400) continue;
					seen++;
					expect(Object.keys(response.content)).toEqual([
						"application/problem+json",
					]);
					expect(response.content["application/problem+json"].schema).toEqual({
						$ref: "#/components/schemas/Problem",
					});
				}
			}
		}
		expect(seen).toBeGreaterThan(10);
	});

	it("documents list limit from the constants, cursor, sort and the indexed fields", async () => {
		const { doc } = await documentOf();
		const list = doc.paths["/v1/contact"].get;
		const param = (name: string) =>
			list.parameters.find((p: Json) => p.name === name);
		expect(param("limit").schema).toMatchObject({
			type: "integer",
			minimum: 1,
			maximum: MAX_LIMIT,
			default: DEFAULT_LIMIT,
		});
		expect(MAX_LIMIT).toBe(200);
		expect(DEFAULT_LIMIT).toBe(50);
		expect(param("cursor")).toMatchObject({ in: "query", required: false });
		expect(param("sort").schema.enum).toEqual(
			expect.arrayContaining(["createdAt", "-createdAt", "status", "-status"]),
		);
		expect(param("status")).toMatchObject({ in: "query" });
		expect(param("status").schema.type).toBe("string");
		expect(param("status.gte")).toBeDefined();
		expect(list.responses["200"].content["application/json"].schema).toEqual({
			$ref: "#/components/schemas/contact.page",
		});
	});

	it("resolves every $ref inside the document", async () => {
		const { doc } = await documentOf();
		const refs = refsIn(doc);
		expect(refs.length).toBeGreaterThan(10);
		expect(refs).toContain("#/components/schemas/contact.input/$defs/address");
		for (const ref of refs) {
			expect(resolve(doc, ref), ref).toBeDefined();
		}
	});

	it("is byte-identical across two runs", async () => {
		const first = await documentOf();
		const second = await documentOf();
		expect(first.text).toBe(second.text);
	});

	it("with no collections has only health, ready and mirror operator routes", async () => {
		const { doc } = await documentOf({ docs: true }, null);
		expect(Object.keys(doc.paths)).toEqual([
			"/health",
			"/ready",
			"/mirror/status",
			"/mirror",
		]);
		expect(doc.openapi).toBe("3.1.0");
		expect(doc.components.securitySchemes.bearerAuth).toBeDefined();
	});
});

const NESTED_SIGNUPS_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: { email: { type: "string", maxLength: 254 } },
};

describe("nested collection OpenAPI names (03-06)", () => {
	const nestedCollections = {
		events: {
			schema: NESTED_SIGNUPS_SCHEMA,
			operations: { create: "anonymous", get: "apiKey" },
		},
		"events/2026/signups": {
			schema: NESTED_SIGNUPS_SCHEMA,
			operations: { create: "anonymous", get: "apiKey", list: "apiKey" },
		},
	};

	it("lists nested paths and encodes slash in component and operationId keys", async () => {
		const { doc } = await documentOf({ docs: true }, nestedCollections);
		expect(doc.paths["/v1/events/2026/signups"]?.post).toBeDefined();
		expect(doc.paths["/v1/events/2026/signups/{id}"]?.get).toBeDefined();
		const components = doc.components.schemas;
		expect(components["events_2026_signups.input"]).toBeDefined();
		expect(components["events_2026_signups.record"]).toBeDefined();
		expect(components["events_2026_signups.page"]).toBeDefined();
		expect(doc.paths["/v1/events/2026/signups"]?.post?.operationId).toBe(
			"events_2026_signups.create",
		);
		const keyPattern = /^[a-zA-Z0-9._-]+$/;
		for (const name of Object.keys(components)) {
			expect(name, name).toMatch(keyPattern);
		}
	});
});

const MIRROR_STATUS_FIELDS = [
	"name",
	"lastMirroredAt",
	"lagSeconds",
	"pendingWrites",
	"failures",
	"lastError",
	"nextAttemptAt",
	"externalChangeAt",
	"externalChanges",
] as const;

describe("mirror operator OpenAPI (03-08)", () => {
	it("documents /mirror/status and POST /mirror when mirror is configured", async () => {
		const { doc } = await documentOf();
		const status = doc.paths["/mirror/status"]?.get;
		expect(status.security).toEqual([{ bearerAuth: [] }]);
		for (const statusCode of ["200", "401", "403"]) {
			expect(status.responses[statusCode], statusCode).toBeDefined();
		}
		const statusSchema =
			status.responses["200"].content["application/json"].schema;
		expect(statusSchema.properties.collections.items).toEqual({
			$ref: "#/components/schemas/MirrorStatus",
		});
		expect(doc.components.schemas.MirrorStatus.required.sort()).toEqual(
			[...MIRROR_STATUS_FIELDS].sort(),
		);

		const rebuild = doc.paths["/mirror"]?.post;
		expect(rebuild.security).toEqual([{ bearerAuth: [] }]);
		const collectionParam = rebuild.parameters?.find(
			(p: Json) => p.name === "collection",
		);
		expect(collectionParam).toMatchObject({ in: "query", required: false });
		for (const statusCode of ["202", "401", "403", "404"]) {
			expect(rebuild.responses[statusCode], statusCode).toBeDefined();
		}
	});

	it("omits mirror operator paths when mirror is not configured", async () => {
		const { doc } = await documentOf({ docs: true }, null, false);
		expect(doc.paths["/mirror/status"]).toBeUndefined();
		expect(doc.paths["/mirror"]).toBeUndefined();
		expect(doc.components.schemas.MirrorStatus).toBeUndefined();
	});
});

function writeContentDocsConfig(
	corsOnAnonymous: boolean,
): ReturnType<typeof loadConfig> {
	const dir = mkdtempSync(join(tmpdir(), "snook-docs-content-"));
	try {
		const file = join(dir, "config.yaml");
		writeFileSync(
			file,
			stringify({
				server: { docs: true },
				mongo: { uri: "mongodb://127.0.0.1:1/docs" },
				storage: {
					webdav: {
						url: "http://localhost:8080",
						username: "u",
						password: "p",
					},
				},
				mounts: {
					content: {
						path: "/content",
						mode: "read",
						policy: "anonymous",
						...(corsOnAnonymous
							? { cors: { origins: ["https://www.example.org"] } }
							: {}),
					},
					private: {
						path: "/private",
						mode: "read",
						policy: "apiKey",
					},
					forms: { path: "/forms", mode: "read-write" },
				},
			}),
		);
		return loadConfig({ CONFIG_FILE: file });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

async function contentDocumentOf(
	corsOnAnonymous = true,
): Promise<{ doc: Json }> {
	const config = writeContentDocsConfig(corsOnAnonymous);
	const db = new MongoClient(config.mongo.uri).db();
	const app = buildApp({
		logger: { level: "silent" },
		checks: { mongoPing: async () => {}, driveState: () => "up" },
		collections: { config, db },
		docs: config.server.docs,
	});
	try {
		const res = await app.inject({ method: "GET", url: "/docs/json" });
		expect(res.statusCode).toBe(200);
		return { doc: res.json() as Json };
	} finally {
		await app.close();
	}
}

function contentGet(doc: Json, path: string): Json {
	return doc.paths[path]?.get;
}

describe("read-only content OpenAPI (04-10)", () => {
	it("documents served mounts and POST /cache/refresh, not unserved mounts", async () => {
		const { doc } = await contentDocumentOf();
		expect(doc.paths["/v1/content/"]?.get).toBeDefined();
		expect(doc.paths["/v1/content/{path}"]?.get).toBeDefined();
		expect(doc.paths["/v1/private/"]?.get).toBeDefined();
		expect(doc.paths["/v1/private/{path}"]?.get).toBeDefined();
		expect(doc.paths["/v1/forms"]).toBeUndefined();
		expect(doc.paths["/v1/forms/"]).toBeUndefined();
		expect(doc.paths["/cache/refresh"]?.post).toBeDefined();
	});

	it("applies policy-specific security and error responses on content GET", async () => {
		const { doc } = await contentDocumentOf(true);
		const anon = contentGet(doc, "/v1/content/");
		expect(anon.security).toEqual([]);
		expect(anon.responses["401"]).toBeUndefined();
		expect(anon.responses["429"]).toBeDefined();
		expect(anon.responses["403"]).toBeDefined();

		const anonPath = contentGet(doc, "/v1/content/{path}");
		const pathParam = anonPath.parameters?.find(
			(p: Json) => p.name === "path" && p.in === "path",
		);
		expect(pathParam?.required).toBe(true);
		expect(String(pathParam?.description ?? "")).toMatch(/\/|\.xlsx|\.docx/i);

		const keyed = contentGet(doc, "/v1/private/");
		expect(keyed.security).toEqual([{ bearerAuth: [] }]);
		expect(keyed.responses["401"]).toBeDefined();
		expect(keyed.responses["403"]).toBeDefined();
		expect(keyed.responses["429"]).toBeUndefined();
	});

	it("omits CORS 403 on anonymous mounts without an allow-list (option b)", async () => {
		const { doc } = await contentDocumentOf(false);
		const anon = contentGet(doc, "/v1/content/");
		const codes403 = (Object.values(doc.paths) as Json[])
			.flatMap((item) => Object.values(item as Json))
			.filter((op: Json) => op?.responses?.["403"] !== undefined);
		expect(anon.responses["403"]).toBeUndefined();
		expect(
			codes403.some(
				(op: Json) =>
					op?.security?.length === 0 && op?.responses?.["403"] !== undefined,
			),
		).toBe(false);
	});

	it("documents download, JSON oneOf, binary media types, and status codes", async () => {
		const { doc } = await contentDocumentOf();
		const get = contentGet(doc, "/v1/content/{path}");
		const download = get.parameters?.find((p: Json) => p.name === "download");
		expect(download?.in).toBe("query");
		const ok = get.responses["200"];
		expect(ok.content["application/json"].schema.oneOf).toEqual(
			expect.arrayContaining([
				{ $ref: "#/components/schemas/Listing" },
				{ $ref: "#/components/schemas/Workbook" },
				{ $ref: "#/components/schemas/Sheet" },
				{ $ref: "#/components/schemas/Document" },
			]),
		);
		expect(ok.content["application/octet-stream"]).toBeDefined();
		expect(ok.content["image/*"]).toBeDefined();
		for (const code of ["304", "404", "500", "502", "503"]) {
			expect(get.responses[code], code).toBeDefined();
		}
		expect(get.responses["500"].content["application/json"].schema).toEqual({
			$ref: "#/components/schemas/ContentFailure",
		});
	});

	it("documents POST /cache/refresh with a closed body", async () => {
		const { doc } = await contentDocumentOf();
		const refresh = doc.paths["/cache/refresh"]?.post;
		expect(refresh.security).toEqual([{ bearerAuth: [] }]);
		const schema =
			refresh.requestBody.content["application/json"].schema.properties;
		expect(Object.keys(schema).sort()).toEqual(["mount", "path"]);
		expect(
			refresh.requestBody.content["application/json"].schema,
		).toMatchObject({
			type: "object",
			additionalProperties: false,
			required: ["mount", "path"],
			properties: {
				mount: { type: "string" },
				path: { type: "string" },
			},
		});
		for (const code of ["200", "400", "401", "403", "404", "500", "503"]) {
			expect(refresh.responses[code], code).toBeDefined();
		}
	});

	it("omits content paths when no mount has a policy", async () => {
		const { doc } = await documentOf({ docs: true }, null, false);
		for (const path of Object.keys(doc.paths)) {
			expect(path).not.toMatch(/^\/v1\/(content|private)/);
		}
		expect(doc.paths["/cache/refresh"]).toBeUndefined();
	});
});

describe("GET /docs", () => {
	it("serves the UI as text/html", async () => {
		const app = docsApp({ docs: true });
		try {
			const res = await app.inject({ method: "GET", url: "/docs" });
			expect(res.statusCode).toBe(200);
			expect(res.headers["content-type"]).toMatch(/^text\/html/);
			expect(res.body).not.toMatch(/https?:\/\/(?!localhost)[a-z.-]+\/.*\.js/);
		} finally {
			await app.close();
		}
	});
});
