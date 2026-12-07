// Net worth history: totals pasted from Fidelity Full View (with their account detail)
// and figures entered by hand. One row per date.
import { saveDbToBrowser } from '../dbStorage.js';
import { bootstrapSchema } from '../dbQueries.js';
import { binds, inTransaction, queryRows, round2, toNumber } from './sql.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const toPoint = (row) => {
  let details = null;
  try {
    details = row.details ? JSON.parse(row.details) : null;
  } catch {
    details = null;
  }
  return {
    id: Number(row.id),
    date: row.date,
    netWorth: toNumber(row.net_worth),
    assets: row.assets === null ? null : toNumber(row.assets),
    liabilities: row.liabilities === null ? null : toNumber(row.liabilities),
    source: row.source === 'fidelity' ? 'fidelity' : 'manual',
    categories: details?.categories ?? [],
    accounts: details?.accounts ?? [],
  };
};

/** Every recorded point, oldest first. */
export async function getNetWorthHistory(db) {
  await bootstrapSchema(db);
  const rows = await queryRows(db, 'SELECT * FROM net_worth_history ORDER BY date;');
  return rows.map(toPoint);
}

const pastedOn = async (db, date) =>
  (await queryRows(db, "SELECT id FROM net_worth_history WHERE date = ? AND source = 'fidelity';", binds(date)))[0];

/** Saves a parsed Fidelity page, replacing whatever was recorded on its date. */
export async function saveNetWorthSnapshot(db, snapshot) {
  await bootstrapSchema(db);
  if (!ISO_DATE.test(snapshot?.date || '')) throw new Error('The snapshot has no date.');
  if (!Number.isFinite(snapshot.netWorth)) throw new Error('The snapshot has no net worth total.');
  const details = JSON.stringify({ categories: snapshot.categories ?? [], accounts: snapshot.accounts ?? [] });
  await db.exec(`
    INSERT INTO net_worth_history (date, net_worth, assets, liabilities, source, details)
    VALUES (?, ?, ?, ?, 'fidelity', ?)
    ON CONFLICT(date) DO UPDATE SET
      net_worth = excluded.net_worth, assets = excluded.assets, liabilities = excluded.liabilities,
      source = excluded.source, details = excluded.details;
  `, binds(snapshot.date, round2(snapshot.netWorth), snapshot.assets ?? null, snapshot.liabilities ?? null, details));
  await saveDbToBrowser(db);
}

/**
 * Records a hand-entered total. Passing `id` edits that point (and moves it if the date
 * changed). A date that already has a pasted Fidelity snapshot is left alone.
 */
export async function setNetWorthPoint(db, { id = null, date, netWorth }) {
  await bootstrapSchema(db);
  const value = toNumber(typeof netWorth === 'string' ? netWorth.replace(/[$,\s]/g, '') : netWorth, NaN);
  if (!ISO_DATE.test(date || '')) throw new Error('Enter the date.');
  if (!Number.isFinite(value)) throw new Error('Enter the net worth.');
  const pasted = await pastedOn(db, date);
  if (pasted && Number(pasted.id) !== Number(id)) {
    throw new Error(`${date} already has a pasted Fidelity snapshot. Delete it first to enter a figure by hand.`);
  }
  await inTransaction(db, async () => {
    if (id !== null) await db.exec('DELETE FROM net_worth_history WHERE id = ? AND date <> ?;', binds(id, date));
    await db.exec(`
      INSERT INTO net_worth_history (date, net_worth, source) VALUES (?, ?, 'manual')
      ON CONFLICT(date) DO UPDATE SET net_worth = excluded.net_worth, assets = NULL, liabilities = NULL,
        source = 'manual', details = NULL;
    `, binds(date, round2(value)));
  });
  await saveDbToBrowser(db);
}

/** Adds many hand-entered totals at once. Dates with a pasted snapshot keep it. */
export async function importNetWorthPoints(db, points) {
  await bootstrapSchema(db);
  const existing = new Map((await getNetWorthHistory(db)).map((p) => [p.date, p]));
  const result = { added: 0, updated: 0, keptSnapshots: 0 };
  await inTransaction(db, async () => {
    for (const { date, netWorth } of points) {
      if (!ISO_DATE.test(date || '') || !Number.isFinite(netWorth)) continue;
      const current = existing.get(date);
      if (current?.source === 'fidelity') {
        result.keptSnapshots += 1;
        continue;
      }
      await db.exec(`
        INSERT INTO net_worth_history (date, net_worth, source) VALUES (?, ?, 'manual')
        ON CONFLICT(date) DO UPDATE SET net_worth = excluded.net_worth;
      `, binds(date, round2(netWorth)));
      result[current ? 'updated' : 'added'] += 1;
    }
  });
  await saveDbToBrowser(db);
  return result;
}

export async function deleteNetWorthPoint(db, id) {
  await db.exec('DELETE FROM net_worth_history WHERE id = ?;', binds(id));
  await saveDbToBrowser(db);
}

/** The point closest to `daysBack` days before the latest one, for "change over" figures. */
export function pointBefore(history, daysBack) {
  if (history.length < 2) return null;
  const latest = history[history.length - 1];
  const target = new Date(`${latest.date}T00:00:00Z`);
  target.setUTCDate(target.getUTCDate() - daysBack);
  const targetIso = target.toISOString().slice(0, 10);
  // The latest point on or before the target, else the earliest point there is.
  const earlier = history.filter((p) => p.date <= targetIso);
  const found = earlier.length ? earlier[earlier.length - 1] : history[0];
  return found === latest ? null : found;
}

// ── Accounts outside Fidelity ────────────────────────────────────────────────
// Balances entered under "Accounts outside Fidelity" (the account_balances table) are added
// on top of every recorded total, so an account Fidelity never sees still counts, back
// through its history.

/** Each account with dated balances, oldest first, and whether it adds to net worth. */
export async function getOutsideAccounts(db) {
  await bootstrapSchema(db);
  const rows = await queryRows(db, `
    SELECT b.account, b.date, b.balance, COALESCE(s.add_to_net_worth, 1) AS include
    FROM account_balances b LEFT JOIN account_settings s ON s.account = b.account
    ORDER BY b.account, b.date;
  `);
  const byAccount = new Map();
  for (const row of rows) {
    if (!byAccount.has(row.account)) {
      byAccount.set(row.account, { account: row.account, include: Number(row.include) === 1, balances: [] });
    }
    byAccount.get(row.account).balances.push({ date: row.date, balance: toNumber(row.balance) });
  }
  return [...byAccount.values()];
}

export async function setAccountAddsToNetWorth(db, account, include) {
  await bootstrapSchema(db);
  await db.exec(
    'INSERT INTO account_settings (account, add_to_net_worth) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET add_to_net_worth = excluded.add_to_net_worth;',
    binds(account, include ? 1 : 0),
  );
  await saveDbToBrowser(db);
}

/** Saves many dated balances for one account, replacing any on the same dates. */
export async function importAccountBalances(db, account, points) {
  await bootstrapSchema(db);
  const name = String(account ?? '').trim();
  if (!name) throw new Error('Enter the account name.');
  let saved = 0;
  await inTransaction(db, async () => {
    for (const { date, netWorth } of points) {
      if (!ISO_DATE.test(date || '') || !Number.isFinite(netWorth)) continue;
      await db.exec(
        'INSERT INTO account_balances (account, date, balance) VALUES (?, ?, ?) ON CONFLICT(account, date) DO UPDATE SET balance = excluded.balance;',
        binds(name, date, round2(netWorth)),
      );
      saved += 1;
    }
  });
  await saveDbToBrowser(db);
  return saved;
}

const daysBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/**
 * An account's balance on `date`: straight-line between the balances around it, the last
 * balance after them, and nothing before the first (the account didn't count yet).
 */
export function balanceOn(balances, date) {
  if (balances.length === 0 || date < balances[0].date) return null;
  const nextIndex = balances.findIndex((b) => b.date > date);
  if (nextIndex === -1) return balances[balances.length - 1].balance;
  const before = balances[nextIndex - 1];
  const after = balances[nextIndex];
  const share = daysBetween(before.date, date) / daysBetween(before.date, after.date);
  return round2(before.balance + (after.balance - before.balance) * share);
}

/**
 * Accounts in a pasted page that are also outside accounts added to net worth, so they
 * would count twice. `outsideNames` are the included outside accounts' names.
 */
export function doubleCountedAccounts(accounts, outsideNames) {
  const outside = new Set([...outsideNames].map((name) => String(name).trim().toLowerCase()));
  return (accounts ?? []).filter((a) => a.balance !== null && outside.has(String(a.name).trim().toLowerCase())).map((a) => a.name);
}

/** Recorded totals with the included outside accounts added on each date. */
export function addOutsideAccounts(history, accounts) {
  const included = accounts.filter((a) => a.include);
  return history.map((point) => {
    const outsideByAccount = {};
    let outside = 0;
    for (const { account, balances } of included) {
      const value = balanceOn(balances, point.date);
      if (value === null) continue;
      outsideByAccount[account] = value;
      outside += value;
    }
    return { ...point, recorded: point.netWorth, outside: round2(outside), outsideByAccount, netWorth: round2(point.netWorth + outside) };
  });
}

// ── Goal ────────────────────────────────────────────────────────────────────
const GOAL_KEY = 'net_worth_goal';

/** The net worth goal ({ amount, label }), or null when none is set. */
export async function getNetWorthGoal(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(GOAL_KEY));
  try {
    const goal = row ? JSON.parse(row.value) : null;
    return goal && Number.isFinite(goal.amount) ? { amount: goal.amount, label: String(goal.label ?? '') } : null;
  } catch {
    return null;
  }
}

/** Saves the goal; null (or no amount) clears it. */
export async function setNetWorthGoal(db, goal) {
  await bootstrapSchema(db);
  const amount = toNumber(typeof goal?.amount === 'string' ? goal.amount.replace(/[$,\s]/g, '') : goal?.amount, NaN);
  if (goal && !Number.isFinite(amount)) throw new Error('Enter the goal amount.');
  if (!goal) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(GOAL_KEY));
  else {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(GOAL_KEY, JSON.stringify({ amount: round2(amount), label: String(goal.label ?? '').trim() })),
    );
  }
  await saveDbToBrowser(db);
}

// ── Loan interest rate, for the payoff estimate ───────────────────────────────
const LOAN_RATE_KEY = 'net_worth_loan_rate';

export async function getLoanRate(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(LOAN_RATE_KEY));
  const rate = row ? Number(row.value) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Saves the loan's annual interest rate in percent; null or blank clears it. */
export async function setLoanRate(db, rate) {
  await bootstrapSchema(db);
  const value = rate === null || String(rate).trim() === '' ? null : Number(String(rate).replace(/[%\s]/g, ''));
  if (value !== null && !(Number.isFinite(value) && value > 0 && value < 30)) throw new Error('Enter the rate as a percent, like 6.25.');
  if (value === null) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(LOAN_RATE_KEY));
  else {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(LOAN_RATE_KEY, String(value)),
    );
  }
  await saveDbToBrowser(db);
}

// ── Your categories for accounts, applied over Fidelity's on every snapshot ───────
const CATEGORY_KEY = 'net_worth_category_overrides';

/** { [accountKey]: category } for accounts you've moved to another category. */
export async function getCategoryOverrides(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(CATEGORY_KEY));
  try {
    const value = row ? JSON.parse(row.value) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Puts an account in `category`; null puts it back in Fidelity's category. */
export async function setCategoryOverride(db, key, category) {
  const overrides = await getCategoryOverrides(db);
  if (category) overrides[key] = String(category);
  else delete overrides[key];
  if (Object.keys(overrides).length === 0) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(CATEGORY_KEY));
  else {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(CATEGORY_KEY, JSON.stringify(overrides)),
    );
  }
  await saveDbToBrowser(db);
}

// ── Where the loan started, for reference ────────────────────────────────────
const LOAN_ORIGIN_KEY = 'net_worth_loan_origin';

/** The loan's start date, original balance and term in years ({ date, amount, termYears|null }), or null. */
export async function getLoanOrigin(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(LOAN_ORIGIN_KEY));
  try {
    const origin = row ? JSON.parse(row.value) : null;
    return origin && ISO_DATE.test(origin.date) && Number.isFinite(origin.amount) && origin.amount > 0
      ? { date: origin.date, amount: origin.amount, termYears: Number(origin.termYears) > 0 ? Number(origin.termYears) : null }
      : null;
  } catch {
    return null;
  }
}

/** Saves the start date, original balance and optional term; null, or date and balance blank, clears them. */
export async function setLoanOrigin(db, origin) {
  await bootstrapSchema(db);
  const date = String(origin?.date ?? '').trim();
  const rawAmount = String(origin?.amount ?? '').trim();
  if (!origin || (!date && !rawAmount)) {
    await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(LOAN_ORIGIN_KEY));
  } else {
    const amount = Math.abs(toNumber(rawAmount.replace(/[$,\s]/g, ''), NaN));
    if (!ISO_DATE.test(date)) throw new Error('Enter the date the loan started.');
    if (!(amount > 0)) throw new Error('Enter the original loan balance.');
    const rawTerm = String(origin.termYears ?? '').trim();
    const termYears = rawTerm === '' ? null : Number(rawTerm);
    if (termYears !== null && !(Number.isInteger(termYears) && termYears > 0 && termYears <= 50)) throw new Error('Enter the term in whole years, like 30.');
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(LOAN_ORIGIN_KEY, JSON.stringify({ date, amount: round2(amount), termYears })),
    );
  }
  await saveDbToBrowser(db);
}

// ── The goal outlooks: yearly return and monthly saving for each ──────────────────
const OUTLOOKS_KEY = 'net_worth_outlooks';
const LEVELS = ['low', 'mid', 'high'];
const parseNumber = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : Number(String(v).replace(/[$,%\s]/g, '')));

/**
 * { returns: { low, mid, high } in percent a year, savings: { low, mid, high } in dollars a
 * month, each null for "from your pace" }, or null when nothing's been set.
 */
export async function getOutlookSettings(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(OUTLOOKS_KEY));
  try {
    const value = row ? JSON.parse(row.value) : null;
    if (!value || !LEVELS.every((k) => Number.isFinite(value.returns?.[k]))) return null;
    const savings = Object.fromEntries(LEVELS.map((k) => [k, Number.isFinite(value.savings?.[k]) ? value.savings[k] : null]));
    return { returns: Object.fromEntries(LEVELS.map((k) => [k, value.returns[k]])), savings };
  } catch {
    return null;
  }
}

/** Saves the outlooks' returns and savings (a blank saving means "from your pace"); null resets. */
export async function setOutlookSettings(db, settings) {
  await bootstrapSchema(db);
  if (!settings) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(OUTLOOKS_KEY));
  else {
    const returns = Object.fromEntries(LEVELS.map((k) => [k, parseNumber(settings.returns?.[k])]));
    if (!LEVELS.every((k) => Number.isFinite(returns[k]) && returns[k] > -50 && returns[k] < 50)) {
      throw new Error('Enter each return as a percent, like 6.');
    }
    if (!(returns.low <= returns.mid && returns.mid <= returns.high)) throw new Error('Order the returns from slow to fast.');
    const savings = Object.fromEntries(LEVELS.map((k) => [k, parseNumber(settings.savings?.[k])]));
    if (!LEVELS.every((k) => savings[k] === null || Number.isFinite(savings[k]))) throw new Error('Enter each monthly saving as an amount, or leave it blank.');
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(OUTLOOKS_KEY, JSON.stringify({ returns, savings })),
    );
  }
  await saveDbToBrowser(db);
}

// ── Whether the goal and outlooks leave home equity out ──────────────────────────
const GOAL_EXCLUDES_HOME_KEY = 'net_worth_goal_excludes_home';

export async function getGoalExcludesHome(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(GOAL_EXCLUDES_HOME_KEY));
  return row?.value === '1';
}

export async function setGoalExcludesHome(db, exclude) {
  await bootstrapSchema(db);
  if (exclude) {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(GOAL_EXCLUDES_HOME_KEY, '1'),
    );
  } else await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(GOAL_EXCLUDES_HOME_KEY));
  await saveDbToBrowser(db);
}
