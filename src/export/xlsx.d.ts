export interface XlsxColumn {
  header: string;
  key?: string;
  value?: (row: never) => unknown;
  format?: 'text' | 'money' | 'percent' | 'date' | 'month' | 'integer' | 'number' | ((row: never) => string);
  width?: number;
}
export interface XlsxSheet { name: string; columns: XlsxColumn[]; rows: unknown[]; title?: string | null; note?: string | null }
export function columnLetter(index: number): string;
export function writeXlsx(sheets: XlsxSheet[]): Uint8Array<ArrayBuffer>;
