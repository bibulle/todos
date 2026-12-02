// Fenêtre de création / modification d'un module (#22).
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { mod, polyfillDialog, tick } from '../../testing/fixtures';
import type { Module, ModulePatch } from '../models';
import { StoreService } from '../store.service';
import { ModuleDialogComponent } from './module-dialog.component';

function setup(m: Module | null) {
  polyfillDialog();
  const store = {
    saveModule: vi.fn(async (_id: number | null, _p: ModulePatch) => true),
    deleteModule: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({ imports: [ModuleDialogComponent], providers: [{ provide: StoreService, useValue: store }] });
  const fixture = TestBed.createComponent(ModuleDialogComponent);
  fixture.componentRef.setInput('module', m);
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const type = (input: HTMLInputElement, v: string) => {
    input.value = v;
    input.dispatchEvent(new Event('input'));
  };
  const button = (label: string) => [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
  return { fixture, store, closed, el, q, type, button };
}

describe('ModuleDialogComponent', () => {
  it('crée un module (nom nettoyé, icône par défaut)', async () => {
    const { fixture, store, closed, q, type, button } = setup(null);
    await fixture.whenStable();
    expect(q('.mod-id').textContent).toContain('NOUVEAU MODULE');
    expect(button('Supprimer')).toBeUndefined();
    type(q('input[name=name]'), '  Piscine ');
    type(q('input[name=icon]'), '');
    await fixture.whenStable();
    button('Enregistrer')!.click();
    await tick();
    expect(store.saveModule).toHaveBeenCalledWith(null, { name: 'Piscine', description: '', icon: '📁' });
    expect(closed).toHaveBeenCalled();
  });

  it('choisit une icône Material dans la grille et affiche l’aperçu', async () => {
    const { fixture, store, el, q, button } = setup(mod());
    await fixture.whenStable();
    (el.querySelector('.icon-pick[title="pool"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(q('.icon-input .preview').textContent).toContain('pool');
    button('Enregistrer')!.click();
    await tick();
    expect(store.saveModule).toHaveBeenCalledWith(1, expect.objectContaining({ icon: 'pool', name: 'Électronique' }));
  });

  it('archive ou réaffiche un module', async () => {
    const { fixture, store, button } = setup(mod({ archived: true }));
    await fixture.whenStable();
    button('Réafficher')!.click();
    await tick();
    expect(store.saveModule).toHaveBeenCalledWith(1, { archived: false });
  });

  it('demande confirmation avant de supprimer, en citant les tâches', async () => {
    const { fixture, store, closed, button } = setup(mod({ open_count: 2, done_count: 1 }));
    await fixture.whenStable();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    button('Supprimer')!.click();
    expect(confirm.mock.calls[0][0]).toContain('ses 3 tâches');
    expect(store.deleteModule).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(true);
    button('Supprimer')!.click();
    await tick();
    expect(store.deleteModule).toHaveBeenCalled();
    expect(closed).toHaveBeenCalled();
    confirm.mockRestore();
  });
});
