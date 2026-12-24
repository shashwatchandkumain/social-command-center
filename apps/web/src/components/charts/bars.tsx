import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartTip, type Series } from './parts.tsx';
import { AXIS } from './theme.ts';

interface Row {
  label: string;
  title: string;
  [key: string]: string | number;
}

/** Stacked columns. A gap in the surface colour separates segments, and only the top one is rounded. */
export default function Columns({ data, series, height = 190 }: { data: Row[]; series: Series[]; height?: number }) {
  return (
    <div className="px-2 pb-3" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} maxBarSize={22} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} interval="preserveStartEnd" minTickGap={14} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={44} />
          <Tooltip
            cursor={{ fill: 'var(--hover)' }}
            isAnimationActive={false}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as Row | undefined;
              if (!active || !row) return null;
              return <ChartTip title={row.title} rows={series.map((s) => ({ label: s.label, value: String(row[s.key]), color: s.color }))} />;
            }}
          />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="var(--surface)" strokeWidth={series.length > 1 ? 2 : 0} isAnimationActive={false} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
