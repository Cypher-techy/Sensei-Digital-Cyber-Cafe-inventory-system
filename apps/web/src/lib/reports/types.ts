export type ReportColumnType = "text" | "money" | "number" | "quantity" | "date" | "datetime" | "percent";

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
}

export interface ReportTotal {
  label: string;
  key: string;
  type: ReportColumnType;
}

export interface ReportPayload {
  title: string;
  from: string;
  to: string;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  totals: ReportTotal[];
}
