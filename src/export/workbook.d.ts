import type { Report } from '../db/report.js';

export function reportSheets(report: Report): unknown[];
export function reportWorkbook(report: Report): Uint8Array<ArrayBuffer>;
