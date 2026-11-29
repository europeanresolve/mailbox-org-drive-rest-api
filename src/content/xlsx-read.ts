import ExcelJS from "exceljs";

export type ParsedContent = { failed: boolean; payload: unknown };

function cellValue(value: ExcelJS.CellValue): unknown {
	if (value === null || value === undefined || value === "") return null;
	if (typeof value === "object" && value !== null && "result" in value) {
		return (value as ExcelJS.CellFormulaValue).result ?? null;
	}
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "number" || typeof value === "boolean") return value;
	return String(value);
}

function rowHasData(row: ExcelJS.Row): boolean {
	for (let c = 1; c <= row.cellCount; c++) {
		const v = row.getCell(c).value;
		if (v !== null && v !== undefined && v !== "") return true;
	}
	return false;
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
	const items: unknown[] = [];
	for (const sheet of workbook.worksheets) {
		const headerRow = sheet.getRow(1);
		const keys: string[] = [];
		for (let c = 1; c <= headerRow.cellCount; c++) {
			const raw = headerRow.getCell(c).value;
			const text = raw === null || raw === undefined ? "" : String(raw).trim();
			keys.push(text);
		}
		const records: Record<string, unknown>[] = [];
		let lastDataRow = 1;
		for (let r = sheet.rowCount; r >= 2; r--) {
			if (rowHasData(sheet.getRow(r))) {
				lastDataRow = r;
				break;
			}
		}
		for (let r = 2; r <= lastDataRow; r++) {
			const row = sheet.getRow(r);
			const record: Record<string, unknown> = {};
			for (let c = 0; c < keys.length; c++) {
				const key = keys[c] ?? "";
				record[key] = cellValue(row.getCell(c + 1).value);
			}
			records.push(record);
		}
		items.push({
			name: sheet.name,
			rowCount: records.length,
			items: records,
		});
	}
	return {
		failed: false,
		payload: { items, nextCursor: null },
	};
}
