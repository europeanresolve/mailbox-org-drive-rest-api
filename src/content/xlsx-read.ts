import ExcelJS from "exceljs";
import { type FlatSheet, joinArraySheets } from "./array-join.ts";
import { buildRecord, headerKeys, planRecordShape } from "./headers.ts";

export type ParsedContent = { failed: boolean; payload: unknown };

function cellNumFmt(cell: ExcelJS.Cell): string | undefined {
	return cell.numFmt ?? cell.style?.numFmt;
}

function formatDate(value: Date, numFmt: string | undefined): string {
	const fmt = numFmt ?? "";
	const hasTime =
		fmt.length === 0
			? value.getUTCHours() !== 0 ||
				value.getUTCMinutes() !== 0 ||
				value.getUTCSeconds() !== 0 ||
				value.getUTCMilliseconds() !== 0
			: /\bh{1,2}[:_\s]|h{1,2}:m|am\/pm/i.test(fmt);
	if (!hasTime) {
		const y = value.getUTCFullYear();
		const m = String(value.getUTCMonth() + 1).padStart(2, "0");
		const d = String(value.getUTCDate()).padStart(2, "0");
		return `${y}-${m}-${d}`;
	}
	return value.toISOString();
}

function readCell(cell: ExcelJS.Cell): unknown {
	if (cell.type === ExcelJS.ValueType.Merge) return null;
	const value = cell.value;

	switch (cell.type) {
		case ExcelJS.ValueType.Number:
			return value as number;
		case ExcelJS.ValueType.Boolean:
			return value as boolean;
		case ExcelJS.ValueType.String:
		case ExcelJS.ValueType.SharedString:
			return String(value);
		case ExcelJS.ValueType.Date:
			return formatDate(value as Date, cellNumFmt(cell));
		case ExcelJS.ValueType.Formula: {
			const formula = value as ExcelJS.CellFormulaValue;
			const result = formula.result;
			if (result instanceof Date) {
				return formatDate(result, cellNumFmt(cell));
			}
			if (result === null || result === undefined) return null;
			return result;
		}
		case ExcelJS.ValueType.RichText: {
			const rich = value as ExcelJS.CellRichTextValue;
			return rich.richText.map((part) => part.text).join("");
		}
		case ExcelJS.ValueType.Hyperlink: {
			const link = value as ExcelJS.CellHyperlinkValue;
			return link.text ?? String(link.hyperlink ?? "");
		}
		case ExcelJS.ValueType.Error: {
			const err = value as ExcelJS.CellErrorValue;
			return err.error ?? String(value);
		}
		default:
			if (value === null || value === undefined || value === "") return null;
			if (value instanceof Date) return formatDate(value, cellNumFmt(cell));
			if (typeof value === "number" || typeof value === "boolean") {
				return value;
			}
			return String(value);
	}
}

function rowHasData(row: ExcelJS.Row, columnCount: number): boolean {
	for (let c = 1; c <= columnCount; c++) {
		const cell = row.getCell(c);
		if (cell.type === ExcelJS.ValueType.Formula) return true;
		const v = readCell(cell);
		if (v !== null) return true;
	}
	return false;
}

function headerRaw(sheet: ExcelJS.Worksheet): unknown[] {
	const row = sheet.getRow(1);
	const maxCol = sheetColumnCount(sheet);
	const raw: unknown[] = [];
	for (let c = 1; c <= maxCol; c++) {
		raw.push(row.getCell(c).value);
	}
	return raw;
}

function sheetColumnCount(sheet: ExcelJS.Worksheet): number {
	let max = sheet.columnCount;
	sheet.eachRow((row) => {
		if (row.cellCount > max) max = row.cellCount;
	});
	return Math.max(max, 1);
}

function readFlatSheet(sheet: ExcelJS.Worksheet, order: number): FlatSheet {
	const columnCount = sheetColumnCount(sheet);
	const raw = headerRaw(sheet);
	const keys = headerKeys(raw, columnCount);
	let lastDataRow = 1;
	for (let r = sheet.rowCount; r >= 2; r--) {
		if (rowHasData(sheet.getRow(r), columnCount)) {
			lastDataRow = r;
			break;
		}
	}
	const rows: Record<string, unknown>[] = [];
	for (let r = 2; r <= lastDataRow; r++) {
		const row = sheet.getRow(r);
		const flat: Record<string, unknown> = {};
		for (let c = 0; c < keys.length; c++) {
			const key = keys[c];
			if (key === undefined) continue;
			flat[key] = readCell(row.getCell(c + 1));
		}
		rows.push(flat);
	}
	return { name: sheet.name, keys, rows, order };
}

type SheetOutput =
	| { name: string; rowCount: number; items: Record<string, unknown>[] }
	| { name: string; error: string };

function shapeSheet(sheet: FlatSheet): SheetOutput {
	const planned = planRecordShape(sheet.keys);
	if (!planned.ok) {
		return { name: sheet.name, error: planned.error };
	}
	const items = sheet.rows.map((row) =>
		buildRecord(
			planned.paths,
			planned.paths.map((_, i) => {
				const key = sheet.keys[i];
				return key === undefined ? null : (row[key] ?? null);
			}),
		),
	);
	return { name: sheet.name, rowCount: items.length, items };
}

/** The only exceljs read site in the API (plan 04-05 extends semantics). */
export async function readWorkbook(
	name: string,
	buffer: Buffer,
): Promise<ParsedContent> {
	const workbook = new ExcelJS.Workbook();
	try {
		await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
	} catch {
		return {
			failed: true,
			payload: {
				items: [{ name, error: "file is not a readable .xlsx" }],
				nextCursor: null,
			},
		};
	}

	const flat = workbook.worksheets.map((sheet, order) =>
		readFlatSheet(sheet, order),
	);
	const joined = joinArraySheets(flat);
	const items: SheetOutput[] = joined.map((sheet) => shapeSheet(sheet));
	const failed = items.some((item) => "error" in item);

	return {
		failed,
		payload: { items, nextCursor: null },
	};
}
