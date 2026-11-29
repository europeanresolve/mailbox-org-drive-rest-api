import { createHash } from "node:crypto";
import { mirrorFolders } from "../mirror/path.ts";
import { StorageError } from "../storage/errors.ts";
import type { WritableMount } from "../storage/mount-view.ts";

export const IMAGE_TYPES: Record<
	string,
	{ readonly ext: string; readonly contentType: string }
> = {
	"image/png": { ext: "png", contentType: "image/png" },
	"image/jpeg": { ext: "jpg", contentType: "image/jpeg" },
	"image/gif": { ext: "gif", contentType: "image/gif" },
	"image/webp": { ext: "webp", contentType: "image/webp" },
	"image/bmp": { ext: "bmp", contentType: "image/bmp" },
};

export type ImageRecord = {
	readonly file: string;
	readonly sha256: string;
	readonly contentType: string;
};

export type ImageSink = {
	write(file: string, bytes: Buffer, contentType: string): Promise<boolean>;
	finish(): Promise<{ images: ImageRecord[]; incomplete: boolean }>;
};

function sha256Hex(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex");
}

async function ensureParents(
	view: WritableMount,
	fileRel: string,
): Promise<void> {
	const dir =
		fileRel.lastIndexOf("/") === -1
			? ""
			: fileRel.slice(0, fileRel.lastIndexOf("/"));
	const dirs =
		dir.length === 0
			? []
			: [...mirrorFolders(dir), dir].filter(
					(value, index, all) => all.indexOf(value) === index,
				);
	for (const path of dirs) {
		try {
			await view.mkdir(path);
		} catch (error) {
			if (error instanceof StorageError && error.kind === "conflict") continue;
			throw error;
		}
	}
}

export function documentImageUrlBase(mount: string, path: string): string {
	const encoded = path
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
	return `/v1/${mount}/${encoded}/images`;
}

export async function createImageSink(
	view: WritableMount,
	folder: string,
	previous: readonly ImageRecord[],
	log: { warn: (fields: object, msg: string) => void },
): Promise<ImageSink> {
	const previousByFile = new Map(previous.map((row) => [row.file, row]));
	let listed: string[] = [];
	let listBroken = false;

	try {
		const entries = await view.list(folder);
		listed = entries
			.filter((entry) => entry.kind === "file")
			.map((entry) => entry.name);
	} catch (error) {
		if (error instanceof StorageError && error.kind === "not-found") {
			listed = [];
		} else if (error instanceof StorageError) {
			listBroken = true;
			log.warn({ err: { kind: error.kind } }, "image folder list failed");
		} else {
			throw error;
		}
	}

	const listedSet = new Set(listed);
	const written = new Set<string>();
	const records: ImageRecord[] = [];
	let writeFailed = false;

	return {
		async write(file, bytes, contentType): Promise<boolean> {
			if (listBroken) {
				writeFailed = true;
				return false;
			}
			const sha256 = sha256Hex(bytes);
			const rel = `${folder}/${file}`;
			const prior = previousByFile.get(file);
			if (prior?.sha256 === sha256 && listedSet.has(file)) {
				records.push({ file, sha256, contentType });
				written.add(file);
				return true;
			}
			try {
				await ensureParents(view, rel);
				await view.write(rel, bytes);
				records.push({ file, sha256, contentType });
				written.add(file);
				listedSet.add(file);
				return true;
			} catch (error) {
				writeFailed = true;
				if (error instanceof StorageError) {
					log.warn({ err: { kind: error.kind } }, "image write failed");
				}
				return false;
			}
		},
		async finish(): Promise<{ images: ImageRecord[]; incomplete: boolean }> {
			if (listBroken || writeFailed) {
				return { images: records, incomplete: true };
			}
			for (const name of listed) {
				if (written.has(name)) continue;
				try {
					await view.delete(`${folder}/${name}`);
				} catch (error) {
					if (error instanceof StorageError) {
						log.warn({ err: { kind: error.kind } }, "image delete failed");
						return { images: records, incomplete: true };
					}
					throw error;
				}
			}
			return { images: records, incomplete: false };
		},
	};
}
