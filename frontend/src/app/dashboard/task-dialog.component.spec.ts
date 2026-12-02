// Fenêtre d'édition d'une tâche (#22).
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { mod, polyfillDialog, task, tick } from '../../testing/fixtures';
import type { Task, TaskPatch } from '../models';
import { StoreService } from '../store.service';
import { TaskDialogComponent } from './task-dialog.component';

function setup(t: Task) {
  polyfillDialog();
  const store = {
    saveTask: vi.fn(async (_id: number, _p: TaskPatch) => true),
    setDone: vi.fn(async () => undefined),
    deleteTask: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({ imports: [TaskDialogComponent], providers: [{ provide: StoreService, useValue: store }] });
  const fixture = TestBed.createComponent(TaskDialogComponent);
  fixture.componentRef.setInput('task', t);
  fixture.componentRef.setInput('modules', [mod(), mod({ id: 2, name: 'Bricolage' })]);
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const type = (input: HTMLInputElement | HTMLTextAreaElement, v: string) => {
    input.value = v;
    input.dispatchEvent(new Event('input'));
  };
  const click = (label: string) => {
    const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
    if (!b) throw new Error(`bouton « ${label} » introuvable`);
    b.click();
  };
  return { fixture, store, closed, el, q, type, click };
}

describe('TaskDialogComponent', () => {
  it('ouvre la fenêtre et préremplit les champs', async () => {
    const { fixture, q } = setup(task({ due_date: '2026-12-24', module_id: 2 }));
    await fixture.whenStable();
    expect(q<HTMLDialogElement>('dialog').hasAttribute('open')).toBe(true);
    expect(q<HTMLInputElement>('input[name=title]').value).toBe('Mesurer les câbles');
    expect(q<HTMLInputElement>('input[name=due]').value).toBe('2026-12-24');
    expect(q('.mod-id').textContent).toContain('TÂCHE #7');
  });

  it('enregistre les modifications (titre nettoyé, échéance vidée, étapes, épingle) puis se ferme', async () => {
    const { fixture, store, closed, q, type, click } = setup(task({ due_date: '2026-12-24' }));
    await fixture.whenStable();
    type(q('input[name=title]'), '  Tirer les câbles  ');
    type(q('input[name=due]'), '');
    type(q('textarea[name=notes]'), '**gaine** ICTA');
    q<HTMLInputElement>('input[name=pinned]').click();
    const step = q<HTMLInputElement>('input[placeholder="Ajouter une étape…"]');
    type(step, 'Couper le courant');
    step.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    type(step, '   ');
    click('+'); // texte vide : ignoré
    await fixture.whenStable();
    click('Enregistrer');
    await tick();
    expect(store.saveTask).toHaveBeenCalledWith(7, {
      title: 'Tirer les câbles',
      notes: '**gaine** ICTA',
      due_date: null,
      module_id: 1,
      checklist: [{ text: 'Couper le courant', done: false }],
      pinned: true,
    });
    expect(closed).toHaveBeenCalled();
  });

  it('reste ouverte si l’enregistrement échoue', async () => {
    const { fixture, store, closed, q, click } = setup(task());
    store.saveTask.mockResolvedValueOnce(false);
    await fixture.whenStable();
    click('Enregistrer');
    await tick();
    expect(closed).not.toHaveBeenCalled();
    expect(q<HTMLDialogElement>('dialog').hasAttribute('open')).toBe(true);
  });

  it('retire une étape et montre l’avancement', async () => {
    const t = task({ checklist: [{ text: 'a', done: true }, { text: 'b', done: false }] });
    const { fixture, store, el, q, click } = setup(t);
    await fixture.whenStable();
    expect(q('legend').textContent).toContain('1/2');
    (el.querySelector('button[aria-label="Retirer l’étape a"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    click('Enregistrer');
    await tick();
    expect(store.saveTask.mock.calls[0][1].checklist).toEqual([{ text: 'b', done: false }]);
    expect(t.checklist).toHaveLength(2); // la tâche d'origine n'est pas modifiée
  });

  it('termine ou rouvre la tâche', async () => {
    const { fixture, store, click } = setup(task({ done: true, done_at: '2026-12-02T10:00:00+00:00' }));
    await fixture.whenStable();
    click('Rouvrir');
    await tick();
    expect(store.setDone).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), false);
  });

  it('demande confirmation avant de supprimer', async () => {
    const { fixture, store, closed, click } = setup(task());
    await fixture.whenStable();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    click('Supprimer');
    await tick();
    expect(store.deleteTask).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(true);
    click('Supprimer');
    await tick();
    expect(store.deleteTask).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(closed).toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('se ferme sur la croix ou un clic sur le fond', async () => {
    const { fixture, closed, q } = setup(task());
    await fixture.whenStable();
    q<HTMLDialogElement>('dialog').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
