// Parses text copied from Fidelity Full View's Net worth page and pasted lists of
// historical net worth figures. Pure functions: no database access.
import { parseAmount, parseDateToIso } from '../csvImporter.js';
import { round2 } from './sql.js';
import { todayIso } from '../dates.js';

const MONEY = String.raw`[-−]?\s?\$\s?[\d,]+(?:\.\d{1,2})?`;
const moneyValue = (text) => parseAmount(String(text).replace(/\s/g, ''));

// How fresh Fidelity says a balance is: "Just now", "7 hours ago", or a date for manual entries.
const UPDATED = String.raw`Just now|\d+\s+(?:second|min(?:ute)?|hour|day|week|month|year)s?\s+ago|\d{1,2}\/\d{1,2}\/\d{4}`;
const UPDATED_AT_END = new RegExp(`\\s*(${UPDATED})$`, 'i');
const UPDATED_ALONE = new RegExp(`^(?:${UPDATED})$`, 'i');

// Section ends: everything after these is links and disclaimers.
const END_OF_ACCOUNTS = /^(Hidden accounts|Edit non-Fidelity accounts|Download summary|Did you find this page helpful)/i;

// Browsers copy odd spaces (no-break, narrow, zero-width) and minus signs; make them plain.
// With splitTabs, cells copied from a table row become lines of their own.
const cleanLines = (text, { splitTabs = false } = {}) => String(text || '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
  .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
  .replace(/[\u2212\u2013](?=\s?\$)/g, '-')
  .split(splitTabs ? /[\n\t]/ : '\n')
  .map((line) => line.replace(/\t+/g, ' ').replace(/\s{2,}/g, ' ').trim());

/**
 * Reads the Net worth page. Returns null when the text doesn't look like that page.
 *
 * Fidelity's copy puts each account on two lines:
 *   "Card 2-$30.00CreditCard2 days ago"      name, balance, type (with last 4), last updated
 *   "Example Card Co - via Direct Web API"        institution
 * and each group or category on one line with nothing after the total ("Loans -$120,000.00").
 */
export function parseFidelityNetWorth(text, { today } = {}) {
  const lines = cleanLines(text);

  let netWorth = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (netWorth === null && /^Net worth$/i.test(lines[i])) {
      const next = lines.slice(i + 1, i + 3).find((line) => new RegExp(`^${MONEY}$`).test(line));
      if (next) netWorth = moneyValue(next);
    }
  }
  const asOf = findAsOfDate(lines);

  // Read the accounts both ways and keep whichever agrees with the page's own totals, so a
  // page that mixes the two layouts can't produce junk categories.
  const candidates = [parseInlineAccounts(lines), parseAccountBlocks(text)].filter(Boolean);
  const scored = candidates.map((c) => ({ ...c, misses: reconcile(c).length }));
  const best = scored
    .filter((c) => c.accounts.length > 0)
    .sort((x, y) => x.misses - y.misses || y.accounts.length - x.accounts.length)[0];
  const totals = {
    assets: best?.totals.assets ?? scored.map((c) => c.totals.assets).find((v) => v !== null) ?? null,
    liabilities: best?.totals.liabilities ?? scored.map((c) => c.totals.liabilities).find((v) => v !== null) ?? null,
  };
  const categories = best?.categories ?? [];
  const accounts = best?.accounts ?? [];

  if (accounts.length === 0 && netWorth === null) return null;

  const sum = (g) => round2(accounts.filter((a) => a.group === g).reduce((acc, a) => acc + (a.balance ?? 0), 0));
  // With neither a page total nor any account, a side is unknown, not zero.
  const assets = totals.assets ?? (accounts.length ? sum('asset') : null);
  const liabilities = totals.liabilities ?? (accounts.length ? sum('liability') : null);
  const resolvedNetWorth = netWorth ?? round2((assets ?? 0) + (liabilities ?? 0));

  const warnings = [];
  if (!asOf) warnings.push('No "As of" date found; using today.');
  if (accounts.length === 0) {
    // Show what came after the heading, so a new page layout can be diagnosed from the warning.
    const raw = String(text).split(/\r?\n/).filter((line) => line.trim());
    const at = raw.findIndex((line) => /Net worth accounts/i.test(line));
    const sample = at >= 0
      ? ` The lines after "Net worth accounts" were: ${JSON.stringify(raw.slice(at + 1, at + 5))}`
      : ' The page has no "Net worth accounts" heading.';
    warnings.push(`No account lines found; only the total will be saved.${sample}`);
  }
  const mismatches = accounts.length > 0 ? reconcile({ totals, categories, accounts }) : [];
  warnings.push(...mismatches);
  if (assets !== null && liabilities !== null && Math.abs(round2(assets + liabilities) - resolvedNetWorth) > 0.01) {
    const message = `Assets minus liabilities is ${round2(assets + liabilities).toFixed(2)}, but the page says ${resolvedNetWorth.toFixed(2)}.`;
    warnings.push(message);
    mismatches.push(message);
  }

  const date = asOf || today || todayIso();
  // Balances Fidelity hasn't refreshed in a month. Manual entries are dated when typed in.
  const stale = accounts
    .filter((a) => !/^Manual Entry$/i.test(a.institution) && daysOld(a.updated, date) > 30)
    .map((a) => ({ name: a.name, updated: a.updated }));

  return {
    date,
    netWorth: resolvedNetWorth,
    assets,
    liabilities,
    categories,
    accounts,
    warnings,
    stale,
    // The accounts don't add up to the page's totals: likely a cut-off or misread paste.
    mismatched: mismatches.length > 0,
  };
}

// The page's own date: "As of 10/12/2026" or "As of Dec-03-2026" in the summary, else the
// breakdown's "As of 06:55 p.m. ET Dec-03-2026". Never the debt paydown's date, which says
// when the loan figures were last refreshed.
function findAsOfDate(lines) {
  const DATE = String.raw`(\d{1,2}\/\d{1,2}\/\d{4}|[A-Za-z]{3,9}-\d{1,2}-\d{4})`;
  const plain = new RegExp(`^As of\\s+${DATE}$`, 'i');
  const timed = new RegExp(`^As of\\s+\\d{1,2}:\\d{2}\\s*[ap]\\.?m\\.?(?:\\s+[A-Z]{2,3})?\\s+${DATE}$`, 'i');
  const underDebt = (i) => lines.slice(Math.max(0, i - 3), i).some((line) => /debt paydown|pay down/i.test(line));
  let fallback = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (underDebt(i)) continue;
    const match = lines[i].match(plain);
    if (match) return parseDateToIso(match[1], 'MDY');
    const late = lines[i].match(timed);
    if (late && !fallback) fallback = parseDateToIso(late[1], 'MDY');
  }
  return fallback;
}

// Every way the accounts disagree with the page: group totals, then each category's total.
function reconcile({ totals, categories, accounts }) {
  const out = [];
  const sum = (rows) => round2(rows.reduce((acc, a) => acc + (a.balance ?? 0), 0));
  for (const [group, key, label] of [['asset', 'assets', 'Asset'], ['liability', 'liabilities', 'Liability']]) {
    const total = sum(accounts.filter((a) => a.group === group));
    if (totals[key] !== null && Math.abs(total - totals[key]) > 0.01) {
      out.push(`${label} accounts add up to ${total.toFixed(2)}, but the page says ${totals[key].toFixed(2)}.`);
    }
  }
  for (const c of categories) {
    const rows = accounts.filter((a) => a.group === c.group && a.category === c.name);
    if (rows.length === 0 && Math.abs(c.total) < 0.01) continue;
    const total = sum(rows);
    if (Math.abs(total - c.total) > 0.01) out.push(`${c.name} accounts add up to ${total.toFixed(2)}, but the page says ${c.total.toFixed(2)}.`);
  }
  return out;
}

const UNIT_DAYS = { second: 0, sec: 0, min: 0, minute: 0, hour: 0, day: 1, week: 7, month: 30.44, year: 365.25 };

/** How many days before `asOf` Fidelity last updated a balance ("3 weeks ago", "09/12/2025"). */
export function daysOld(updated, asOf) {
  const relative = String(updated || '').match(/^(\d+)\s+(second|sec|min|minute|hour|day|week|month|year)s?\s+ago$/i);
  if (relative) return Number(relative[1]) * UNIT_DAYS[relative[2].toLowerCase()];
  const iso = /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(updated || '') ? parseDateToIso(updated, 'MDY') : null;
  if (!iso || !asOf) return 0;
  return (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000;
}

/**
 * Reads the 2026-10 layout, where each account is one line plus its institution:
 *   "Card 2-$30.00CreditCard2 days ago"   name, balance, type (with last 4), last updated
 *   "Example Card Co - via Direct Web API"
 * and each group or category is one line ("Liabilities -$120,075.00", "Loans -$120,000.00").
 */
function parseInlineAccounts(lines) {
  const groupHeader = new RegExp(`^(Assets|Liabilities)\\s*(${MONEY})$`, 'i');
  const totalLine = new RegExp(`^([^$]*[A-Za-z][^$]*?)\\s*(${MONEY})$`);
  const accountLine = new RegExp(`^(.*?[A-Za-z0-9)].*?)\\s*(${MONEY})(.*)$`);

  const totals = { assets: null, liabilities: null };
  const categories = [];
  const accounts = [];
  let group = null;
  let category = null;
  let lastAccount = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    if (group && END_OF_ACCOUNTS.test(line)) break;

    const header = line.match(groupHeader);
    if (header) {
      group = header[1].toLowerCase() === 'assets' ? 'asset' : 'liability';
      totals[group === 'asset' ? 'assets' : 'liabilities'] = moneyValue(header[2]);
      category = null;
      lastAccount = null;
      continue;
    }
    if (!group) continue;

    // Category breakdown at the top of a group: "Investments" then "$60,000.0027.97%".
    if (/%$/.test(line)) continue;

    const total = line.match(totalLine);
    if (total) {
      category = total[1].trim();
      categories.push({ group, name: category, total: moneyValue(total[2]) });
      lastAccount = null;
      continue;
    }

    const unavailable = line.match(/^(.+?)\s*Access balance info$/i);
    const account = unavailable ? null : line.match(accountLine);
    if (account || unavailable) {
      const name = (unavailable ? unavailable[1] : account[1]).trim();
      let rest = unavailable ? '' : account[3].trim();
      // An account without a balance has its type on the next non-blank line.
      if (unavailable) {
        const next = lines.slice(i + 1).findIndex(Boolean);
        if (next >= 0 && UPDATED_AT_END.test(lines[i + 1 + next])) {
          rest = lines[i + 1 + next];
          i += 1 + next;
        }
      }
      const updatedMatch = rest.match(UPDATED_AT_END);
      const type = (updatedMatch ? rest.slice(0, updatedMatch.index) : rest).trim();
      const lastDigits = type.match(/\s-\s*(\d{3,4})$/);
      lastAccount = {
        group,
        category: category || (group === 'asset' ? 'Assets' : 'Liabilities'),
        name,
        balance: unavailable ? null : moneyValue(account[2]),
        type: lastDigits ? type.slice(0, lastDigits.index).trim() : type,
        mask: lastDigits ? lastDigits[1] : '',
        updated: updatedMatch ? updatedMatch[1] : '',
        institution: '',
      };
      accounts.push(lastAccount);
      continue;
    }

    // The line under an account names its institution. Anything else ("OtherIs anything
    // missing?", "Add other items") is page furniture.
    if (lastAccount && !lastAccount.institution) {
      lastAccount.institution = line;
      lastAccount = null;
    }
  }

  return { totals, categories, accounts };
}

const LIABILITY_CATEGORY = /credit|loan|mortgage|liabilit|debt/i;
// Fidelity's category names, so a category line isn't mistaken for an account with one balance.
// Case matters: account types such as "cash" and "Mortgage" sit on lines of their own too.
const KNOWN_CATEGORY = /^(Cash equivalents|Investments|Real estate|Vehicles|Cryptocurrency|Insurance|Other(?: assets| liabilities)?|Credit cards|Loans|Other loans)$/;

/**
 * Reads the 2026-12 layout, where the summary gives each total under its label
 *   "Assets" / "$630,756.93" / "Liabilities" / "-$231,616.00"
 * and, under "Net worth accounts", each category is one line ("Credit cards -$188.00") and
 * each account is its name and balance (or "Access balance info") followed by its type,
 * " - 1234", when it was updated, and its institution. Those fields come one per line, or
 * several to a line when the browser copies them as table cells or runs them together.
 * Returns null when there is no "Net worth accounts" section.
 */
function parseAccountBlocks(text) {
  const lines = cleanLines(text, { splitTabs: true });
  const start = lines.findIndex((line) => /^Net worth accounts\b/i.test(line));
  if (start < 0) return null;

  const money = new RegExp(`^${MONEY}$`);
  const totals = { assets: null, liabilities: null };
  const head = lines.slice(0, start).filter(Boolean);
  for (let i = 0; i < head.length; i += 1) {
    const label = head[i].match(new RegExp(`^(Assets|Liabilities)(?:\\s*(${MONEY}))?$`, 'i'));
    const key = label && label[1].toLowerCase();
    if (!key || totals[key] !== null) continue;
    if (label[2]) totals[key] = moneyValue(label[2]);
    else if (money.test(head[i + 1] || '')) totals[key] = moneyValue(head[i + 1]);
  }

  // The section's lines with blanks dropped, up to the disclaimers.
  const section = [];
  for (const line of lines.slice(start + 1)) {
    if (END_OF_ACCOUNTS.test(line)) break;
    if (line && !/^Download$/i.test(line)) section.push(line);
  }

  const UNAVAILABLE = /^Access balance info$/i;
  const nameAndBalance = new RegExp(`^(.*?[A-Za-z0-9)].*?)\\s*(${MONEY}|Access balance info)(.*)$`, 'i');
  const isBalance = (line) => money.test(line || '') || UNAVAILABLE.test(line || '');
  // An account starts with its name, then its balance on the next line or later on the same one.
  const accountAt = (i) => {
    const line = section[i];
    if (!line || isBalance(line)) return null;
    if (isBalance(section[i + 1])) return { name: line, balance: section[i + 1], rest: '', next: i + 2 };
    const inline = line.match(nameAndBalance);
    if (inline) return { name: inline[1].trim(), balance: inline[2], rest: inline[3].trim(), next: i + 1 };
    return null;
  };
  // "Credit cards -$188.00", or a bare "Other" when that category has no total.
  const categoryLine = new RegExp(`^([A-Za-z][A-Za-z &/-]*?)\\s*(${MONEY})$`);
  const categoryAt = (i) => {
    const line = section[i];
    if (!line || isBalance(section[i + 1])) return null;
    const total = line.match(categoryLine);
    if (!total) return KNOWN_CATEGORY.test(line) ? { name: line, total: null } : null;
    const name = total[1].trim();
    // A one-line "name $balance" is an account unless the name is a category's or accounts follow.
    const accountsFollow = Boolean(accountAt(i + 1)) || KNOWN_CATEGORY.test(section[i + 1] || '');
    return KNOWN_CATEGORY.test(name) || accountsFollow ? { name, total: moneyValue(total[2]) } : null;
  };
  const isBoundary = (k) => k >= section.length || Boolean(categoryAt(k)) || Boolean(accountAt(k));

  const categories = [];
  const accounts = [];
  let category = null;
  let group = 'asset';
  for (let i = 0; i < section.length; i += 1) {
    const header = categoryAt(i);
    if (header) {
      category = header.name;
      group = LIABILITY_CATEGORY.test(category) || header.total < 0 ? 'liability' : 'asset';
      if (header.total !== null) categories.push({ group, name: category, total: header.total });
      continue;
    }
    const start = accountAt(i);
    if (!start) continue; // "Is anything missing?", "Add other items"

    // Type, last digits and last updated, up to the line that says when it was updated.
    const fields = start.rest ? [start.rest] : [];
    let j = start.next;
    while (!UPDATED_AT_END.test(fields.join(' ')) && fields.length < 3 && !isBoundary(j)) fields.push(section[j++]);
    if (!UPDATED_AT_END.test(fields.join(' ')) && fields.length > 1) {
      // Nothing said when it was updated: keep the type and give the rest back.
      j -= fields.length - (start.rest ? 0 : 1);
      fields.length = 1;
    }
    let rest = fields.join(' ').trim();
    const updatedMatch = rest.match(UPDATED_AT_END);
    if (updatedMatch) rest = rest.slice(0, updatedMatch.index).trim();
    const lastDigits = rest.match(/(?:^|\s)-\s*(\d{3,4})$/);
    const type = (lastDigits ? rest.slice(0, lastDigits.index) : rest).trim();
    const institution = isBoundary(j) ? '' : section[j++];
    accounts.push({
      group,
      category: category || (group === 'asset' ? 'Assets' : 'Liabilities'),
      name: start.name,
      balance: UNAVAILABLE.test(start.balance) ? null : moneyValue(start.balance),
      type,
      mask: lastDigits ? lastDigits[1] : '',
      updated: updatedMatch ? updatedMatch[1] : '',
      institution,
    });
    i = j - 1;
  }
  return { totals, categories, accounts };
}

const DATE_PATTERNS = [
  /\b\d{4}-\d{1,2}-\d{1,2}\b/,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/,
  /\b[A-Za-z]{3,9}\.?[\s-]+\d{1,2}(?:st|nd|rd|th)?,?[\s-]+\d{4}\b/,
  /\b\d{1,2}[\s-]+[A-Za-z]{3,9}\.?,?[\s-]+\d{4}\b/,
];

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Month-only dates, as monthly charts label them ("Jan 2023", "January '23", "01/2023",
// "2023-01"). They count as the last day of that month.
const MONTH_PATTERNS = [
  { pattern: /\b([A-Za-z]{3,9})\.?,?\s+'?(\d{4}|\d{2})\b/, month: (m) => MONTH_NAMES.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, year: (m) => m[2] },
  { pattern: /\b(\d{1,2})\/(\d{4})\b/, month: (m) => Number(m[1]), year: (m) => m[2] },
  { pattern: /\b(\d{4})-(\d{1,2})\b/, month: (m) => Number(m[2]), year: (m) => m[1] },
];

const monthEnd = (year, month) => {
  const y = Number(String(year).length === 2 ? `20${year}` : year);
  if (!(month >= 1 && month <= 12) || y < 1900) return null;
  return new Date(Date.UTC(y, month, 0)).toISOString().slice(0, 10);
};

const findDate = (line) => {
  const without = (match) => line.slice(0, match.index) + ' ' + line.slice(match.index + match[0].length);
  for (const pattern of DATE_PATTERNS) {
    const match = line.match(pattern);
    if (!match) continue;
    const iso = parseDateToIso(match[0]);
    if (iso) return { iso, rest: without(match) };
  }
  for (const { pattern, month, year } of MONTH_PATTERNS) {
    const match = line.match(pattern);
    if (!match) continue;
    const iso = monthEnd(year(match), month(match));
    if (iso) return { iso, rest: without(match) };
  }
  return null;
};

// "$250K" and "$1.2M", as chart labels abbreviate.
const scaledValue = (raw) => {
  const suffix = raw.match(/([kKmM])$/);
  const value = moneyValue(suffix ? raw.slice(0, -1) : raw);
  if (value === null || !suffix) return value;
  return value * (suffix[1].toLowerCase() === 'k' ? 1e3 : 1e6);
};

const findValue = (text) => {
  const match = text.match(/\(?[-−]?\s?\$?\s?\d[\d,]*(?:\.\d+)?\)?(?:\s?[kKmM]\b)?/g);
  if (!match) return null;
  // The largest-looking figure on the line is the balance, not a stray day or percent.
  const values = match.map((m) => scaledValue(m.replace(/\s/g, ''))).filter((v) => v !== null && Number.isFinite(v));
  if (values.length === 0) return null;
  return values.reduce((best, v) => (Math.abs(v) > Math.abs(best) ? v : best));
};

/**
 * Reads pasted history: one date and one figure per line ("10/12/2026 $123,456.78",
 * "2026-10-12,123456.78", "Oct 12, 2026\t$123,456.78", "Jan 2023 $250K"), or a date line followed by its
 * figure on the next line, as a copied table often comes out.
 */
export function parseNetWorthHistory(text) {
  const fromJson = parseHistoryJson(text);
  if (fromJson) return fromJson;

  let lines = cleanLines(text).filter(Boolean);
  // A copied Credit Karma page carries just the chart point under the pointer (between the
  // totals and the range buttons); everything after it is spending and transactions.
  const isCreditKarma = /Credit Karma/i.test(text) && lines.includes('30D');
  if (isCreditKarma) {
    const start = lines.findIndex((line) => /^Net worth$/i.test(line));
    lines = lines.slice(start + 1, lines.indexOf('30D'));
  }
  const byDate = new Map();
  const skipped = [];
  let pendingDate = null;

  // Statements with a column per year ("2025 2024 2023") and an "Ending Balance" row give
  // year-end balances.
  let years = null;
  const yearEndLines = new Set();
  lines.forEach((line, index) => {
    if (/^(\d{4})(\s+\d{4})*$/.test(line)) {
      years = line.split(/\s+/);
      return;
    }
    if (!years || !/^Ending Balance\b/i.test(line)) return;
    const amounts = line.match(new RegExp(MONEY, 'g')) ?? [];
    if (amounts.length !== years.length) return;
    years.forEach((year, i) => byDate.set(`${year}-12-31`, round2(moneyValue(amounts[i]))));
    yearEndLines.add(index);
    years = null;
  });

  for (const [index, line] of lines.entries()) {
    if (yearEndLines.has(index) || /^(\d{4})(\s+\d{4})*$/.test(line)) continue;
    const date = findDate(line);
    if (date) {
      const value = findValue(date.rest);
      if (value !== null) {
        byDate.set(date.iso, round2(value));
        pendingDate = null;
      } else {
        if (pendingDate) skipped.push(pendingDate.line);
        pendingDate = { iso: date.iso, line };
      }
      continue;
    }
    // Only a line that is just an amount belongs to the date above it.
    const value = /^\(?[-−]?\s?\$?\s?\d[\d,]*(\.\d+)?\)?(\s?[kKmM])?$/.test(line) ? findValue(line) : null;
    if (pendingDate && value !== null) {
      byDate.set(pendingDate.iso, round2(value));
      pendingDate = null;
    } else if (/\d/.test(line)) {
      skipped.push(line);
    }
  }
  if (pendingDate) skipped.push(pendingDate.line);

  const points = [...byDate.entries()]
    .map(([date, netWorth]) => ({ date, netWorth }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // The page's totals and axis labels aren't rows anyone meant to import.
  return { points, skipped: isCreditKarma ? [] : skipped };
}

// ── JSON, as a site's own chart data comes back in the browser's Network tab ──

const VALUE_KEY = /net.?worth|value|amount|balance|total|y$/i;

// Seconds or milliseconds since 1970 between 1990 and 2100, or a date string.
const toIsoDate = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e11 ? value : value > 6e8 && value < 4.2e9 ? value * 1000 : NaN;
    if (!Number.isFinite(ms)) return null;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return value.slice(0, 10);
  if (/^\d{10,13}$/.test(value)) return toIsoDate(Number(value));
  return parseDateToIso(value) ?? findDate(value)?.iso ?? null;
};

const toAmount = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^[-−]?\$?[\d,]+(\.\d+)?$/.test(value.trim())) return moneyValue(value);
  return null;
};

// { date, netWorth: { amount: 1 } } → { date, 'netWorth.amount': 1 }
const flatten = (row, prefix = '', depth = 0, out = {}) => {
  for (const [key, value] of Object.entries(row)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && depth < 2) flatten(value, path, depth + 1, out);
    else out[path] = value;
  }
  return out;
};

const pointsFromArray = (array) => {
  // [[timestamp, value], ...]
  if (array.every((item) => Array.isArray(item) && item.length >= 2)) {
    const points = array.map(([d, v]) => ({ date: toIsoDate(d), netWorth: toAmount(v) }));
    return points.every((p) => p.date && p.netWorth !== null) ? points : [];
  }
  if (!array.every((item) => item && typeof item === 'object' && !Array.isArray(item))) return [];
  const rows = array.map((item) => flatten(item));
  const keys = Object.keys(rows[0]);
  const dateKey = keys.find((key) => rows.every((row) => toIsoDate(row[key])));
  if (!dateKey) return [];
  const numericKeys = keys.filter((key) => key !== dateKey && rows.every((row) => toAmount(row[key]) !== null));
  if (numericKeys.length === 0) return [];
  const valueKey = numericKeys.find((key) => /net.?worth/i.test(key))
    ?? numericKeys.find((key) => VALUE_KEY.test(key.split('.').pop()))
    ?? numericKeys[0];
  const points = rows.map((row) => ({ date: toIsoDate(row[dateKey]), netWorth: toAmount(row[valueKey]) }));
  points.isNetWorth = /net.?worth/i.test(valueKey);
  return points;
};

/**
 * Finds the longest series of dated figures anywhere in pasted JSON. Returns null when the
 * text isn't JSON or holds no such series.
 */
export function parseHistoryJson(text) {
  const trimmed = String(text || '').trim();
  if (!/^[[{]/.test(trimmed)) return null;
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }
  // A series named for net worth beats a longer one that isn't (such as transactions).
  let best = [];
  const beats = (points) => (Boolean(points.isNetWorth) !== Boolean(best.isNetWorth)
    ? Boolean(points.isNetWorth)
    : points.length > best.length);
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 12) return;
    if (Array.isArray(node)) {
      if (node.length > 0) {
        const points = pointsFromArray(node);
        if (points.length > 0 && beats(points)) best = points;
      }
      node.forEach((child) => visit(child, depth + 1));
    } else {
      Object.values(node).forEach((child) => visit(child, depth + 1));
    }
  };
  visit(data, 0);
  if (best.length === 0) return null;
  // One figure per day; the last one listed for a day wins.
  const byDate = new Map(best.map((p) => [p.date, round2(p.netWorth)]));
  const points = [...byDate.entries()]
    .map(([date, netWorth]) => ({ date, netWorth }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { points, skipped: [] };
}
