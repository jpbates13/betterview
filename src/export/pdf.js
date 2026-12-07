// The report (see db/report.js) as a few pages of PDF: headline figures and charts first,
// then where the money went, month by month, net worth, payroll and the loan.
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';

const INK = [17, 24, 39];
const MUTED = [107, 114, 128];
const LINE = [229, 231, 235];
const BLUE = [37, 125, 224];
const GREEN = [16, 185, 129];
const SLATE = [100, 116, 139];
const VIOLET = [139, 92, 246];
const RED = [220, 38, 38];

// The built-in fonts only know Windows-1252, so no Unicode minus sign.
export const pdfMoney = (value, cents = false) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  const abs = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return `${value < 0 ? '-' : ''}$${abs}`;
};
const pct = (value) => (value === null || value === undefined || !Number.isFinite(value) ? '-' : `${(value * 100).toFixed(1)}%`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const shortMonth = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]}${key.slice(5, 7) === '01' ? ` '${key.slice(2, 4)}` : ''}`;
const dateLabel = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}` : '-');
const compact = (value) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return abs >= 1e3 ? `${sign}$${Math.round(abs / 1e3)}K` : `${sign}$${Math.round(abs)}`;
};

const PAGE = { width: 612, height: 792, margin: 44 };
const CONTENT = PAGE.width - PAGE.margin * 2;

/** Nice round steps for an axis from `min` to `max`. */
const axis = (min, max, count = 4) => {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo, hi, ticks };
};

class Report {
  constructor(report) {
    this.r = report;
    this.doc = new jsPDF({ unit: 'pt', format: 'letter' });
    this.y = PAGE.margin;
  }

  text(value, x, y, { size = 10, color = INK, bold = false, align = 'left' } = {}) {
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
    this.doc.setTextColor(...color);
    this.doc.text(String(value), x, y, { align });
  }

  ensure(height) {
    if (this.y + height > PAGE.height - PAGE.margin) this.newPage();
  }

  newPage() {
    this.doc.addPage();
    this.y = PAGE.margin;
  }

  heading(title, note = null) {
    this.ensure(note ? 60 : 44);
    this.y += 8;
    this.text(title, PAGE.margin, this.y + 12, { size: 13, bold: true });
    this.y += 20;
    if (note) {
      const lines = this.doc.setFontSize(8.5).splitTextToSize(note, CONTENT);
      this.text(lines.join('\n'), PAGE.margin, this.y + 8, { size: 8.5, color: MUTED });
      this.y += lines.length * 10 + 4;
    }
    this.y += 4;
  }

  table(head, body, { align = [], widths = [], foot = null } = {}) {
    if (!body.length) return;
    autoTable(this.doc, {
      startY: this.y,
      head: head.some(Boolean) ? [head] : undefined,
      body,
      foot: foot ? [foot] : undefined,
      theme: 'plain',
      margin: { left: PAGE.margin, right: PAGE.margin },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: { top: 3, bottom: 3, left: 4, right: 4 }, textColor: INK, overflow: 'ellipsize' },
      headStyles: { fontStyle: 'bold', textColor: MUTED, fillColor: [243, 244, 246] },
      footStyles: { fontStyle: 'bold', fillColor: [243, 244, 246] },
      alternateRowStyles: { fillColor: [250, 250, 251] },
      columnStyles: Object.fromEntries(head.map((_, i) => [i, {
        halign: align[i] ?? (i === 0 ? 'left' : 'right'),
        ...(widths[i] ? { cellWidth: widths[i] } : {}),
      }])),
      didParseCell: (data) => { data.cell.styles.halign = align[data.column.index] ?? (data.column.index === 0 ? 'left' : 'right'); },
    });
    this.y = this.doc.lastAutoTable.finalY + 10;
  }

  tiles(items) {
    const columns = 3;
    const gap = 10;
    const width = (CONTENT - gap * (columns - 1)) / columns;
    const height = 56;
    items.forEach((item, i) => {
      const x = PAGE.margin + (i % columns) * (width + gap);
      const top = this.y + Math.floor(i / columns) * (height + gap);
      this.doc.setDrawColor(...LINE);
      this.doc.setFillColor(249, 250, 251);
      this.doc.roundedRect(x, top, width, height, 6, 6, 'FD');
      this.text(item.label, x + 10, top + 16, { size: 8.5, color: MUTED });
      this.text(item.value, x + 10, top + 36, { size: 16, bold: true, color: item.color ?? INK });
      if (item.hint) this.text(item.hint, x + 10, top + 49, { size: 7.5, color: MUTED });
    });
    this.y += Math.ceil(items.length / columns) * (height + gap) + 4;
  }

  legend(items, x, y) {
    let at = x;
    for (const { label, color } of items) {
      this.doc.setFillColor(...color);
      this.doc.rect(at, y - 6, 8, 8, 'F');
      this.text(label, at + 11, y + 1, { size: 8, color: MUTED });
      at += 18 + this.doc.getTextWidth(label);
    }
  }

  /** Grouped bars per month: one bar per series. */
  barChart(rows, series, height = 170) {
    if (!rows.length) return;
    this.ensure(height + 30);
    const top = this.y + 14;
    const left = PAGE.margin + 44;
    const width = CONTENT - 44;
    const values = rows.flatMap((r) => series.map((s) => r[s.key] ?? 0));
    const { lo, hi, ticks } = axis(Math.min(0, ...values), Math.max(0, ...values));
    const yOf = (v) => top + height - ((v - lo) / (hi - lo || 1)) * height;
    this.legend(series, PAGE.margin, this.y + 4);
    for (const t of ticks) {
      this.doc.setDrawColor(...LINE);
      this.doc.setLineWidth(t === 0 ? 0.8 : 0.4);
      this.doc.line(left, yOf(t), left + width, yOf(t));
      this.text(compact(t), left - 6, yOf(t) + 3, { size: 7, color: MUTED, align: 'right' });
    }
    const slot = width / rows.length;
    const bar = Math.min(14, (slot * 0.8) / series.length);
    const every = Math.ceil(rows.length / 14);
    rows.forEach((row, i) => {
      const start = left + i * slot + (slot - bar * series.length) / 2;
      series.forEach((s, j) => {
        const v = row[s.key] ?? 0;
        this.doc.setFillColor(...s.color);
        const y0 = yOf(Math.max(0, v));
        this.doc.rect(start + j * bar, y0, bar - 1, Math.max(0.5, Math.abs(yOf(v) - yOf(0))), 'F');
      });
      if (i % every === 0) this.text(shortMonth(row.month), left + i * slot + slot / 2, top + height + 11, { size: 7, color: MUTED, align: 'center' });
    });
    this.y = top + height + 22;
  }

  /** A line of dated values. */
  lineChart(points, color = BLUE, height = 150) {
    if (points.length < 2) return;
    this.ensure(height + 26);
    const top = this.y + 6;
    const left = PAGE.margin + 44;
    const width = CONTENT - 44;
    const values = points.map((p) => p.value);
    const { lo, hi, ticks } = axis(Math.min(...values), Math.max(...values));
    const t0 = Date.parse(points[0].date);
    const t1 = Date.parse(points[points.length - 1].date);
    const xOf = (iso) => left + ((Date.parse(iso) - t0) / (t1 - t0 || 1)) * width;
    const yOf = (v) => top + height - ((v - lo) / (hi - lo || 1)) * height;
    for (const t of ticks) {
      this.doc.setDrawColor(...LINE);
      this.doc.setLineWidth(0.4);
      this.doc.line(left, yOf(t), left + width, yOf(t));
      this.text(compact(t), left - 6, yOf(t) + 3, { size: 7, color: MUTED, align: 'right' });
    }
    this.doc.setDrawColor(...color);
    this.doc.setLineWidth(1.4);
    for (let i = 1; i < points.length; i += 1) {
      this.doc.line(xOf(points[i - 1].date), yOf(points[i - 1].value), xOf(points[i].date), yOf(points[i].value));
    }
    this.text(dateLabel(points[0].date), left, top + height + 11, { size: 7, color: MUTED });
    this.text(dateLabel(points[points.length - 1].date), left + width, top + height + 11, { size: 7, color: MUTED, align: 'right' });
    this.y = top + height + 20;
  }

  /** Horizontal bars, largest first. */
  barList(rows, color = BLUE) {
    const max = Math.max(...rows.map((r) => r.value), 1);
    const labelWidth = 150;
    const valueWidth = 70;
    const barWidth = CONTENT - labelWidth - valueWidth;
    for (const row of rows) {
      this.ensure(16);
      const label = this.doc.setFontSize(8.5).splitTextToSize(row.label, labelWidth - 8)[0];
      this.text(label, PAGE.margin, this.y + 9, { size: 8.5 });
      this.doc.setFillColor(...color);
      this.doc.rect(PAGE.margin + labelWidth, this.y + 2, Math.max(1, (Math.max(0, row.value) / max) * barWidth), 9, 'F');
      this.text(row.text, PAGE.margin + CONTENT, this.y + 9, { size: 8.5, align: 'right' });
      this.y += 15;
    }
    this.y += 6;
  }

  footers() {
    const pages = this.doc.getNumberOfPages();
    for (let i = 1; i <= pages; i += 1) {
      this.doc.setPage(i);
      this.text(`betterview · ${dateLabel(this.r.start)} to ${dateLabel(this.r.end)}`, PAGE.margin, PAGE.height - 22, { size: 7.5, color: MUTED });
      this.text(`Page ${i} of ${pages}`, PAGE.width - PAGE.margin, PAGE.height - 22, { size: 7.5, color: MUTED, align: 'right' });
    }
  }

  build() {
    const { r } = this;
    const s = r.summary;

    // ── Page 1: the headline ──
    this.text('Financial summary', PAGE.margin, this.y + 18, { size: 22, bold: true });
    this.text(`${dateLabel(r.start)} to ${dateLabel(r.end)} · ${r.months.length} month${r.months.length === 1 ? '' : 's'} · made ${dateLabel(r.generated)}`, PAGE.margin, this.y + 36, { size: 9.5, color: MUTED });
    this.y += 52;
    const hasPayroll = Boolean(r.payroll.totals) || s.payroll > 0;
    this.tiles([
      { label: 'Income (take-home)', value: pdfMoney(s.income), hint: `${pdfMoney(s.income / r.months.length)} a month` },
      { label: 'Spending', value: pdfMoney(s.spent), hint: `${pdfMoney(s.spent / r.months.length)} a month, after reimbursements` },
      { label: 'Saved from take-home', value: pdfMoney(s.saved), hint: `Savings rate ${pct(s.savingsRate)}`, color: s.saved < 0 ? RED : INK },
      ...(hasPayroll ? [{ label: 'Payroll saving', value: pdfMoney(s.payroll), hint: `Rate with it ${pct(s.savingsRateWithPayroll)}` }] : []),
      ...(s.netWorthEnd !== null ? [
        { label: 'Net worth', value: pdfMoney(s.netWorthEnd), hint: `at ${dateLabel(r.netWorth.points.at(-1)?.date ?? r.end)}` },
        { label: 'Net worth change', value: pdfMoney(s.netWorthChange), hint: s.netWorthStart ? `${pct(s.netWorthChange / Math.abs(s.netWorthStart))} from ${pdfMoney(s.netWorthStart)}` : undefined, color: s.netWorthChange < 0 ? RED : INK },
      ] : []),
    ]);

    this.heading('Income and spending by month');
    if (!r.monthly.some((m) => m.income || m.spent || m.payroll)) {
      this.text('No transactions in this period.', PAGE.margin, this.y + 8, { size: 9.5, color: MUTED });
      this.y += 20;
    } else this.barChart(r.monthly, [
      { key: 'income', label: 'Income', color: GREEN },
      { key: 'spent', label: 'Spending', color: SLATE },
      ...(hasPayroll ? [{ key: 'payroll', label: 'Payroll saving', color: VIOLET }] : []),
    ]);

    const line = [...(r.netWorth.start ? [r.netWorth.start] : []), ...r.netWorth.points.filter((p) => p.date !== r.netWorth.start?.date)];
    if (line.length > 1) {
      this.heading('Net worth');
      this.lineChart(line.map((p) => ({ date: p.date, value: p.netWorth })));
    }

    // ── Where the money went ──
    this.newPage();
    const top = r.categories.filter((c) => c.net > 0).slice(0, 15);
    if (top.length) {
      this.heading('Where the money went', 'Spending by category after reimbursements, with each category\'s share of the total.');
      this.barList(top.map((c) => ({ label: c.category, value: c.net, text: `${pdfMoney(c.net)}  ${pct(c.share)}` })), BLUE);
    }
    if (r.merchants.length) {
      this.heading('Top merchants');
      this.table(['Merchant', 'Purchases', 'Spent'], r.merchants.slice(0, 12).map((m) => [m.merchant, m.count, pdfMoney(m.spent)]), { widths: [CONTENT - 150] });
    }
    const recurring = r.recurring.filter((x) => !x.stopped).slice(0, 10);
    if (recurring.length) {
      this.heading('Recurring charges', 'Charges that repeat on a steady schedule and are still going.');
      this.table(['Merchant', 'Cadence', 'Typical', 'Per year'], recurring.map((x) => [x.merchant, x.cadence, pdfMoney(x.typicalAmount, true), pdfMoney(x.yearlyCost)]), { align: ['left', 'left'] });
    }

    // ── Month by month ──
    this.heading('Month by month', hasPayroll ? 'Payroll saving (retirement, HSA and match) never reaches the bank, so the last column counts it as both income and saving.' : null);
    this.table(
      ['Month', 'Income', 'Spending', 'Saved', 'Rate', ...(hasPayroll ? ['Payroll', 'Rate with payroll'] : [])],
      r.monthly.map((m) => [monthLabel(m.month), pdfMoney(m.income), pdfMoney(m.spent), pdfMoney(m.saved), pct(m.savingsRate), ...(hasPayroll ? [pdfMoney(m.payroll), pct(m.savingsRateWithPayroll)] : [])]),
      { foot: ['Total', pdfMoney(s.income), pdfMoney(s.spent), pdfMoney(s.saved), pct(s.savingsRate), ...(hasPayroll ? [pdfMoney(s.payroll), pct(s.savingsRateWithPayroll)] : [])] },
    );

    // ── Net worth ──
    const nw = r.netWorth;
    if (nw.changes.length) {
      this.heading('What moved net worth', 'Growth is the change less what you saved and payroll saving: markets, home value and debt principal.');
      const total = (key) => nw.changes.reduce((sum, m) => sum + (m[key] ?? 0), 0);
      this.table(
        ['Month', 'Net worth', 'Change', 'Saved', 'Payroll', 'Growth'],
        nw.changes.map((m) => [monthLabel(m.month), pdfMoney(m.end), pdfMoney(m.change), pdfMoney(m.saved), pdfMoney(m.payroll), pdfMoney(m.growth)]),
        { foot: ['Total', '', pdfMoney(total('change')), pdfMoney(total('saved')), pdfMoney(total('payroll')), pdfMoney(total('growth'))] },
      );
    }
    if (nw.snapshot) {
      this.heading(`Balances on ${dateLabel(nw.snapshot.date)}`);
      const bands = Object.entries(nw.snapshot.bands).filter(([, v]) => Math.abs(v) >= 0.5);
      this.table(['Category', 'Total'], [
        ...bands.map(([name, value]) => [name, pdfMoney(value)]),
        ['Liquid (no retirement or home)', pdfMoney(nw.snapshot.views.liquid)],
        ['Home equity', pdfMoney(nw.snapshot.views.equity)],
      ], { foot: ['Net worth', pdfMoney(nw.snapshot.netWorth)] });
      this.table(['Account', 'Category', 'Balance'], nw.snapshot.accounts.filter((a) => Math.abs(a.balance) >= 0.5).map((a) => [a.name, a.category, pdfMoney(a.balance)]), { align: ['left', 'left'] });
    }

    // ── Payroll ──
    const pay = r.payroll;
    if (pay.totals) {
      const t = pay.totals;
      this.heading('Paychecks', `${t.paychecks} paycheck${t.paychecks === 1 ? '' : 's'} in this period.`);
      this.table(['', 'Amount', 'Share of gross'], [
        ['Gross pay', pdfMoney(t.gross), ''],
        ['Taxes', pdfMoney(t.taxes), pct(t.gross ? t.taxes / t.gross : null)],
        ['Retirement', pdfMoney(t.retirement), pct(t.gross ? t.retirement / t.gross : null)],
        ['HSA', pdfMoney(t.hsa), pct(t.gross ? t.hsa / t.gross : null)],
        ['Take-home', pdfMoney(t.net), pct(t.gross ? t.net / t.gross : null)],
        ['Employer match (on top)', pdfMoney(t.match), pct(t.gross ? t.match / t.gross : null)],
      ]);
    }

    // ── Loan and goal ──
    if (r.loan || r.goal) {
      this.heading('Loan and goal');
      const rows = [];
      if (r.loan) {
        rows.push(['Loan balance', `${pdfMoney(r.loan.balance)} on ${dateLabel(r.loan.asOf)}`]);
        if (r.loan.rate !== null) rows.push(['Interest rate', `${r.loan.rate}%`]);
        if (r.loan.ahead !== null) rows.push(['Ahead of schedule', `${pdfMoney(r.loan.ahead)} (${r.loan.monthsAhead} months)`]);
        if (r.loan.payoffDate) rows.push(['Scheduled payoff', dateLabel(r.loan.payoffDate)]);
      }
      if (r.goal) {
        rows.push([`Goal${r.goal.label ? `: ${r.goal.label}` : ''}`, pdfMoney(r.goal.amount)]);
        if (r.goal.progress !== null) rows.push(['Progress', pct(r.goal.progress)]);
      }
      this.table(['', ''], rows, { align: ['left', 'right'] });
    }

    this.footers();
    return new Uint8Array(this.doc.output('arraybuffer'));
  }
}

/** The report as PDF bytes. */
export const reportPdf = (report) => new Report(report).build();
