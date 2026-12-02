// Synthèse des tâches ouvertes (#29) : par module et au total, retards et échéances proches.
import type { Module, Task } from './db.js';

export const SOON_DAYS = 7;

/** Date locale AAAA-MM-JJ (fuseau du serveur : TZ), décalée de `offset` jours. */
export function localDay(offset = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface Counts {
  open: number;
  /** échéance dépassée */
  late: number;
  /** échéance aujourd'hui */
  due_today: number;
  /** échéance d'ici 7 jours, retards compris */
  due_soon: number;
}

export interface Stats {
  generated_at: string;
  today: string;
  totals: Counts & { modules: number; next_due: { id: number; title: string; module: string; due_date: string } | null };
  modules: (Counts & { id: number; name: string; icon: string })[];
}

function count(tasks: Task[], today: string, soon: string): Counts {
  return {
    open: tasks.length,
    late: tasks.filter((t) => t.due_date && t.due_date < today).length,
    due_today: tasks.filter((t) => t.due_date === today).length,
    due_soon: tasks.filter((t) => t.due_date && t.due_date <= soon).length,
  };
}

export function computeStats(modules: Module[], openTasks: Task[], now = new Date()): Stats {
  const today = localDay(0, now);
  const soon = localDay(SOON_DAYS, now);
  const visible = new Set(modules.map((m) => m.id));
  const tasks = openTasks.filter((t) => visible.has(t.module_id) && !t.done);
  const next = tasks
    .filter((t) => t.due_date)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!) || a.id - b.id)[0];
  return {
    generated_at: now.toISOString(),
    today,
    totals: {
      ...count(tasks, today, soon),
      modules: modules.length,
      next_due: next ? { id: next.id, title: next.title, module: next.module_name, due_date: next.due_date! } : null,
    },
    modules: modules.map((m) => ({
      id: m.id,
      name: m.name,
      icon: m.icon,
      ...count(
        tasks.filter((t) => t.module_id === m.id),
        today,
        soon,
      ),
    })),
  };
}
