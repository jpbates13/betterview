import type { Report } from '../db/report.js';

export function pdfMoney(value: number | null | undefined, cents?: boolean): string;
export function reportPdf(report: Report): Uint8Array<ArrayBuffer>;
