import type { NetWorthAccount, NetWorthHistoryPoint, NetWorthWithOutside } from '../types';

type AnyPoint = NetWorthHistoryPoint | NetWorthWithOutside;

export interface Band { key: string; color: string }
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
