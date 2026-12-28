import type { NetWorthAccount, NetWorthCategory, NetWorthHistoryPoint, NetWorthWithOutside } from '../types';

type AnyPoint = NetWorthHistoryPoint | NetWorthWithOutside;

export interface Band { key: string; color: string; debt?: boolean }
export const BANDS: Band[];
export function bandTotals(point: AnyPoint): Record<string, number>;
export function categorySeries(history: ReadonlyArray<AnyPoint>): {
  bands: Band[];
  rows: Array<{ date: string; netWorth: number } & Record<string, number | string>>;
};
export function accountKey(account: Pick<NetWorthAccount, 'name' | 'mask' | 'institution'>): string;
export interface AccountChange {
  key: string;
  name: string;
  category: string;
  group: 'asset' | 'liability';
  before: number | null;
  after: number | null;
  change: number;
}
export function changeBetween(from: AnyPoint, to: AnyPoint): {
  total: number;
  bands: Array<Band & { change: number }>;
  accounts: AccountChange[];
};
export function accountSeries(history: ReadonlyArray<AnyPoint>, key: string): { date: string; balance: number }[];
export function rangeStart(end: string, key: string): string | null;
export function isRetirementAccount(account: Pick<NetWorthAccount, 'name' | 'type'>): boolean;
export function viewTotals(point: AnyPoint): { liquid: number; equity: number; invested: number };
export function valueOn(history: ReadonlyArray<{ date: string; netWorth: number }>, date: string): number | null;
export interface MonthChange { month: string; end: number; change: number; saved: number | null; payroll: number | null; growth: number | null }
export function monthlyChanges(history: ReadonlyArray<{ date: string; netWorth: number }>, savedByMonth?: Record<string, number>, payrollByMonth?: Record<string, number>): MonthChange[];
export interface YearSummary {
  year: number; start: number; end: number; change: number; changePct: number | null;
  saved: number | null; payroll: number | null; growth: number | null; monthsCovered: number; best: MonthChange; worst: MonthChange;
}
export function yearSummaries(history: ReadonlyArray<{ date: string; netWorth: number }>, savedByMonth?: Record<string, number>, payrollByMonth?: Record<string, number>): YearSummary[];
export function trendPerMonth(points: ReadonlyArray<{ date: string; value: number }>, months?: number): number | null;
export function project(options: { from: string; value: number; perMonth: number; target?: number | null; months?: number }): {
  points: { date: string; value: number }[];
  reached: string | null;
};
export function loanSeries(history: ReadonlyArray<AnyPoint>): { date: string; value: number; accounts: { name: string; owed: number }[] }[];
export function amortize(options: { from: string; balance: number; ratePct: number; principalPerMonth: number; months?: number }): {
  points: { date: string; value: number }[];
  reached: string | null;
  payment: number;
};
export const CATEGORY_CHOICES: { asset: string[]; liability: string[] };
export function applyCategoryOverrides<T extends { accounts?: NetWorthAccount[]; categories?: NetWorthCategory[] }>(point: T, overrides: Record<string, string> | null | undefined): T;
export function loanSchedule(options: { originDate: string; amount: number; ratePct: number; asOf: string; balance: number; termMonths?: number | null }): {
  termMonths: number;
  guessed: boolean;
  payment: number;
  scheduledBalance: number;
  ahead: number;
  monthsAhead: number;
  payoffDate: string;
  points: { date: string; value: number }[];
} | null;
export function outsideKey(name: string): string;
export function withOutsideCategories<T>(history: T[], overrides: Record<string, string> | null | undefined): T[];
export function unifyAccounts<T extends { accounts?: NetWorthAccount[] }>(history: T[]): T[];
export interface Returns { low: number; mid: number; high: number }
export const DEFAULT_RETURNS: Returns;
type Outlook = { points: { date: string; value: number }[]; reached: string | null; saving: number };
export function growthOutlook(options: {
  from: string; netWorth: number; invested: number; perMonth: number; returns?: Returns;
  savings?: { low: number | null; mid: number | null; high: number | null } | null; baseSaving?: number | null; months?: number; target?: number | null;
}): { saving: number; low: Outlook; mid: Outlook; high: Outlook };
export function withoutHomeEquity<T extends { date: string; netWorth: number }>(history: T[], options?: { since?: string | null }): T[];
