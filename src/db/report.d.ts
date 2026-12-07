import type { DbApi } from '../types';

export interface Report {
  start: string;
  end: string;
  generated: string;
  months: string[];
  transactions: unknown[];
  [key: string]: unknown;
}
export function getNetWorthView(db: DbApi): Promise<{ history: unknown[]; overrides: Record<string, string> }>;
export function buildReport(db: DbApi, options: { start: string; end: string; today?: string }): Promise<Report>;
