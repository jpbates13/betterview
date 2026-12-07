import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { accountSeries } from '../../db/netWorthSeries.js';
import { money } from '../planning/shared';
import type { NetWorthWithOutside } from '../../types';

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** One account's balance across every snapshot that lists it. */
export default function AccountHistory({ history, accountKey }: { history: NetWorthWithOutside[]; accountKey: string }) {
  const points = useMemo(
    () => accountSeries(history, accountKey).map((p) => ({ ...p, time: toTime(p.date) })),
    [history, accountKey],
  );
  if (points.length < 2) {
    return <p className="text-xs text-gray-500 py-2">Only one snapshot has this account so far.</p>;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const change = last.balance - first.balance;
  return (
    <div className="py-2">
      <p className="text-xs text-gray-600 mb-1 tabular-nums">
        {change >= 0 ? '+' : '−'}{money(Math.abs(change))} since {dateLabel(first.date)} · {points.length} snapshots
      </p>
      <div className="h-32 -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={(t) => new Date(Number(t)).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })}
              tick={{ fontSize: 10, fill: '#6B7280' }}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
            />
            <YAxis
              tickFormatter={(v) => money(Number(v)).replace(/\.\d\d$/, '')}
              tick={{ fontSize: 10, fill: '#6B7280' }}
              tickLine={false}
              axisLine={false}
              width={72}
              domain={['auto', 'auto']}
            />
            <Tooltip
              formatter={(value) => [money(Number(value)), 'Balance']}
              labelFormatter={(_label, payload) => dateLabel(String(payload?.[0]?.payload?.date ?? ''))}
            />
            <Line type="monotone" dataKey="balance" stroke="#257de0" strokeWidth={2} dot={points.length <= 40 ? { r: 2.5 } : false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
