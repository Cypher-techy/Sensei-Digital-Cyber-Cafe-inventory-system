/**
 * Server-side report exports (Excel via ExcelJS, PDF via @react-pdf/renderer).
 * Money is rendered from the database strings; no client-side recomputation.
 */
import ExcelJS from "exceljs";
import type { ReportPayload, ReportColumn } from "@/lib/reports/types";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@sensei/shared";

function cellValue(column: ReportColumn, raw: unknown): string | number {
  if (raw === null || raw === undefined || raw === "") return "";

  switch (column.type) {
    case "money":
      return Number(raw) || 0;
    case "number":
    case "percent":
      return Number(raw) || 0;
    case "quantity":
      return Number(raw) || 0;
    case "date":
      return formatDate(String(raw));
    case "datetime":
      return formatDateTime(String(raw));
    default:
      return String(raw).replace(/_/g, " ");
  }
}

function displayValue(column: ReportColumn, raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  switch (column.type) {
    case "money":
      return formatMoney(String(raw));
    case "quantity":
      return formatQuantity(String(raw));
    case "percent":
      return `${Number(raw).toFixed(1)}%`;
    case "number":
      return String(raw);
    case "date":
      return formatDate(String(raw));
    case "datetime":
      return formatDateTime(String(raw));
    default:
      return String(raw).replace(/_/g, " ");
  }
}

function totalsFor(payload: ReportPayload): Array<{ label: string; value: string }> {
  return payload.totals
    .map((total) => {
      const sum = payload.rows.reduce((acc, row) => acc + (Number(row[total.key]) || 0), 0);
      const rounded = Math.round(sum * 100) / 100;
      return {
        label: total.label,
        value: total.type === "money" ? formatMoney(rounded) : String(rounded),
      };
    })
    .filter((total) => total.value !== "—");
}

export function reportFilename(payload: ReportPayload, extension: "xlsx" | "pdf"): string {
  const slug = payload.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `sensei-${slug}-${payload.from}_${payload.to}.${extension}`;
}

export async function buildExcelReport(payload: ReportPayload): Promise<ExcelJS.Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Sensei Digital Cyber Cafe";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(payload.title.slice(0, 28) || "Report", {
    views: [{ state: "frozen", ySplit: 5 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true },
  });

  // Header block
  sheet.mergeCells("A1", `${String.fromCharCode(64 + Math.min(payload.columns.length, 12))}1`);
  const titleCell = sheet.getCell("A1");
  titleCell.value = `Sensei Digital Cyber Cafe — ${payload.title}`;
  titleCell.font = { size: 14, bold: true, color: { argb: "FF0F3D3E" } };

  sheet.getCell("A2").value = `Period: ${payload.from} to ${payload.to}`;
  sheet.getCell("A2").font = { size: 10, color: { argb: "FF555555" } };
  sheet.getCell("A3").value = `Generated: ${formatDateTime(new Date())}`;
  sheet.getCell("A3").font = { size: 10, color: { argb: "FF555555" } };

  // Column headers
  const headerRow = sheet.getRow(5);
  payload.columns.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = column.label;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F6F63" } };
    cell.alignment = { vertical: "middle", horizontal: column.type === "text" ? "left" : "right" };
    cell.border = { bottom: { style: "thin", color: { argb: "FFD9D9D9" } } };
  });
  headerRow.height = 20;

  // Data
  payload.rows.forEach((row, rowIndex) => {
    const excelRow = sheet.getRow(6 + rowIndex);
    payload.columns.forEach((column, columnIndex) => {
      const cell = excelRow.getCell(columnIndex + 1);
      cell.value = cellValue(column, row[column.key]);
      if (column.type === "money") {
        cell.numFmt = '"KSh" #,##0.00';
      } else if (column.type === "quantity" || column.type === "number") {
        cell.numFmt = "#,##0.###";
      }
      cell.alignment = { horizontal: column.type === "text" ? "left" : "right" };
    });
  });

  payload.columns.forEach((column, index) => {
    const header = column.label.length;
    const widest = payload.rows.reduce((max, row) => Math.max(max, displayValue(column, row[column.key]).length), header);
    sheet.getColumn(index + 1).width = Math.min(Math.max(widest + 2, 12), 42);
  });

  // Totals
  const totals = totalsFor(payload);
  let cursor = 6 + payload.rows.length;
  if (totals.length > 0) {
    cursor += 1;
    sheet.getCell(`A${cursor}`).value = "Totals";
    sheet.getCell(`A${cursor}`).font = { bold: true };
    cursor += 1;
    for (const total of totals) {
      sheet.getCell(`A${cursor}`).value = total.label;
      sheet.getCell(`A${cursor}`).font = { bold: true };
      sheet.getCell(`B${cursor}`).value = total.value;
      sheet.getCell(`B${cursor}`).font = { bold: true };
      cursor += 1;
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return buffer;
}

export async function buildPdfReport(payload: ReportPayload): Promise<Buffer> {
  // Imported lazily so the heavy PDF renderer is only loaded for exports.
  const React = await import("react");
  const { Document, Page, Text, View, StyleSheet, renderToBuffer } = await import("@react-pdf/renderer");

  const styles = StyleSheet.create({
    page: { paddingTop: 32, paddingBottom: 36, paddingHorizontal: 28, fontSize: 8.5, fontFamily: "Helvetica", color: "#1f2937" },
    brand: { fontSize: 16, fontFamily: "Helvetica-Bold", color: "#0f3d3e" },
    subtitle: { fontSize: 9, color: "#4b5563", marginTop: 2 },
    title: { fontSize: 12, fontFamily: "Helvetica-Bold", marginTop: 14, marginBottom: 8 },
    tableHeader: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: "#0f3d3e",
      paddingBottom: 4,
      marginBottom: 4,
      fontFamily: "Helvetica-Bold",
      fontSize: 7.5,
      color: "#0f3d3e",
    },
    row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#e5e7eb", paddingVertical: 3 },
    cell: { fontSize: 7.5 },
    totalsBox: { marginTop: 12, borderTopWidth: 1, borderTopColor: "#0f3d3e", paddingTop: 6 },
    totalLine: { flexDirection: "row", justifyContent: "space-between", fontSize: 9, marginBottom: 2 },
    footer: {
      position: "absolute",
      bottom: 16,
      left: 28,
      right: 28,
      fontSize: 7,
      color: "#6b7280",
      flexDirection: "row",
      justifyContent: "space-between",
    },
  });

  const columnWidth = Math.floor(100 / Math.max(payload.columns.length, 1));

  const totals = payload.totals
    .map((total) => {
      const sum = payload.rows.reduce((acc, row) => acc + (Number(row[total.key]) || 0), 0);
      const rounded = Math.round(sum * 100) / 100;
      return { label: total.label, value: total.type === "money" ? formatMoney(rounded) : String(rounded) };
    })
    .filter((total) => total.value !== "—");

  const document = React.createElement(
    Document,
    { title: `Sensei — ${payload.title}`, author: "Sensei Digital Cyber Cafe" },
    React.createElement(
      Page,
      { size: "A4", orientation: "landscape", style: styles.page },
      React.createElement(Text, { style: styles.brand }, "SENSEI DIGITAL CYBER CAFE"),
      React.createElement(Text, { style: styles.subtitle }, "Nairobi, Kenya · Business Management System"),
      React.createElement(Text, { style: styles.title }, payload.title),
      React.createElement(
        Text,
        { style: styles.subtitle },
        `Period ${payload.from} — ${payload.to} · generated ${formatDateTime(new Date())}`
      ),
      React.createElement(
        View,
        { style: [styles.tableHeader, { marginTop: 12 }] },
        payload.columns.map((column, index) =>
          React.createElement(
            Text,
            { key: column.key, style: [styles.cell, { width: `${columnWidth}%`, textAlign: column.type === "text" ? "left" : "right", fontFamily: "Helvetica-Bold" }] },
            column.label
          )
        )
      ),
      ...payload.rows.map((row, rowIndex) =>
        React.createElement(
          View,
          { key: `row-${rowIndex}`, style: styles.row },
          payload.columns.map((column) =>
            React.createElement(
              Text,
              {
                key: column.key,
                style: [styles.cell, { width: `${columnWidth}%`, textAlign: column.type === "text" ? "left" : "right" }],
              },
              displayValue(column, row[column.key])
            )
          )
        )
      ),
      totals.length > 0
        ? React.createElement(
            View,
            { style: styles.totalsBox },
            totals.map((total) =>
              React.createElement(
                View,
                { key: total.label, style: styles.totalLine },
                React.createElement(Text, { style: { fontFamily: "Helvetica-Bold" } }, total.label),
                React.createElement(Text, null, total.value)
              )
            )
          )
        : null,
      React.createElement(
        View,
        { style: styles.footer, fixed: true },
        React.createElement(Text, null, "Sensei Digital Cyber Cafe · Confidential business report"),
        React.createElement(Text, { render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Page ${pageNumber} of ${totalPages}` })
      )
    )
  );

  const buffer = await renderToBuffer(document);
  return Buffer.from(buffer);
}
