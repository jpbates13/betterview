import { describe, expect, it } from 'vitest';
import {
  BANDS, accountKey, accountSeries, amortize, applyCategoryOverrides, bandTotals, growthOutlook, loanSchedule, unifyAccounts, withoutHomeEquity, withOutsideCategories, categorySeries, changeBetween, loanSeries, monthlyChanges, project, rangeStart, trendPerMonth,
  valueOn, viewTotals, yearSummaries,
} from '../src/db/netWorthSeries.js';

const acct = (category, name, balance, group = 'asset') => ({ group, category, name, balance, type: '', mask: '', updated: '', institution: 'Bank' });

const snap = (date, { cash, invest, home, card, loan, outside = 0 }) => ({
  date,
  source: 'fidelity',
  netWorth: cash + invest + home + card + loan + outside,
  outside,
  outsideByAccount: outside ? { HSA: outside } : {},
  categories: [
    { group: 'asset', name: 'Cash equivalents', total: cash },
    { group: 'asset', name: 'Investments', total: invest },
    { group: 'asset', name: 'Real estate', total: home },
    { group: 'liability', name: 'Credit cards', total: card },
    { group: 'liability', name: 'Loans', total: loan },
  ],
  accounts: [
    acct('Cash equivalents', 'Checking', cash),
    acct('Investments', 'Brokerage 1', invest),
    acct('Real estate', 'Home', home),
    acct('Credit cards', 'Card 1', card, 'liability'),
    acct('Loans', 'Mortgage', loan, 'liability'),
  ],
});

const a = snap('2026-01-01', { cash: 1000, invest: 10000, home: 100000, card: -50, loan: -80000, outside: 500 });
const b = snap('2026-04-01', { cash: 1500, invest: 12000, home: 100000, card: -150, loan: -79000, outside: 600 });
const manual = { date: '2026-02-01', source: 'manual', netWorth: 32000, categories: [], accounts: [] };

describe('net worth series', () => {
  it('totals a snapshot by category, with outside accounts as their own band', () => {
    expect(bandTotals(a)).toEqual({
      'Cash equivalents': 1000, Investments: 10000, 'Real estate': 100000, 'Credit cards': -50, Loans: -80000, 'Outside Fidelity': 500,
    });
  });

  it('files unknown categories under other assets or debts, and uses accounts when a category has no total', () => {
    const point = {
      categories: [{ group: 'asset', name: 'Vehicles', total: 9000 }],
      accounts: [acct('Crypto', 'Coins', 300), acct('Crypto', 'More coins', 200), acct('Personal loans', 'Loan', -1000, 'liability')],
    };
    expect(bandTotals(point)).toEqual({ 'Other assets': 9500, 'Other debts': -1000 });
  });

  it('charts only snapshots and drops bands that are always zero', () => {
    const { bands, rows } = categorySeries([a, manual, b]);
    expect(rows.map((r) => r.date)).toEqual(['2026-01-01', '2026-04-01']);
    expect(bands.map((x) => x.key)).toEqual(['Cash equivalents', 'Investments', 'Real estate', 'Outside Fidelity', 'Credit cards', 'Loans']);
    expect(rows[1]).toMatchObject({ Investments: 12000, Loans: -79000, netWorth: b.netWorth });
  });

  it('marks debt bands so a $0 debt stacks at zero, not on top of the assets', () => {
    const { bands } = categorySeries([a, b]);
    expect(bands.filter((x) => x.debt).map((x) => x.key)).toEqual(['Credit cards', 'Loans']);
    expect(BANDS.filter((x) => x.debt).map((x) => x.key)).toEqual(['Credit cards', 'Loans', 'Other debts']);
  });

  it('breaks the change between two snapshots down by category and account', () => {
    const result = changeBetween(a, b);
    expect(result.total).toBe(b.netWorth - a.netWorth);
    expect(result.bands.map((x) => [x.key, x.change])).toEqual([
      ['Cash equivalents', 500], ['Investments', 2000], ['Outside Fidelity', 100], ['Credit cards', -100], ['Loans', 1000],
    ]);
    expect(result.bands.reduce((s, x) => s + x.change, 0)).toBe(result.total);
    expect(result.accounts.map((x) => [x.name, x.change])).toEqual([
      ['Brokerage 1', 2000], ['Mortgage', 1000], ['Checking', 500], ['Card 1', -100], ['HSA', 100],
    ]);
  });

  it('counts an account that appears or disappears from zero', () => {
    const c = { ...b, accounts: [...b.accounts.filter((x) => x.name !== 'Card 1'), acct('Investments', 'New IRA', 700)] };
    const byName = Object.fromEntries(changeBetween(b, c).accounts.map((x) => [x.name, x]));
    expect(byName['New IRA']).toMatchObject({ before: null, after: 700, change: 700 });
    expect(byName['Card 1']).toMatchObject({ before: -150, after: null, change: 150 });
  });

  it("follows one account's balance across snapshots", () => {
    expect(accountSeries([a, manual, b], 'Brokerage 1||Bank')).toEqual([
      { date: '2026-01-01', balance: 10000 }, { date: '2026-04-01', balance: 12000 },
    ]);
    expect(accountSeries([a, b], 'outside|HSA')).toEqual([
      { date: '2026-01-01', balance: 500 }, { date: '2026-04-01', balance: 600 },
    ]);
  });

  it('works out where each chart range starts', () => {
    expect(rangeStart('2026-12-07', '1m')).toBe('2026-11-07');
    expect(rangeStart('2026-12-07', 'ytd')).toBe('2026-01-01');
    expect(rangeStart('2026-12-07', '5y')).toBe('2021-12-07');
    expect(rangeStart('2026-12-07', 'all')).toBeNull();
  });
});

describe('net worth views and months', () => {
  it('counts liquid net worth, home equity and investments', () => {
    const point = {
      accounts: [
        acct('Cash equivalents', 'Checking', 1000),
        acct('Investments', 'Brokerage 1', 5000),
        { ...acct('Investments', 'ROTH IRA', 7000), type: 'Brokerage' },
        { ...acct('Investments', 'Acme 401(K) Plan', 9000), type: 'Defined contributions' },
        acct('Real estate', 'Home', 100000),
        acct('Credit cards', 'Card 1', -200, 'liability'),
        acct('Loans', 'Mortgage', -80000, 'liability'),
      ],
      outsideByAccount: { 'Example HSA': 3000, 'Savings bond': 400 },
    };
    expect(viewTotals(point)).toEqual({ liquid: 6200, equity: 20000, invested: 21000 });
  });

  it('reads net worth on any date between recorded points', () => {
    const history = [{ date: '2026-01-01', netWorth: 100 }, { date: '2026-01-11', netWorth: 200 }];
    expect(valueOn(history, '2026-01-06')).toBe(150);
    expect(valueOn(history, '2026-01-11')).toBe(200);
    expect(valueOn(history, '2025-12-31')).toBeNull();
  });

  it('splits each month into savings and everything else, and sums years', () => {
    const history = [
      { date: '2025-11-30', netWorth: 1000 },
      { date: '2025-12-31', netWorth: 1500 },
      { date: '2026-01-31', netWorth: 1400 },
      { date: '2026-02-28', netWorth: 2000 },
    ];
    const months = monthlyChanges(history, { '2025-12': 300, '2026-01': 200 });
    expect(months).toEqual([
      { month: '2025-12', end: 1500, change: 500, saved: 300, payroll: null, growth: 200 },
      { month: '2026-01', end: 1400, change: -100, saved: 200, payroll: null, growth: -300 },
      { month: '2026-02', end: 2000, change: 600, saved: null, payroll: null, growth: null },
    ]);
    // Payroll saving comes out of "everything else" in the months it covers.
    const withPayroll = monthlyChanges(history, { '2025-12': 300, '2026-01': 200 }, { '2026-01': 150 });
    expect(withPayroll[0]).toMatchObject({ payroll: null, growth: 200 });
    expect(withPayroll[1]).toMatchObject({ payroll: 150, growth: -450 });
    expect(yearSummaries(history, { '2026-01': 200 }, { '2026-01': 150 })[0]).toMatchObject({ saved: 200, payroll: 150, growth: -450 });
    const [y2026, y2025] = yearSummaries(history, { '2025-12': 300, '2026-01': 200 });
    expect(y2026).toMatchObject({ year: 2026, start: 1500, end: 2000, change: 500, saved: 200, growth: -300, monthsCovered: 2 });
    expect(y2026.best.month).toBe('2026-02');
    expect(y2026.worst.month).toBe('2026-01');
    expect(y2025).toMatchObject({ year: 2025, start: 1000, end: 1500, change: 500, changePct: 0.5 });
  });
});

describe('trends, goals and loans', () => {
  it('finds the pace of the last year by least squares', () => {
    const points = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => ({
      date: new Date(Date.UTC(2025, m, 1)).toISOString().slice(0, 10), value: 1000 + m * 500 + (m === 6 ? 2000 : 0),
    }));
    const pace = trendPerMonth(points);
    expect(pace).toBeGreaterThan(480);
    expect(pace).toBeLessThan(520);
    expect(trendPerMonth(points.slice(0, 1))).toBeNull();
  });

  it('projects forward and finds when a target is reached', () => {
    const { reached, points } = project({ from: '2026-01-31', value: 1000, perMonth: 250, target: 2000 });
    expect(reached).toBe('2026-05-31');
    expect(points.at(-1)).toEqual({ date: '2026-05-31', value: 2000 });
    expect(project({ from: '2026-01-31', value: 1000, perMonth: -10, target: 2000, months: 12 }).reached).toBeNull();
    expect(project({ from: '2026-01-31', value: 5000, perMonth: 10, target: 2000 }).reached).toBeNull();
    expect(project({ from: '2026-01-31', value: 900, perMonth: -300, target: 0 }).reached).toBe('2026-04-30');
  });

  it('pays a loan off on schedule from its rate and current principal paydown', () => {
    // A 30-year $200,000 loan at 6% pays $1,199.10 a month; $199.10 of the first goes to principal.
    const { reached, payment, points } = amortize({ from: '2026-01-01', balance: 200000, ratePct: 6, principalPerMonth: 199.10105 });
    expect(payment).toBeCloseTo(1199.1, 1);
    expect(points.length).toBe(360);
    expect(reached).toBe('2056-01-01');
    expect(amortize({ from: '2026-01-01', balance: 200000, ratePct: 6, principalPerMonth: 0 }).reached).toBeNull();
  });

  it('sums what is owed on loans per snapshot', () => {
    expect(loanSeries([a, manual, b])).toEqual([
      { date: '2026-01-01', value: 80000, accounts: [{ name: 'Mortgage', owed: 80000 }] },
      { date: '2026-04-01', value: 79000, accounts: [{ name: 'Mortgage', owed: 79000 }] },
    ]);
  });
});

describe('applyCategoryOverrides', () => {
  const point = snap('2026-01-31', { cash: 1000, invest: 5000, home: 200000, card: -300, loan: -150000 });

  it('moves an account and its balance between category totals', () => {
    const moved = applyCategoryOverrides(point, { [accountKey(point.accounts[0])]: 'Investments' });
    expect(moved.accounts[0]).toMatchObject({ category: 'Investments', fidelityCategory: 'Cash equivalents' });
    expect(moved.categories.find((c) => c.name === 'Investments').total).toBe(6000);
    expect(moved.categories.some((c) => c.name === 'Cash equivalents')).toBe(false);
    expect(bandTotals(moved)).toMatchObject({ Investments: 6000, 'Real estate': 200000 });
    expect(bandTotals(moved)['Cash equivalents']).toBeUndefined();
    expect(point.accounts[0].category).toBe('Cash equivalents');
  });

  it('adds a total for a category the page did not have', () => {
    const moved = applyCategoryOverrides(point, { [accountKey(point.accounts[1])]: 'Other assets' });
    expect(moved.categories.find((c) => c.name === 'Other assets')).toEqual({ group: 'asset', name: 'Other assets', total: 5000 });
    expect(bandTotals(moved)['Other assets']).toBe(5000);
    expect(Object.values(bandTotals(moved)).reduce((s, v) => s + v, 0)).toBe(point.netWorth);
  });

  it('counts two accounts moved into a new category once', () => {
    const moved = applyCategoryOverrides(point, {
      [accountKey(point.accounts[0])]: 'Other assets', [accountKey(point.accounts[1])]: 'Other assets',
    });
    expect(moved.categories.find((c) => c.name === 'Other assets').total).toBe(6000);
    expect(Object.values(bandTotals(moved)).reduce((s, v) => s + v, 0)).toBe(point.netWorth);
  });

  it('ignores a category from the other group and unknown accounts', () => {
    expect(applyCategoryOverrides(point, { [accountKey(point.accounts[0])]: 'Loans', 'Nope||': 'Investments' })).toBe(point);
  });

  it('applies to every snapshot the account appears in', () => {
    const history = [point, snap('2026-02-28', { cash: 1200, invest: 5100, home: 200000, card: -250, loan: -149000 })];
    const overrides = { [accountKey(point.accounts[0])]: 'Investments' };
    const { bands, rows } = categorySeries(history.map((p) => applyCategoryOverrides(p, overrides)));
    expect(bands.map((b) => b.key)).not.toContain('Cash equivalents');
    expect(rows.map((r) => r.Investments)).toEqual([6000, 6300]);
  });
});

describe('loanSchedule', () => {
  // 300,000 at 6% over 30 years: 1,798.65 a month.
  const r = 0.005;
  const pay = (300000 * r) / (1 - (1 + r) ** -360);
  const onTrack = 300000 * (1 + r) ** 60 - (pay * ((1 + r) ** 60 - 1)) / r;

  it('finds the term and payment of a loan paid on schedule', () => {
    const s = loanSchedule({ originDate: '2020-01-01', amount: 300000, ratePct: 6, asOf: '2025-01-01', balance: onTrack });
    expect(s).toMatchObject({ termMonths: 360, payment: 1798.65, payoffDate: '2050-01-01', monthsAhead: 0 });
    expect(Math.abs(s.ahead)).toBeLessThan(1);
    expect(s.points[0]).toEqual({ date: '2020-01-01', value: 300000 });
    expect(s.points.at(-1).value).toBeLessThan(1);
  });

  it('shows how far ahead extra principal puts you', () => {
    const s = loanSchedule({ originDate: '2020-01-01', amount: 300000, ratePct: 6, asOf: '2025-01-01', balance: onTrack - 20000 });
    expect(s.termMonths).toBe(360);
    expect(s.ahead).toBeCloseTo(20000, 0);
    expect(s.monthsAhead).toBeGreaterThan(24);
  });

  it('uses the term you give instead of guessing', () => {
    const s = loanSchedule({ originDate: '2020-01-01', amount: 300000, ratePct: 6, asOf: '2025-01-01', balance: onTrack, termMonths: 180 });
    expect(s).toMatchObject({ termMonths: 180, guessed: false, payoffDate: '2035-01-01', monthsAhead: 0 });
    expect(s.ahead).toBeLessThan(-50000);
  });

  it('gives up without a month of history or with a balance that grew', () => {
    expect(loanSchedule({ originDate: '2025-01-01', amount: 300000, ratePct: 6, asOf: '2025-01-15', balance: 299000 })).toBeNull();
    expect(loanSchedule({ originDate: '2020-01-01', amount: 300000, ratePct: 6, asOf: '2025-01-01', balance: 500000 })).toBeNull();
  });
});

describe('outside account categories', () => {
  const base = snap('2026-01-31', { cash: 1000, invest: 5000, home: 200000, card: -300, loan: -150000, outside: 4000 });
  const point = { ...base, outsideByAccount: { HSA: 4000, 'Car loan': -9000 }, outside: -5000, netWorth: base.netWorth - 9000 };

  it('counts outside accounts as "Outside Fidelity" until you pick a category', () => {
    expect(bandTotals(point)['Outside Fidelity']).toBe(-5000);
    const [moved] = withOutsideCategories([point], { 'outside|HSA': 'Investments', 'outside|Car loan': 'Loans', 'Checking||Bank': 'Investments' });
    const totals = bandTotals(moved);
    expect(totals['Outside Fidelity']).toBeUndefined();
    expect(totals.Investments).toBe(9000);
    expect(totals.Loans).toBe(-159000);
    expect(changeBetween(point, moved).accounts.find((a) => a.name === 'HSA')).toBeUndefined();
    expect(viewTotals(moved).invested).toBe(viewTotals(point).invested + 4000);
    expect(loanSeries([moved])[0]).toMatchObject({ value: 159000, accounts: [{ name: 'Mortgage', owed: 150000 }, { name: 'Car loan', owed: 9000 }] });
  });

  it('leaves history alone without outside overrides', () => {
    const history = [point];
    expect(withOutsideCategories(history, { 'Checking||Bank': 'Investments' })).toBe(history);
  });
});

describe('unifyAccounts', () => {
  const account = (mask, type) => ({ group: 'asset', category: 'Investments', name: 'Brokerage A', balance: 100, type, mask, updated: '', institution: 'Bank' });
  const history = [
    { date: '2026-01-01', accounts: [account('', 'Brokerage - 123410 mins ago')] },
    { date: '2026-01-02', accounts: [account('', 'Brokerage -')] },
    { date: '2026-01-03', accounts: [account('1234', 'Brokerage')] },
  ];

  it('gives snapshots that missed the last digits the ones the others agree on', () => {
    const unified = unifyAccounts(history);
    expect(unified.map((p) => accountKey(p.accounts[0]))).toEqual(Array(3).fill('Brokerage A|1234|Bank'));
    expect(unified[0].accounts[0].type).toBe('Brokerage');
    expect(history[0].accounts[0].mask).toBe('');
    const overrides = { 'Brokerage A|1234|Bank': 'Cash equivalents' };
    expect(unified.map((p) => applyCategoryOverrides(p, overrides).accounts[0].category)).toEqual(Array(3).fill('Cash equivalents'));
    expect(accountSeries(unified, 'Brokerage A|1234|Bank')).toHaveLength(3);
  });

  it('leaves an account alone when its name has more than one set of digits', () => {
    const two = [...history, { date: '2026-01-04', accounts: [account('9999', 'Brokerage')] }];
    expect(unifyAccounts(two)[0].accounts[0].mask).toBe('');
  });
});

describe('growthOutlook', () => {
  const base = { from: '2026-01-31', netWorth: 100000, invested: 60000, perMonth: 1000 };

  it('starts the middle outlook at today\'s pace and compounds from there', () => {
    const o = growthOutlook({ ...base, months: 120 });
    expect(o.saving).toBe(700);
    expect(o.mid.points[0].value).toBeCloseTo(101000, 0);
    // A straight line would give 220,000 after ten years; growth on growth adds to it.
    expect(o.mid.points[119].value).toBeGreaterThan(220000);
    expect(o.low.points[119].value).toBeLessThan(o.mid.points[119].value);
    expect(o.high.points[119].value).toBeGreaterThan(o.mid.points[119].value);
  });

  it('dates a goal in each outlook, soonest at the fastest return', () => {
    const o = growthOutlook({ ...base, target: 250000 });
    expect(o.high.reached < o.mid.reached).toBe(true);
    expect(o.mid.reached < o.low.reached).toBe(true);
    expect(growthOutlook({ ...base, target: 50000 }).mid.reached).toBeNull();
  });

  it('with no returns, is the straight-line pace', () => {
    const o = growthOutlook({ ...base, returns: { low: 0, mid: 0, high: 0 }, months: 12 });
    expect(o.low.points[11].value).toBe(112000);
    expect(o.high.points[11].value).toBe(112000);
  });

  it('uses a known saving in place of the estimate', () => {
    const o = growthOutlook({ ...base, returns: { low: 0, mid: 0, high: 0 }, baseSaving: 300, months: 12 });
    expect(o.saving).toBe(300);
    expect(o.mid.points[11].value).toBe(103600);
  });

  it('uses a saving you set for an outlook, and the derived one for the rest', () => {
    const o = growthOutlook({ ...base, returns: { low: 0, mid: 0, high: 0 }, savings: { low: 200, mid: null, high: 2000 }, months: 12 });
    expect([o.low.saving, o.mid.saving, o.high.saving]).toEqual([200, 1000, 2000]);
    expect(o.low.points[11].value).toBe(102400);
    expect(o.high.points[11].value).toBe(124000);
  });
});

describe('withoutHomeEquity', () => {
  it('takes out each snapshot\'s equity and fills in the points around them', () => {
    const a = snap('2026-02-01', { cash: 1000, invest: 5000, home: 200000, card: 0, loan: -150000 });
    const b = snap('2026-04-01', { cash: 1000, invest: 5000, home: 210000, card: 0, loan: -148000 });
    const history = [
      { date: '2026-01-01', source: 'manual', netWorth: 50000, accounts: [], categories: [] },
      a,
      { date: '2026-03-02', source: 'manual', netWorth: 60000, accounts: [], categories: [] },
      b,
      { date: '2026-05-01', source: 'manual', netWorth: 70000, accounts: [], categories: [] },
    ];
    const values = withoutHomeEquity(history).map((p) => p.netWorth);
    // Equity 50,000 on Feb 1 and 62,000 on Apr 1: 29 of 59 days along on Mar 2.
    expect(values[2]).toBeCloseTo(60000 - (50000 + 12000 * (29 / 59)), 1);
    expect(values.filter((_, i) => i !== 2)).toEqual([0, 6000, 6000, 8000]);
  });

  it('leaves history with no account detail alone', () => {
    const history = [{ date: '2026-01-01', netWorth: 5 }];
    expect(withoutHomeEquity(history)).toBe(history);
  });

  it('doesn\'t treat a total with outside accounts as zero equity', () => {
    const a = snap('2026-04-01', { cash: 1000, invest: 5000, home: 200000, card: 0, loan: -150000 });
    const history = [
      { date: '2026-01-01', source: 'manual', netWorth: 56000, accounts: [], categories: [], outsideByAccount: { HSA: 500 } },
      a,
    ];
    expect(withoutHomeEquity(history).map((p) => p.netWorth)).toEqual([6000, 6000]);
  });

  it('takes nothing out before the home was bought', () => {
    const a = snap('2026-04-01', { cash: 1000, invest: 5000, home: 200000, card: 0, loan: -150000 });
    const history = [
      { date: '2025-01-01', source: 'manual', netWorth: 4000, accounts: [], categories: [] },
      { date: '2026-01-01', source: 'manual', netWorth: 56000, accounts: [], categories: [] },
      a,
    ];
    expect(withoutHomeEquity(history, { since: '2025-09-01' }).map((p) => p.netWorth)).toEqual([4000, 6000, 6000]);
  });
});
