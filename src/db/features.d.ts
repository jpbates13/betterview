import type {
  AccountBalance,
  Budget,
  BudgetProgress,
  CreditRow,
  DateRange,
  DbApi,
  DuplicatePair,
  MonthlySavings,
  RecurringCharge,
  ReimbursementStatus,
  TagSummary,
  YearSummary,
} from '../types';

export const normalizeTag: (tag: unknown) => string;
export function setTransactionTags(db: DbApi, transactionId: number, tags: string[] | null | undefined): Promise<string[]>;
export function addTagToTransactions(db: DbApi, transactionIds: number[], tag: string): Promise<number>;
export function removeTagFromTransactions(db: DbApi, transactionIds: number[], tag: string): Promise<void>;
export function getTagSummary(db: DbApi, range?: DateRange): Promise<TagSummary[]>;

export function bulkSetCategory(db: DbApi, transactionIds: number[], category: string): Promise<number>;
export function bulkSetOverride(db: DbApi, transactionIds: number[], overrideStatus: number | null): Promise<number>;
export function bulkDelete(db: DbApi, transactionIds: number[]): Promise<number>;

export const REIMBURSABLE_TAG: 'reimbursable';
export function linkReimbursement(db: DbApi, reimbursementId: number, expenseId: number | null): Promise<string | null>;
export function getReimbursementStatus(db: DbApi): Promise<ReimbursementStatus[]>;
export function getLinkedReimbursements(db: DbApi, expenseId: number): Promise<CreditRow[]>;
export interface LinkCandidate {
  id: number;
  date: string;
  description: string;
  amount: number;
  category: string | null;
  repaid: number;
}
export function searchLinkCandidates(
  db: DbApi,
  options: { side: 'expense' | 'credit'; query?: string; nearDate?: string; excludeId?: number | null; limit?: number },
): Promise<LinkCandidate[]>;

export function getBudgets(db: DbApi): Promise<Budget[]>;
export function setBudget(db: DbApi, category: string, monthlyAmount: number | string): Promise<void>;
export function deleteBudget(db: DbApi, category: string): Promise<void>;
export function getNetSpendingByCategory(db: DbApi, startDate: string, endDate: string): Promise<Map<string, number>>;
export function getBudgetProgress(db: DbApi, month: string, today?: string): Promise<BudgetProgress[]>;

export function detectRecurringCharges(db: DbApi, options?: { today?: string }): Promise<RecurringCharge[]>;

export function getAccountBalances(db: DbApi): Promise<AccountBalance[]>;
export function setAccountBalance(
  db: DbApi,
  snapshot: { account: string; date: string; balance: number | string },
): Promise<void>;
export function deleteAccountBalance(db: DbApi, id: number): Promise<void>;

export function savingsRate(income: number, spent: number, payroll?: number): number | null;
export function getYearSummary(db: DbApi, year: number): Promise<YearSummary>;
export function getMonthlySavingsRate(db: DbApi, options?: { months?: number; today?: string; from?: string | null; to?: string | null }): Promise<MonthlySavings[]>;
export type SavingsPeriod = '6m' | 'ytd' | '1y' | '2y' | '3y' | '5y' | 'all' | 'custom';
export const SAVINGS_PERIODS: SavingsPeriod[];
export function savingsPeriodMonths(
  period: SavingsPeriod,
  options?: { today?: string; firstMonth?: string | null; from?: string | null; to?: string | null },
): { from: string; to: string };
export function grossSavingsRate(income: number, spent: number, payroll?: number, withheld?: number): number | null;
export function withCumulativeSavingsRate<T extends { income: number; spent: number; payroll?: number; withheld?: number }>(
  series: T[],
): (T & { cumulativeSaved: number; cumulativeRate: number | null })[];
export function getCategoryNames(db: DbApi): Promise<string[]>;
export function getPossibleDuplicates(db: DbApi): Promise<DuplicatePair[]>;
export interface BrokenSplit { id: number; date: string; description: string; account: string; amount: number; parts: number; partCount: number; missing: number }
export function getBrokenSplits(db: DbApi): Promise<BrokenSplit[]>;
export function monthBounds(month: string): { start: string; end: string; days: number };

export interface ReimbursementSuggestion {
  id: number;
  date: string;
  description: string;
  amount: number;
  category: string | null;
  repaid: number;
  reason: string;
  score: number;
}
export function suggestReimbursementLinks(
  db: DbApi,
  creditId: number,
  options?: { days?: number; limit?: number },
): Promise<ReimbursementSuggestion[]>;
export function getSplitSetAside(db: DbApi, range: { start: string; end: string }): Promise<{ perMonth: number; months: number; description: string } | null>;
