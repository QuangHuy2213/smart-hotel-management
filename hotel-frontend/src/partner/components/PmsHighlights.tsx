import type { ReactNode } from 'react';
export interface PmsMetric { label: string; value: ReactNode; detail?: string; tone?: 'teal' | 'blue' | 'amber' | 'red' }
export default function PmsHighlights({ items, label = 'Số liệu hiện có', busy = false }: {
  items: PmsMetric[]; label?: string; busy?: boolean;
}) {
  return <section className="pms-stats" aria-label={label}>{items.map(item =>
    <article className={`pms-stat pms-stat--${item.tone ?? 'teal'}`} key={item.label}>
      <small>{item.label}</small><strong>{busy ? '…' : item.value}</strong>
      {item.detail && <span>{item.detail}</span>}
    </article>
  )}</section>;
}