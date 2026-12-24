import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compact } from '@/lib/format.ts';
import { ChartTip, type Series } from './parts.tsx';
import { AXIS } from './theme.ts';

export interface LineRow {
  label: string;
  title: string;
  [key: string]: string | number | null;
}

/** A missing day is a gap in the line, not a zero. */
export default function Lines({ data, series, height = 230 }: { data: LineRow[]; series: Series[]; height?: number }) {
  return (
    <div className="px-2 pb-3" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, left: -10, bottom: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} interval="preserveStartEnd" minTickGap={28} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={48} tickFormatter={compact} />
          <Tooltip
            cursor={{ stroke: 'var(--line-strong)' }}
            isAnimationActive={false}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as LineRow | undefined;
              if (!active || !row) return null;
              return <ChartTip title={row.title} rows={series.map((s) => ({ label: s.label, value: row[s.key] === null ? 'Not available' : Number(row[s.key]).toLocaleString('en-IN'), color: s.color }))} />;
            }}
          />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={data.length < 3} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} type="linear" />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
