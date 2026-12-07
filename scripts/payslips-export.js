// Downloads every payslip on an Oracle Fusion "Payslips" page as one payslips.txt that
// betterview's Payroll saving section can import.
//
// Use: open the Payslips page, press F12 (or Cmd+Option+J), open the Console tab,
// paste this whole file and press Enter. It reads your payslips from the same Oracle
// REST API the page itself uses (signed in as you), writes each one out as payslip
// text, and downloads payslips.txt. Runs only in your browser; nothing is sent anywhere
// else.
(async () => {
  const API = '/hcmRestApi/resources/11.13.18.05/payslips';
  const personId = new URLSearchParams(location.search).get('pPersonId');
  const get = async (url) => {
    const response = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Oracle answered ${response.status} for ${url}`);
    return response.json();
  };

  // The list: pay date, period and the id each payslip's figures hang off.
  const slips = [];
  const filter = personId ? `&q=PersonId=${personId}` : '';
  for (let offset = 0; ; offset += 100) {
    const page = await get(`${API}?onlyData=true&limit=100&offset=${offset}${filter}`);
    slips.push(...page.items);
    if (!page.hasMore) break;
  }
  if (!slips.length) {
    console.error('Found no payslips. Open the Payslips page, then run this again.');
    return;
  }
  slips.sort((a, b) => (a.PaymentDate + a.RelActionId).localeCompare(b.PaymentDate + b.RelActionId));
  console.log(`Reading ${slips.length} payslips...`);

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = (iso) => `${iso.slice(8, 10)}-${MONTHS[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
  const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const frequency = (slip) => {
    const days = (Date.parse(slip.PeriodEndDate) - Date.parse(slip.PeriodStartDate)) / 86_400_000 + 1;
    return days <= 8 ? 'Weekly' : days <= 15 ? 'Biweekly' : days <= 17 ? 'Semimonthly' : 'Monthly';
  };
  // Oracle's summary names, as the importer reads them.
  const SUMMARY = ['Gross Earnings', 'Imputed Earnings', 'Pretax Deductions', 'Employee Tax Deductions', 'Voluntary Deductions', 'Nonpayroll Payment', 'Net Payment'];
  const SECTION = {
    'Pretax Deductions': 'Pretax Deductions',
    'Employee Tax Deductions': 'Employee Tax Deductions',
    'Voluntary Deductions': 'After Tax Deductions',
  };

  const ytd = new Map(); // `${year}|${line}` → running total
  const addYtd = (year, key, amount) => {
    const total = Math.round(((ytd.get(`${year}|${key}`) ?? 0) + amount) * 100) / 100;
    ytd.set(`${year}|${key}`, total);
    return total;
  };
  // Each payslip's figures, four requests at a time.
  const figures = new Array(slips.length);
  let next = 0;
  let fetched = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (next < slips.length) {
      const i = next;
      next += 1;
      figures[i] = (await get(`${API}/${slips[i].DocumentsOfRecordId}/child/PayslipSummary?onlyData=true&limit=500`)).items;
      fetched += 1;
      if (fetched % 10 === 0) console.log(`${fetched} of ${slips.length}`);
    }
  }));

  const nameOf = (item) => String(item.ReportingName ?? item.BaseBalanceName ?? '').trim();
  const texts = [];
  for (const [n, slip] of slips.entries()) {
    const balances = figures[n];
    const year = slip.PaymentDate.slice(0, 4);
    const amount = (item) => Number(item.Amount) || 0;
    const totals = Object.fromEntries(balances.filter((b) => b.Context === 'ORA_PAYSLIP_TOTAL_BAL_CAT').map((b) => [nameOf(b), amount(b)]));
    const lines = [
      'Payslip Page: 1 of 1',
      'Period Type Period Start Date Period End Date Payment Date',
      `${frequency(slip)} ${day(slip.PeriodStartDate)} ${day(slip.PeriodEndDate)} ${day(slip.PaymentDate)}`,
      'Summary',
      'Description Current Year to Date',
    ];
    for (const name of SUMMARY) {
      if (name === 'Nonpayroll Payment' && !(name in totals)) continue;
      const current = totals[name] ?? 0;
      const label = name === 'Voluntary Deductions' ? 'After Tax Deductions (Voluntary Deductions)' : name;
      lines.push(`${label} ${money(current)} ${money(addYtd(year, `total|${name}`, current))}`);
    }
    const lineItems = balances.filter((b) => b.Context !== 'ORA_PAYSLIP_TOTAL_BAL_CAT');
    for (const [className, heading] of Object.entries(SECTION)) {
      lines.push(heading);
      const shown = new Map();
      for (const item of lineItems.filter((b) => b.Context === 'ORA_PAYSLIP_DEDN_BAL_CAT' && b.PrimaryClassName === className)) {
        const name = nameOf(item);
        if (name) shown.set(name, (shown.get(name) ?? 0) + amount(item));
      }
      for (const [name, current] of shown) {
        lines.push(`${name} ${money(current)} ${money(addYtd(year, `${className}|${name}`, current))}`);
      }
      // Oracle leaves out a deduction with nothing this time; keep its year to date
      // so the totals still follow from one payslip to the next.
      for (const [key, total] of ytd) {
        const [y, cls, name] = key.split('|');
        if (y === year && cls === className && !shown.has(name)) lines.push(`${name} 0.00 ${money(total)}`);
      }
    }
    lines.push('Earnings');
    for (const item of lineItems.filter((b) => b.Context === 'ORA_PAYSLIP_EARN_BAL_CAT')) {
      const name = nameOf(item);
      if (name) lines.push(`${name} ${money(amount(item))} ${money(addYtd(year, `earn|${name}`, amount(item)))}`);
    }
    texts.push(lines.join('\n'));
  }

  const blob = new Blob([texts.join('\n\n')], { type: 'text/plain' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'payslips.txt' });
  document.body.append(link);
  link.click();
  link.remove();
  console.log(`Downloaded payslips.txt with ${texts.length} payslips, ${slips[0].PaymentDate} to ${slips[slips.length - 1].PaymentDate}.`);
})();
