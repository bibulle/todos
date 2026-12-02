import { Pipe, type PipeTransform } from '@angular/core';

export interface DueInfo {
  label: string;
  late: boolean;
}

/** Date locale AAAA-MM-JJ, décalée de `offsetDays` jours. */
export function localDay(offsetDays = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function today(): string {
  return localDay();
}

/** « 2026-12-24 » → « 24/12 », avec un drapeau « en retard ». */
export function dueInfo(iso: string, ref = today()): DueInfo {
  const [y, m, d] = iso.split('-');
  const label = y === ref.slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${y.slice(2)}`;
  return { label: iso === ref ? "aujourd'hui" : label, late: iso < ref };
}

@Pipe({ name: 'dueDate' })
export class DueDatePipe implements PipeTransform {
  transform(iso: string): DueInfo {
    return dueInfo(iso);
  }
}
