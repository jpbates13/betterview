import type { ParsedNetWorth } from '../types';
import type { ParsedPayslip } from './payslips';

export type DetectedImport =
  | { kind: 'payslips'; payslips: ParsedPayslip[]; unread: number }
  | { kind: 'transactions' }
  | { kind: 'fidelity'; parsed: ParsedNetWorth }
  | { kind: 'history'; points: { date: string; netWorth: number }[]; skipped: string[] }
  | { kind: 'unknown' };

export function detectImport(text: string, options?: { name?: string; today?: string }): DetectedImport;
