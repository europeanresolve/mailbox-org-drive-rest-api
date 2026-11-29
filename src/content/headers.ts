/** Excel column letter for a 1-based column index (1 → A, 27 → AA). */
export function columnLetter(oneBased: number): string {
	let n = oneBased;
	let s = "";
	while (n > 0) {
		const rem = (n - 1) % 26;
		s = String.fromCharCode(65 + rem) + s;
		n = Math.floor((n - 1) / 26);
	}
	return s;
}

/** Raw header row cells → stable keys (D-11). */
export function headerKeys(raw: unknown[], columnCount: number): string[] {
	const literalHeaders = new Set<string>();
	for (let c = 0; c < columnCount; c++) {
		const cell = raw[c];
		const text = cell === null || cell === undefined ? "" : String(cell).trim();
		if (text !== "") literalHeaders.add(text);
	}
	const used = new Set<string>();
	const out: string[] = [];
	for (let c = 0; c < columnCount; c++) {
		const cell = raw[c];
		const text = cell === null || cell === undefined ? "" : String(cell).trim();
		let key = text === "" ? columnLetter(c + 1) : text;
		if (used.has(key)) {
			let n = 2;
			for (;;) {
				const candidate = `${key}_${n}`;
				if (!used.has(candidate) && !literalHeaders.has(candidate)) {
					key = candidate;
					break;
				}
				n += 1;
			}
		}
		used.add(key);
		out.push(key);
	}
	return out;
}

export type RecordShapePlan =
	| { ok: true; paths: string[][] }
	| { ok: false; error: string };

/** Detect dotted-path conflicts and empty segments (D-09, D-13). */
export function planRecordShape(keys: string[]): RecordShapePlan {
	const paths: string[][] = [];
	const fullKeys: string[] = [];

	for (const key of keys) {
		const segments = key.split(".");
		for (const seg of segments) {
			if (seg === "") {
				return { ok: false, error: `empty segment in header: ${key}` };
			}
		}
		const full = segments.join(".");
		for (const existing of fullKeys) {
			if (existing === full) continue;
			if (full.startsWith(`${existing}.`) || existing.startsWith(`${full}.`)) {
				const a = existing.length < full.length ? existing : full;
				const b = existing.length < full.length ? full : existing;
				return { ok: false, error: `conflicting headers: ${a}, ${b}` };
			}
		}
		fullKeys.push(full);
		paths.push(segments);
	}
	return { ok: true, paths };
}

function define(
	target: Record<string, unknown>,
	key: string,
	value: unknown,
): void {
	Object.defineProperty(target, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}

/** Unflatten one row; every key is an own data property (T-04-13). */
export function buildRecord(
	paths: string[][],
	values: unknown[],
): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (let i = 0; i < paths.length; i++) {
		const path = paths[i];
		if (path === undefined) continue;
		const value = values[i];
		let target = result;
		for (let j = 0; j < path.length - 1; j++) {
			const seg = path[j];
			if (seg === undefined) continue;
			if (!Object.hasOwn(target, seg)) {
				const nested: Record<string, unknown> = {};
				define(target, seg, nested);
				target = nested;
			} else {
				const next = target[seg];
				if (typeof next === "object" && next !== null && !Array.isArray(next)) {
					target = next as Record<string, unknown>;
				} else {
					const nested: Record<string, unknown> = {};
					define(target, seg, nested);
					target = nested;
				}
			}
		}
		const leaf = path.at(-1);
		if (leaf === undefined) continue;
		define(target, leaf, value);
	}
	return result;
}
