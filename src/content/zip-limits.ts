import { inflateRawSync } from "node:zlib";
import type { Config } from "../config/schema.ts";

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_SEARCH = 65_557;

export type ZipVerdict =
	| { ok: true }
	| { ok: false; limit: true; message: string }
	| { ok: false; limit: false };

type Reader = {
	u16: (off: number) => number;
	u32: (off: number) => number;
	inBounds: (off: number, size: number) => boolean;
};

function reader(buf: Buffer): Reader | null {
	const inBounds = (off: number, size: number) =>
		off >= 0 && size >= 0 && off + size <= buf.length;
	return {
		u16: (off) => {
			if (!inBounds(off, 2)) return 0;
			return buf.readUInt16LE(off);
		},
		u32: (off) => {
			if (!inBounds(off, 4)) return 0;
			return buf.readUInt32LE(off);
		},
		inBounds,
	};
}

function findEocd(buf: Buffer): number {
	const start = Math.max(0, buf.length - EOCD_SEARCH);
	for (let pos = buf.length - 22; pos >= start; pos--) {
		if (buf.readUInt32LE(pos) === EOCD_SIG) return pos;
	}
	return -1;
}

function zip64Value16(value: number): boolean {
	return value === 0xffff;
}

function zip64Value32(value: number): boolean {
	return value === 0xffff_ffff;
}

function verifyEntry(
	buf: Buffer,
	r: Reader,
	localOffset: number,
	method: number,
	declaredCompressed: number,
	declaredUncompressed: number,
): ZipVerdict | "unsupported" | "corrupt" {
	if (!r.inBounds(localOffset, 30)) return "corrupt";
	if (r.u32(localOffset) !== LOCAL_SIG) return "corrupt";
	const nameLen = r.u16(localOffset + 26);
	const extraLen = r.u16(localOffset + 28);
	const dataOff = localOffset + 30 + nameLen + extraLen;
	if (!r.inBounds(dataOff, declaredCompressed)) return "corrupt";

	if (method === 0) {
		if (declaredCompressed !== declaredUncompressed) {
			return {
				ok: false,
				limit: true,
				message: "an entry inflates beyond its declared size",
			};
		}
		const slice = buf.subarray(dataOff, dataOff + declaredCompressed);
		if (slice.length !== declaredUncompressed) {
			return {
				ok: false,
				limit: true,
				message: "an entry inflates beyond its declared size",
			};
		}
		return { ok: true };
	}

	if (method === 8) {
		const slice = buf.subarray(dataOff, dataOff + declaredCompressed);
		try {
			const inflated = inflateRawSync(slice, {
				maxOutputLength: Math.max(declaredUncompressed, 1),
			});
			if (inflated.length !== declaredUncompressed) {
				return {
					ok: false,
					limit: true,
					message: "an entry inflates beyond its declared size",
				};
			}
		} catch {
			return {
				ok: false,
				limit: true,
				message: "an entry inflates beyond its declared size",
			};
		}
		return { ok: true };
	}

	return "unsupported";
}

export function inspectZip(
	buffer: Buffer,
	limits: Config["limits"],
): ZipVerdict {
	if (buffer.length < 22) return { ok: false, limit: false };

	const r = reader(buffer);
	if (r === null) return { ok: false, limit: false };

	const eocdPos = findEocd(buffer);
	if (eocdPos < 0 || !r.inBounds(eocdPos, 22)) {
		return { ok: false, limit: false };
	}

	const diskEntries = r.u16(eocdPos + 8);
	const totalEntries = r.u16(eocdPos + 10);
	if (zip64Value16(diskEntries) || zip64Value16(totalEntries)) {
		return {
			ok: false,
			limit: true,
			message: "file uses zip64, which is not supported",
		};
	}

	const centralSize = r.u32(eocdPos + 12);
	const centralOffset = r.u32(eocdPos + 16);
	if (zip64Value32(centralSize) || zip64Value32(centralOffset)) {
		return {
			ok: false,
			limit: true,
			message: "file uses zip64, which is not supported",
		};
	}

	if (!r.inBounds(centralOffset, centralSize) || diskEntries !== totalEntries) {
		return { ok: false, limit: false };
	}

	let totalUncompressed = 0;
	let pos = centralOffset;
	const entryCount = totalEntries;

	for (let i = 0; i < entryCount; i++) {
		if (!r.inBounds(pos, 46)) return { ok: false, limit: false };
		if (r.u32(pos) !== CENTRAL_SIG) return { ok: false, limit: false };

		const method = r.u16(pos + 10);
		const compressed = r.u32(pos + 20);
		const uncompressed = r.u32(pos + 24);
		const nameLen = r.u16(pos + 28);
		const extraLen = r.u16(pos + 30);
		const commentLen = r.u16(pos + 32);
		const localOffset = r.u32(pos + 42);

		if (
			zip64Value32(compressed) ||
			zip64Value32(uncompressed) ||
			zip64Value32(localOffset)
		) {
			return {
				ok: false,
				limit: true,
				message: "file uses zip64, which is not supported",
			};
		}

		const entryEnd = pos + 46 + nameLen + extraLen + commentLen;
		if (!r.inBounds(pos, 46 + nameLen + extraLen + commentLen)) {
			return { ok: false, limit: false };
		}

		if (method !== 0 && method !== 8) {
			return { ok: false, limit: false };
		}

		totalUncompressed += uncompressed;
		if (totalUncompressed > limits.maxUncompressedBytes) {
			return {
				ok: false,
				limit: true,
				message: `uncompressed size exceeds maxUncompressedBytes (${limits.maxUncompressedBytes} bytes)`,
			};
		}

		const ratioBound = limits.maxCompressionRatio * Math.max(compressed, 1);
		if (uncompressed > ratioBound) {
			return {
				ok: false,
				limit: true,
				message: `an entry exceeds maxCompressionRatio (${limits.maxCompressionRatio})`,
			};
		}

		if (method === 0 && compressed === 0 && uncompressed > 0) {
			return {
				ok: false,
				limit: true,
				message: "an entry inflates beyond its declared size",
			};
		}

		const verified = verifyEntry(
			buffer,
			r,
			localOffset,
			method,
			compressed,
			uncompressed,
		);
		if (verified === "corrupt" || verified === "unsupported") {
			return { ok: false, limit: false };
		}
		if (verified.ok === false) return verified;

		pos = entryEnd;
	}

	if (pos !== centralOffset + centralSize) {
		return { ok: false, limit: false };
	}

	return { ok: true };
}
