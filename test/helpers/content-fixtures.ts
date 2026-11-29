import ExcelJS from "exceljs";

export async function xlsxBytes(
	sheets: {
		name: string;
		rows: unknown[][];
		state?: "visible" | "hidden" | "veryHidden";
	}[],
): Promise<Buffer> {
	const workbook = new ExcelJS.Workbook();
	for (const sheet of sheets) {
		const ws = workbook.addWorksheet(sheet.name, {
			state: sheet.state ?? "visible",
		});
		for (const row of sheet.rows) {
			ws.addRow(row);
		}
	}
	const out = await workbook.xlsx.writeBuffer();
	return Buffer.from(out);
}
