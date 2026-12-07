import type { DbApi } from '../types';

export interface Amounts { current: number; ytd: number }
export interface Payslip {
  payDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  periods: number;
  salary: number | null;
  gross: Amounts;
  retirement: Amounts;
  hsa: Amounts;
}
export interface ParsedPayslip extends Payslip {
  items: { label: string; kind: 'retirement' | 'hsa'; current: number; ytd: number; employer: boolean }[];
}
export interface MatchRule { from: string; rate: number; upTo: number; guaranteed: number }

export function parsePayslip(text: string): ParsedPayslip | null;
export function getPayslips(db: DbApi): Promise<Payslip[]>;
export function savePayslip(db: DbApi, payslip: Payslip): Promise<void>;
export function deletePayslip(db: DbApi, payDate: string): Promise<void>;
export function getMatchRules(db: DbApi): Promise<MatchRule[]>;
export function setMatchRules(db: DbApi, rules: Array<{ from: string; rate: number | string; upTo: number | string; guaranteed: number | string }>): Promise<void>;
export function matchOn(rules: MatchRule[], date: string, pay: number, contributed: number): number;
export function payrollPerMonth(payslips: Payslip[], rules: MatchRule[]): { asOf: string; retirement: number; hsa: number; match: number; total: number } | null;
export function payrollByYear(payslips: Payslip[], rules: MatchRule[]): Array<{
  year: number; asOf: string; complete: boolean; gross: number; retirement: number; hsa: number; match: number; total: number;
}>;
