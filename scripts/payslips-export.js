// Copies the text of every payslip on an Oracle Fusion "Payslips" page into one file
// that betterview's Payroll saving section can import.
//
// Use: open the Payslips page, press F12 (or Cmd+Option+J), open the Console tab,
// paste this whole file and press Enter. It clicks each payslip in the list, waits
// for it to show, copies its text and, at the end, downloads payslips.txt. Leave the
// tab in front while it runs (about a second per payslip). Runs only in your browser;
// nothing is sent anywhere.
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DATE = /\b(\d{2}-[A-Z][a-z]{2}-\d{4})\b/;

  // Every same-origin document on the page: the page itself and any frames in it.
  const documents = () => {
    const found = [document];
    for (let i = 0; i < found.length; i += 1) {
      for (const frame of found[i].querySelectorAll('iframe, frame')) {
        try {
          if (frame.contentDocument) found.push(frame.contentDocument);
        } catch { /* another site's frame */ }
      }
    }
    return found;
  };

  // The open payslip's text: the smallest block holding both its pay figures and the date.
  const payslipText = (date) => {
    let best = null;
    for (const doc of documents()) {
      const candidates = [doc.body, ...doc.querySelectorAll('div, section, article, main, oj-c-drawer-popup, [role="dialog"], [role="main"]')];
      for (const el of candidates) {
        const text = el?.innerText ?? '';
        if (!/Pretax Deductions/i.test(text) || !/Gross Earnings/i.test(text) || !text.includes(date)) continue;
        if (/Net Pay USD[\s\S]*Net Pay USD/.test(text)) continue; // still includes the list
        if (!best || text.length < best.length) best = text;
      }
    }
    return best;
  };

  // List entries: "Friday, 27-Nov-2026 / Net Pay USD 3,259.40".
  const entries = () => [...document.querySelectorAll('li, [role="option"], [role="row"], [role="listitem"]')]
    .filter((el) => /Net Pay\s+USD/i.test(el.innerText) && DATE.test(el.innerText) && el.innerText.length < 200);

  const results = [];
  const done = new Set();
  let stale = 0;
  while (stale < 3) {
    const list = entries();
    let progressed = false;
    for (let i = 0; i < list.length; i += 1) {
      const el = list[i];
      const label = el.innerText.replace(/\s+/g, ' ').trim();
      const key = `${label}#${list.slice(0, i).filter((o) => o.innerText.replace(/\s+/g, ' ').trim() === label).length}`;
      if (done.has(key)) continue;
      done.add(key);
      progressed = true;
      const date = label.match(DATE)[1];
      el.scrollIntoView({ block: 'center' });
      const before = payslipText(date);
      (el.querySelector('a, button, [tabindex]') ?? el).click();
      let text = null;
      for (let t = 0; t < 60 && !text; t += 1) {
        await sleep(250);
        const now = payslipText(date);
        // For two payslips on one date, wait for the text to change.
        if (now && now !== before) text = now;
        else if (now && t > 8) text = now;
      }
      if (!text) {
        console.warn(`No payslip text showed for ${label}; skipped.`);
        continue;
      }
      const body = /^\s*(Payslip\s*)?Page:?\s*1\s+of/i.test(text) ? text : `Payslip Page: 1 of 1\n${text}`;
      results.push(body.trim());
      console.log(`${results.length}: ${label}`);
    }
    // Long lists only draw what's on screen: scroll to the end for more.
    if (list.length) list[list.length - 1].scrollIntoView({ block: 'end' });
    await sleep(800);
    stale = progressed ? 0 : stale + 1;
  }

  if (!results.length) {
    console.error('Found no payslips. Open the Payslips page with its list on the left, then run this again.');
    return;
  }
  const blob = new Blob([results.join('\n\n')], { type: 'text/plain' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'payslips.txt' });
  document.body.append(link);
  link.click();
  link.remove();
  console.log(`Downloaded payslips.txt with ${results.length} payslips.`);
})();
