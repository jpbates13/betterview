// Shared axis helpers for the Net worth charts.

/** January 1st of each year the chart spans, so each year is labeled once. */
export const yearTicks = (rows: { time: number }[]) => {
  if (rows.length < 2) return undefined;
  const first = new Date(rows[0].time).getUTCFullYear() + 1;
  const last = new Date(rows[rows.length - 1].time).getUTCFullYear();
  const every = Math.max(1, Math.ceil((last - first + 1) / 8));
  const ticks: number[] = [];
  for (let y = first; y <= last; y += every) ticks.push(Date.UTC(y, 0, 1));
  return ticks;
};
