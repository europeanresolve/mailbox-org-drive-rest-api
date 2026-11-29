export type FlatSheet = {
	name: string;
	keys: string[];
	rows: Record<string, unknown>[];
	order: number;
};

function isArraySheet(sheet: FlatSheet): boolean {
	return sheet.keys[0] === "id" && sheet.keys[1] === "index";
}

function depth(name: string): number {
	return (
		(name.match(/\(/g) ?? []).length + Math.max(0, name.split(".").length - 1)
	);
}

type ParsedName =
	| { kind: "field"; field: string }
	| { kind: "element-field"; base: string; index: number; field: string }
	| { kind: "element"; base: string; index: number };

function parseArraySheetName(name: string): ParsedName {
	const nested = name.match(/^(.+)\((\d+)\)\.(.+)$/);
	const nestedBase = nested?.[1];
	const nestedField = nested?.[3];
	if (nestedBase !== undefined && nestedField !== undefined && nested?.[2]) {
		return {
			kind: "element-field",
			base: nestedBase,
			index: Number(nested[2]),
			field: nestedField,
		};
	}
	const element = name.match(/^(.+)\((\d+)\)$/);
	const elementBase = element?.[1];
	if (elementBase !== undefined && element?.[2]) {
		return {
			kind: "element",
			base: elementBase,
			index: Number(element[2]),
		};
	}
	return { kind: "field", field: name };
}

function sortByIndex(
	rows: Record<string, unknown>[],
): Record<string, unknown>[] {
	return [...rows].sort((a, b) => {
		const ai = a.index;
		const bi = b.index;
		const an = typeof ai === "number";
		const bn = typeof bi === "number";
		if (an && bn) return (ai as number) - (bi as number);
		if (an) return -1;
		if (bn) return 1;
		return 0;
	});
}

function elementValue(keys: string[], row: Record<string, unknown>): unknown {
	const rest = keys.slice(2);
	if (rest.length === 1 && rest[0] === "value") {
		return row.value;
	}
	const out: Record<string, unknown> = {};
	for (const k of rest) {
		const v = row[k];
		out[k] = v === "" ? [] : v;
	}
	for (const [k, v] of Object.entries(row)) {
		if (k === "id" || k === "index") continue;
		if (Object.hasOwn(out, k)) continue;
		out[k] = v === "" ? [] : v;
	}
	return out;
}

function groupById(
	rows: Record<string, unknown>[],
	parentIds: Set<string>,
): Map<string, Record<string, unknown>[]> {
	const map = new Map<string, Record<string, unknown>[]>();
	for (const row of rows) {
		const id = String(row.id ?? "");
		if (!parentIds.has(id)) continue;
		const list = map.get(id);
		if (list === undefined) map.set(id, [row]);
		else list.push(row);
	}
	return map;
}

function findFieldParent(sheets: FlatSheet[], field: string): FlatSheet | null {
	for (const sheet of sheets) {
		if (sheet.keys.includes("id") && sheet.keys.includes(field)) {
			return sheet;
		}
	}
	return null;
}

function findSheetByName(sheets: FlatSheet[], name: string): FlatSheet | null {
	return sheets.find((s) => s.name === name) ?? null;
}

function buildArrayForId(
	keys: string[],
	rows: Record<string, unknown>[],
): unknown[] {
	return sortByIndex(rows).map((row) => elementValue(keys, row));
}

/** Inverse of mirror array sheets (D-10); joins on flat row keys before unflattening. */
export function joinArraySheets(sheets: FlatSheet[]): FlatSheet[] {
	const working = sheets.map((s) => ({
		...s,
		rows: s.rows.map((r) => ({ ...r })),
	}));
	const removed = new Set<string>();

	const candidates = working
		.filter(isArraySheet)
		.sort((a, b) => depth(b.name) - depth(a.name) || a.order - b.order);

	for (const cand of candidates) {
		const active = working.filter((s) => !removed.has(s.name));
		const parsed = parseArraySheetName(cand.name);

		if (parsed.kind === "field") {
			const parent = findFieldParent(active, parsed.field);
			if (parent === null) continue;
			const parentIds = new Set(parent.rows.map((r) => String(r.id ?? "")));
			const byId = groupById(cand.rows, parentIds);
			for (const row of parent.rows) {
				const id = String(row.id ?? "");
				row[parsed.field] = buildArrayForId(cand.keys, byId.get(id) ?? []);
			}
			removed.add(cand.name);
			continue;
		}

		if (parsed.kind === "element-field") {
			const parent = findSheetByName(active, parsed.base);
			if (parent === null || !isArraySheet(parent)) continue;
			const parentIds = new Set(
				parent.rows
					.filter((r) => r.index === parsed.index)
					.map((r) => String(r.id ?? "")),
			);
			const byId = groupById(cand.rows, parentIds);
			for (const row of parent.rows) {
				if (row.index !== parsed.index) continue;
				const id = String(row.id ?? "");
				row[parsed.field] = buildArrayForId(cand.keys, byId.get(id) ?? []);
			}
			removed.add(cand.name);
			continue;
		}

		const parent = findSheetByName(active, parsed.base);
		if (parent === null || !isArraySheet(parent)) continue;
		const parentIds = new Set(
			parent.rows
				.filter((r) => r.index === parsed.index)
				.map((r) => String(r.id ?? "")),
		);
		const byId = groupById(cand.rows, parentIds);
		for (const row of parent.rows) {
			if (row.index !== parsed.index) continue;
			const id = String(row.id ?? "");
			const inner = buildArrayForId(cand.keys, byId.get(id) ?? []);
			const valueKey = parent.keys[2];
			if (valueKey !== undefined) row[valueKey] = inner;
		}
		removed.add(cand.name);
	}

	return working.filter((s) => !removed.has(s.name));
}
