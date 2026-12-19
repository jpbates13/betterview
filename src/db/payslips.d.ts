import type { DbApi } from '../types';

export interface Amounts { current: number; ytd: number }
export interface Payslip {
  /** The pay date, or date#2 for a second run on the same day. */
  id: string;
  payDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  periods: number;
  salary: number | null;
  gross: Amounts;
  retirement: Amounts;
  hsa: Amounts;
  net: number | null;
  /** Employee taxes this paycheck; null on payslips saved before it was kept. */
  taxes?: number | null;
  imputed?: number;
  /** Pay the match is figured on (earnings less reimbursements and imputed income); null/absent without earnings lines or on older saves. */
  matchablePay?: Amounts | null;
  /** Non-payroll payment paid with the check (like an expense reimbursement); in net but not pay. Absent on older saves. */
  nonpayroll?: number;
}
export interface ParsedPayslip extends Payslip {
  /** Whether the summary adds up to the net payment; null without a summary. */
  balanced: boolean | null;
  items: { label: string; kind: 'retirement' | 'hsa'; current: number; ytd: number; employer: boolean }[];
}
export interface MatchRule { from: string; rate: number; upTo: number; guaranteed: number; paid?: 'paycheck' | 'january' }

export function parsePayslip(text: string): ParsedPayslip | null;
export function parsePayslips(text: string): { payslips: ParsedPayslip[]; unread: number };
export function checkPayslips(payslips: Array<Payslip & { balanced?: boolean | null }>): { payDate: string; problem: string }[];
export function getPayslips(db: DbApi): Promise<Payslip[]>;
export function savePayslips(db: DbApi, payslips: Array<Omit<Payslip, 'id'> & { id?: string }>): Promise<void>;
export function savePayslip(db: DbApi, payslip: Omit<Payslip, 'id'> & { id?: string }): Promise<void>;
export function deletePayslip(db: DbApi, id: string): Promise<void>;
export function getMatchRules(db: DbApi): Promise<MatchRule[]>;
export function getEmployerHsa(db: DbApi): Promise<Record<string, number>>;
export function setEmployerHsa(db: DbApi, byYear: Record<string, number | string>): Promise<void>;
export function employerHsaByMonth(employerHsa?: Record<string, number>): Record<string, number>;
export function setMatchRules(db: DbApi, rules: Array<{ from: string; rate: number | string; upTo: number | string; guaranteed: number | string; paid?: string }>): Promise<void>;
export function matchPay(p: Payslip, which?: 'current' | 'ytd'): number;
export function slipMatchParts(rules: MatchRule[], p: Payslip, which?: 'current' | 'ytd'): { matched: number; guaranteed: number; guaranteedMonth: string };
export function matchParts(rules: MatchRule[], date: string, pay: number, contributed: number): { matched: number; guaranteed: number; guaranteedMonth: string };
export function matchOn(rules: MatchRule[], date: string, pay: number, contributed: number): number;
export function payrollPerMonth(payslips: Payslip[], rules: MatchRule[], employerHsa?: Record<string, number>): { asOf: string; retirement: number; hsa: number; match: number; employerHsa: number; total: number } | null;
export function payrollByYear(payslips: Payslip[], rules: MatchRule[], today?: string, employerHsa?: Record<string, number>): Array<{
  pending: number; pendingMonth: string;
  year: number; asOf: string; complete: boolean; gross: number; retirement: number; hsa: number; match: number; employerHsa: number; total: number;
}>;
export function payrollByMonth(payslips: Payslip[], rules: MatchRule[], employerHsa?: Record<string, number>): Record<string, number>;
export function matchByMonth(payslips: Payslip[], rules: MatchRule[], employerHsa?: Record<string, number>): Record<string, number>;
export function takeHome(p: Payslip): number;
export function withheldByMonth(payslips: Payslip[]): { months: Record<string, number>; missing: number };
export function matchDeposits(payslips: Payslip[], deposits: { id: number; date: string; amount: number }[]): {
  matched: { payDate: string; depositId: number; date: string }[];
  unmatched: string[];
};
export function getDeposits(db: DbApi, range: { start: string; end: string }): Promise<{ id: number; date: string; amount: number }[]>;
export interface PaycheckRow {
  key: string; paychecks: number; pay: number; taxes: number; retirement: number; hsa: number; other: number; net: number; nonpayroll: number; match: number; matchLater: number;
}
export function paycheckBreakdown(payslips: Payslip[], rules: MatchRule[], options?: { by?: 'month' | 'year' }): { rows: PaycheckRow[]; missing: number };
export function getFirstTransactionDate(db: DbApi): Promise<string | null>;
