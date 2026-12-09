import type { DbApi, NetWorthHistoryPoint, NetWorthWithOutside, OutsideAccount, ParsedNetWorth } from '../types';

export function getNetWorthHistory(db: DbApi): Promise<NetWorthHistoryPoint[]>;
export function saveNetWorthSnapshot(db: DbApi, snapshot: ParsedNetWorth): Promise<void>;
export function setNetWorthPoint(
  db: DbApi,
  point: { id?: number | null; date: string; netWorth: number | string },
): Promise<void>;
export function importNetWorthPoints(
  db: DbApi,
  points: ReadonlyArray<{ date: string; netWorth: number }>,
): Promise<{ added: number; updated: number; keptSnapshots: number }>;
export function deleteNetWorthPoint(db: DbApi, id: number): Promise<void>;
export function pointBefore(history: ReadonlyArray<NetWorthHistoryPoint>, daysBack: number): NetWorthHistoryPoint | null;
export function getOutsideAccounts(db: DbApi): Promise<OutsideAccount[]>;
export function setAccountAddsToNetWorth(db: DbApi, account: string, include: boolean): Promise<void>;
export function importAccountBalances(
  db: DbApi,
  account: string,
  points: ReadonlyArray<{ date: string; netWorth: number }>,
): Promise<number>;
export function balanceOn(balances: ReadonlyArray<{ date: string; balance: number }>, date: string): number | null;
export function doubleCountedAccounts(accounts: ReadonlyArray<{ name: string; balance: number | null }>, outsideNames: Iterable<string>): string[];
export function addOutsideAccounts(history: ReadonlyArray<NetWorthHistoryPoint>, accounts: ReadonlyArray<OutsideAccount>): NetWorthWithOutside[];
/** Net worth history as the tab shows it: category overrides applied and outside accounts added. */
export function getNetWorthView(db: DbApi): Promise<{ history: NetWorthWithOutside[]; overrides: Record<string, string> }>;
export function getNetWorthGoal(db: DbApi): Promise<{ amount: number; label: string } | null>;
export function setNetWorthGoal(db: DbApi, goal: { amount: number | string; label?: string } | null): Promise<void>;
export function getLoanRate(db: DbApi): Promise<number | null>;
export function setLoanRate(db: DbApi, rate: number | string | null): Promise<void>;
export function getCategoryOverrides(db: DbApi): Promise<Record<string, string>>;
export function setCategoryOverride(db: DbApi, key: string, category: string | null): Promise<void>;
export interface LoanOrigin { date: string; amount: number; termYears: number | null }
export function getLoanOrigin(db: DbApi): Promise<LoanOrigin | null>;
export function setLoanOrigin(db: DbApi, origin: { date: string; amount: number | string; termYears?: number | string | null } | null): Promise<void>;
export type Levels<T> = { low: T; mid: T; high: T };
export interface OutlookSettings { returns: Levels<number>; savings: Levels<number | null> }
export function getOutlookSettings(db: DbApi): Promise<OutlookSettings | null>;
export function setOutlookSettings(db: DbApi, settings: { returns: Levels<number | string>; savings?: Levels<number | string | null> } | null): Promise<void>;
export function getGoalExcludesHome(db: DbApi): Promise<boolean>;
export function setGoalExcludesHome(db: DbApi, exclude: boolean): Promise<void>;
