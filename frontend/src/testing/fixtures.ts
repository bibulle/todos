// Outils partagés par les tests unitaires.
import type { Module, Task } from '../app/models';

/** jsdom n'implémente pas (entièrement) <dialog> : showModal/close minimaux. */
export function polyfillDialog(): void {
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & { __polyfilled?: boolean };
  if (proto.__polyfilled) return;
  proto.__polyfilled = true;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

export const mod = (over: Partial<Module> = {}): Module => ({
  id: 1,
  name: 'Électronique',
  description: '',
  icon: '🔌',
  color: '#0f766e',
  position: 1,
  archived: false,
  created_at: '2026-12-01T14:00:00+00:00',
  open_count: 1,
  done_count: 0,
  ...over,
});

export const task = (over: Partial<Task> = {}): Task => ({
  id: 7,
  module_id: 1,
  title: 'Mesurer les câbles',
  notes: '',
  due_date: null,
  done: false,
  done_at: null,
  pinned: false,
  checklist: [],
  position: 0,
  created_at: '2026-12-01T14:00:00+00:00',
  updated_at: '2026-12-01T14:00:00+00:00',
  module_name: 'Électronique',
  module_icon: '🔌',
  ...over,
});

/** Laisse passer les promesses et le rendu. */
export const tick = () => new Promise((r) => setTimeout(r));
