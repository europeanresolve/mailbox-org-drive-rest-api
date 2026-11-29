import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { readWorkbook } from "../../src/content/xlsx-read.ts";

async function workbookBytes(
	build: (wb: ExcelJS.Workbook) => void,
): Promise<Buffer> {
	const wb = new ExcelJS.Workbook();
	build(wb);
	const out = await wb.xlsx.writeBuffer();
	return Buffer.from(out);
}

describe("readWorkbook typing and layout", () => {
	it("reads native cell types", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("Types");
			ws.addRow(["n", "b", "s", "formula", "empty"]);
			const row = ws.addRow([2, true, "hi", undefined, undefined]);
			row.getCell(4).value = {
				formula: "A2*2",
				result: 4,
			} as ExcelJS.CellValue;
			row.getCell(5).value = null;
		});
		const { failed, payload } = await readWorkbook("types.xlsx", buffer);
		expect(failed).toBe(false);
		const body = payload as {
			items: { items: Record<string, unknown>[] }[];
		};
		expect(body.items[0]?.items[0]).toEqual({
			n: 2,
			b: true,
			s: "hi",
			formula: 4,
			empty: null,
		});
	});

	it("reads formula with no result as null", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("F");
			ws.addRow(["x"]);
			const row = ws.addRow([1]);
			row.getCell(1).value = { formula: "1+1" } as ExcelJS.CellValue;
		});
		const { payload } = await readWorkbook("f.xlsx", buffer);
		const body = payload as { items: { items: Record<string, unknown>[] }[] };
		expect(body.items[0]?.items[0]?.x).toBeNull();
	});

	it("reads rich text, hyperlinks and errors", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("Rich");
			ws.addRow(["rt", "link", "err"]);
			const row = ws.addRow([null, null, null]);
			row.getCell(1).value = {
				richText: [{ text: "a" }, { text: "b" }],
			};
			row.getCell(2).value = {
				text: "click",
				hyperlink: "https://example.invalid",
			};
			row.getCell(3).value = { error: "#N/A" };
		});
		const { payload } = await readWorkbook("rich.xlsx", buffer);
		const rec = (payload as { items: { items: Record<string, unknown>[] }[] })
			.items[0]?.items[0];
		expect(rec).toEqual({
			rt: "ab",
			link: "click",
			err: "#N/A",
		});
	});

	it("formats dates as date-only or instant", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("Dates");
			ws.addRow(["d", "dt"]);
			ws.getCell("A2").value = new Date("2026-01-02T00:00:00.000Z");
			ws.getCell("A2").numFmt = "yyyy-mm-dd";
			ws.getCell("B2").value = new Date("2026-01-02T10:30:00.000Z");
			ws.getCell("B2").numFmt = "yyyy-mm-dd hh:mm:ss";
		});
		const { payload } = await readWorkbook("dates.xlsx", buffer);
		const rec = (payload as { items: { items: Record<string, unknown>[] }[] })
			.items[0]?.items[0];
		expect(rec?.d).toBe("2026-01-02");
		expect(rec?.dt).toBe("2026-01-02T10:30:00.000Z");
	});

	it("includes hidden sheets and columns", async () => {
		const buffer = await workbookBytes((wb) => {
			const visible = wb.addWorksheet("seen");
			visible.addRow(["h", "hidden"]);
			visible.addRow([1, 2]);
			visible.getColumn(2).hidden = true;
			const hidden = wb.addWorksheet("hid", { state: "hidden" });
			hidden.addRow(["x"]);
			hidden.addRow([9]);
			const vh = wb.addWorksheet("vh", { state: "veryHidden" });
			vh.addRow(["y"]);
			vh.addRow([3]);
		});
		const { payload } = await readWorkbook("vis.xlsx", buffer);
		const names = (payload as { items: { name: string }[] }).items.map(
			(i) => i.name,
		);
		expect(names).toEqual(["seen", "hid", "vh"]);
		const seen = (payload as { items: { items: Record<string, unknown>[] }[] })
			.items[0]?.items[0];
		expect(seen).toEqual({ h: 1, hidden: 2 });
	});

	it("trims trailing empty rows and keeps middle blanks", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("Rows");
			ws.addRow(["a"]);
			ws.addRow([1]);
			ws.addRow([null]);
			ws.addRow([2]);
			ws.addRow([null]);
			ws.addRow([null]);
			ws.addRow([null]);
		});
		const { payload } = await readWorkbook("rows.xlsx", buffer);
		const sheet = (
			payload as { items: { rowCount: number; items: unknown[] }[] }
		).items[0];
		expect(sheet?.rowCount).toBe(3);
		expect(sheet?.items[1]).toEqual({ a: null });
	});

	it("gives rowCount 0 for header-only or empty sheets", async () => {
		const buffer = await workbookBytes((wb) => {
			wb.addWorksheet("headers").addRow(["a", "b"]);
			wb.addWorksheet("empty");
		});
		const { payload } = await readWorkbook("empty.xlsx", buffer);
		const items = (payload as { items: { name: string; rowCount: number }[] })
			.items;
		expect(items.map((s) => s.rowCount)).toEqual([0, 0]);
	});

	it("puts merged range values only in the master cell", async () => {
		const buffer = await workbookBytes((wb) => {
			const ws = wb.addWorksheet("Merge");
			ws.addRow(["a", "b"]);
			ws.addRow([1, 2]);
			ws.mergeCells("A2:B2");
		});
		const { payload } = await readWorkbook("merge.xlsx", buffer);
		const rec = (payload as { items: { items: Record<string, unknown>[] }[] })
			.items[0]?.items[0];
		expect(rec).toEqual({ a: 1, b: null });
	});
});

describe("readWorkbook header conflicts", () => {
	it("fails the workbook and names only headers in the error", async () => {
		const buffer = await workbookBytes((wb) => {
			wb.addWorksheet("Good").addRows([["name"], ["ok"]]);
			wb.addWorksheet("Bad").addRows([
				["address", "address.country"],
				["x", "y"],
			]);
		});
		const { failed, payload } = await readWorkbook("mixed.xlsx", buffer);
		expect(failed).toBe(true);
		const text = JSON.stringify(payload);
		expect(text).toContain("conflicting headers: address, address.country");
		expect(text).not.toContain('"y"');
		expect(text).not.toContain('"x"');
		const items = (payload as { items: unknown[] }).items;
		expect(items).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "Good", rowCount: 1 }),
				expect.objectContaining({
					name: "Bad",
					error: "conflicting headers: address, address.country",
				}),
			]),
		);
	});
});
