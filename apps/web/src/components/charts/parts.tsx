import type { ReactNode } from 'react';
import { Table2, ChartColumn } from 'lucide-react';
import { useState } from 'react';
import { Card, CardHeader } from '../ui/misc.tsx';
import { Button } from '../ui/button.tsx';
import { Tip } from '../ui/overlays.tsx';

export interface Series {
  key: string;
  label: string;
  color: string;
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-1">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5 text-xs text-muted">
          <span className="size-2 rounded-[2px]" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartTip(props: { title: string; rows: Array<{ label: string; value: string; color?: string }> }) {
  return (
    <div className="rounded-md border border-line-strong bg-raised px-2.5 py-2 text-xs shadow-pop">
      <p className="mb-1 text-faint">{props.title}</p>
      {props.rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 leading-5">
          {r.color && <span className="h-0.5 w-3 rounded-full" style={{ background: r.color }} />}
          <span className="font-medium tnum">{r.value}</span>
          <span className="text-muted">{r.label}</span>
        </p>
      ))}
    </div>
  );
}

/** Every chart can be read as a table, for screen readers and for exact numbers. */
export function ChartCard(props: { title: string; hint?: string; series?: Series[]; table: { head: string[]; rows: ReactNode[][] }; children: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={props.className}>
      <CardHeader
        title={props.title}
        hint={props.hint}
        aside={
          <Tip label={asTable ? 'Show chart' : 'Show as table'}>
            <Button variant="ghost" size="iconSm" className="-mr-2" onClick={() => setAsTable(!asTable)} aria-label={asTable ? 'Show chart' : 'Show as table'}>
              {asTable ? <ChartColumn /> : <Table2 />}
            </Button>
          </Tip>
        }
      />
      {asTable ? (
        <div className="max-h-64 overflow-auto px-4 pb-4">
          <table className="w-full text-[13px] tnum">
            <thead>
              <tr className="text-left text-xs text-faint">
                {props.table.head.map((h, i) => (
                  <th key={h} className={`sticky top-0 border-b bg-surface py-1.5 font-normal ${i ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.table.rows.map((r, i) => (
                <tr key={i} className="border-b last:border-0">
                  {r.map((c, j) => (
                    <td key={j} className={`py-1.5 ${j ? 'text-right' : ''}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {props.series && props.series.length > 1 && <Legend series={props.series} />}
          {props.children}
        </>
      )}
    </Card>
  );
}
