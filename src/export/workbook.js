// The report (see db/report.js) laid out as Excel sheets.
import { writeXlsx } from './xlsx.js';

const money = (header, key, width = 14) => ({ header, key, format: 'money', width });
const pct = (header, key, width = 12) => ({ header, key, format: 'percent', width });
const text = (header, key, width = 18) => ({ header, key, width });
const date = (header, key, width = 12) => ({ header, key, format: 'date', width });
const int = (header, key, width = 10) => ({ header, key, format: 'integer', width });

/** The sheets for a report, in order. Sheets with nothing to show are left out. */
export function reportSheets(report) {
  const { summary: s } = report;
  const range = `${report.start} to ${report.end}`;
  const sheets = [];

  const overview = [
    ['Income (take-home)', s.income, 'money'],
    ['Spending (after reimbursements)', s.spent, 'money'],
    ['Saved from take-home pay', s.saved, 'money'],
    ['Savings rate', s.savingsRate, 'percent'],
    ['Payroll saving (retirement, HSA, match)', report.payroll.totals ? s.payroll : null, 'money'],
    ['Savings rate with payroll saving', s.savingsRateWithPayroll, 'percent'],
    ['Net worth at start', s.netWorthStart, 'money'],
    ['Net worth at end', s.netWorthEnd, 'money'],
    ['Net worth change', s.netWorthChange, 'money'],
    ['Transactions', s.transactions, 'integer'],
    ...(report.goal ? [[`Goal: ${report.goal.label || 'Net worth goal'}`, report.goal.amount, 'money'], ['Progress toward goal', report.goal.progress, 'percent']] : []),
    ...(report.loan ? [
      ['Loan balance', report.loan.balance, 'money'],
      ['Ahead of the loan schedule by', report.loan.ahead, 'money'],
      ['Scheduled payoff', report.loan.payoffDate, 'date'],
    ] : []),
  ].filter(([, value]) => value !== null && value !== undefined);
  sheets.push({
    name: 'Summary',
    title: 'betterview report',
    note: `${range} · made ${report.generated}`,
    columns: [text('Figure', 'label', 40), { header: 'Value', key: 'value', format: (r) => r.format, width: 18 }],
    rows: overview.map(([label, value, format]) => ({ label, value, format })),
  });

  sheets.push({
    name: 'Monthly',
    title: 'Month by month',
    note: 'Spending is after reimbursements. Payroll saving never reaches the bank, so it is added to both what came in and what was saved.',
    columns: [
      { header: 'Month', key: 'month', format: 'month', width: 11 }, money('Income', 'income'), money('Spending (gross)', 'grossSpending', 16),
      money('Reimbursed', 'reimbursed'), money('Spending', 'spent'), money('Saved', 'saved'), pct('Savings rate', 'savingsRate'),
      money('Payroll saving', 'payroll', 15), money('Saved with payroll', 'savedWithPayroll', 18), pct('Rate with payroll', 'savingsRateWithPayroll', 16),
      money('Cash flow', 'cashFlow'),
    ],
    rows: report.monthly,
  });

  if (report.categories.length) {
    sheets.push({
      name: 'Categories',
      title: 'Spending by category',
      columns: [text('Category', 'category', 24), money('Gross', 'gross'), money('Reimbursed', 'reimbursed'), money('Net', 'net'), pct('Share', 'share', 10), money('Per month', 'perMonth')],
      rows: report.categories,
    });
    sheets.push({
      name: 'Category by month',
      columns: [text('Category', 'category', 24), ...report.months.map((m) => ({ header: m, value: (c) => c.months[m] ?? null, format: 'money', width: 12 })), money('Total', 'net')],
      rows: report.categories,
    });
  }
  if (report.merchants.length) {
    sheets.push({ name: 'Top merchants', columns: [text('Merchant', 'merchant', 36), int('Purchases', 'count'), money('Spent', 'spent')], rows: report.merchants });
  }
  if (report.accounts.length) {
    sheets.push({
      name: 'Accounts',
      title: 'Money in and out by account',
      columns: [text('Account', 'account', 34), int('Transactions', 'count', 12), money('In', 'moneyIn'), money('Out', 'moneyOut'), money('Net', 'net')],
      rows: report.accounts,
    });
  }

  const nw = report.netWorth;
  if (nw.changes.length) {
    sheets.push({
      name: 'Net worth by month',
      note: 'Growth is the change less what you saved and payroll saving: markets, home value and debt principal.',
      title: 'Net worth by month',
      columns: [{ header: 'Month', key: 'month', format: 'month', width: 11 }, money('Net worth', 'end', 16), money('Change', 'change'), money('Saved', 'saved'), money('Payroll saving', 'payroll', 15), money('Growth', 'growth')],
      rows: nw.changes,
    });
  }
  if (nw.points.length) {
    sheets.push({
      name: 'Net worth history',
      columns: [date('Date', 'date'), money('Net worth', 'netWorth', 16), money('Outside Fidelity', 'outside', 16), text('Source', 'source', 10)],
      rows: nw.points,
    });
  }
  if (nw.snapshot) {
    sheets.push({
      name: 'Balances',
      title: `Balances on ${nw.snapshot.date}`,
      columns: [text('Account', 'name', 36), text('Institution', 'institution', 20), text('Category', 'category', 18), text('Group', 'group', 10), text('Type', 'type', 18), money('Balance', 'balance', 16)],
      rows: nw.snapshot.accounts,
    });
  }

  const pay = report.payroll;
  if (pay.payslips.length) {
    sheets.push({
      name: 'Payslips',
      columns: [
        date('Pay date', 'payDate'), date('Period start', 'periodStart'), date('Period end', 'periodEnd'), money('Gross', 'gross'),
        money('Imputed', 'imputed', 11), money('Taxes', 'taxes'), money('Retirement', 'retirement'), money('HSA', 'hsa', 11), money('Net pay', 'net'),
        money('Match', 'match'), money('Guaranteed', 'guaranteed'), { header: 'Guaranteed paid', key: 'guaranteedPaid', format: 'month', width: 15 },
      ],
      rows: pay.payslips,
    });
    sheets.push({
      name: 'Pay by month',
      title: 'Where your pay went',
      columns: [
        { header: 'Month', key: 'key', format: 'month', width: 11 }, int('Paychecks', 'paychecks'), money('Pay', 'pay'), money('Taxes', 'taxes'),
        money('Retirement', 'retirement'), money('HSA', 'hsa', 11), money('Other deductions', 'other', 16), money('Take-home', 'net'),
        money('Match', 'match'), money('Match paid next Jan', 'matchLater', 18),
      ],
      rows: pay.byMonth,
    });
  }
  if (pay.rules.length) {
    sheets.push({
      name: 'Match rules',
      columns: [date('From', 'from'), { header: 'Match %', key: 'rate', format: 'number', width: 10 }, { header: 'On up to % of pay', key: 'upTo', format: 'number', width: 16 }, { header: 'Guaranteed %', key: 'guaranteed', format: 'number', width: 13 }, text('Guaranteed paid', 'paid', 15)],
      rows: pay.rules,
    });
  }
  if (report.recurring.length) {
    sheets.push({
      name: 'Recurring',
      columns: [text('Merchant', 'merchant', 30), text('Category', 'category', 18), text('Cadence', 'cadence', 12), money('Typical', 'typicalAmount'), money('Per year', 'yearlyCost'), date('Last', 'lastDate'), { header: 'Stopped', key: 'stopped', width: 9 }],
      rows: report.recurring,
    });
  }
  if (report.tags.length) {
    sheets.push({ name: 'Tags', columns: [text('Tag', 'tag', 20), int('Transactions', 'count', 12), money('Total', 'total')], rows: report.tags });
  }
  sheets.push({
    name: 'Transactions',
    columns: [
      date('Date', 'date'), text('Description', 'description', 40), text('Merchant', 'merchant', 20), money('Amount', 'amount'), text('Account', 'account', 26),
      text('Category', 'category', 18), text('Status', 'status', 13), text('Tags', 'tags', 14), { header: 'Split', value: (t) => (t.split ? 'Yes' : ''), width: 7 },
      text('Rule', 'rule', 20),
    ],
    rows: report.transactions,
  });
  return sheets;
}

/** The report as .xlsx bytes. */
export const reportWorkbook = (report) => writeXlsx(reportSheets(report));
