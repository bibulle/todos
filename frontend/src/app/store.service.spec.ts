// Logique d'état et actions (#22) : appels API, toasts, annulation, session expirée.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { mod, task, tick } from '../testing/fixtures';
import { StoreService } from './store.service';

describe('StoreService', () => {
  let store: StoreService;
  let http: HttpTestingController;

  /** Répond au rechargement (modules + tâches ouvertes) déclenché après une action. */
  async function flushRefresh(tasks = [task()]) {
    await tick();
    http.expectOne('/api/modules').flush([mod()]);
    http.expectOne((r) => r.url === '/api/tasks' && r.params.get('status') === 'open').flush(tasks);
    await tick();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    store = TestBed.inject(StoreService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('se connecte puis charge les données', async () => {
    const p = store.login('pw');
    http.expectOne('/api/login').flush({ ok: true });
    await tick();
    http.expectOne('/api/me').flush({ ok: true, version: '1.0.0' });
    await flushRefresh();
    await p;
    expect(store.authed()).toBe(true);
    expect(store.openByModule()[1]).toHaveLength(1);
    expect(store.lastSync()).toBeInstanceOf(Date);
  });

  it('repasse sur l’écran de connexion quand la session expire (401)', async () => {
    store.authed.set(true);
    const p = store.refresh();
    http.expectOne('/api/modules').flush({ error: 'Non connecté' }, { status: 401, statusText: 'Unauthorized' });
    http.expectOne((r) => r.url === '/api/tasks').flush([]);
    await p;
    expect(store.authed()).toBe(false);
  });

  it('signale une synchro impossible sans se déconnecter', async () => {
    store.authed.set(true);
    const p = store.refresh();
    http.expectOne('/api/modules').error(new ProgressEvent('error'));
    http.expectOne((r) => r.url === '/api/tasks').flush([]);
    await p;
    expect(store.syncError()).toBe(true);
    expect(store.authed()).toBe(true);
  });

  it('terminer une tâche affiche « Annuler », qui la rouvre', async () => {
    const t = task();
    const p = store.setDone(t, true);
    const req = http.expectOne('/api/tasks/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ done: true });
    req.flush({ ...t, done: true });
    await flushRefresh([]);
    await p;
    const toast = store.toast();
    expect(toast?.message).toContain('terminée');
    expect(toast?.action?.label).toBe('Annuler');

    toast!.action!.run();
    await tick();
    const undo = http.expectOne('/api/tasks/7');
    expect(undo.request.body).toEqual({ done: false });
    undo.flush(t);
    await flushRefresh();
  });

  it('affiche le message d’erreur du serveur et renvoie false', async () => {
    const p = store.saveTask(7, { title: '' });
    http.expectOne('/api/tasks/7').flush({ error: 'Le champ « titre » est obligatoire.' }, { status: 400, statusText: 'Bad Request' });
    expect(await p).toBe(false);
    expect(store.toast()?.message).toBe('Le champ « titre » est obligatoire.');
  });

  it('crée un module (POST) ou le modifie (PATCH)', async () => {
    const created = store.saveModule(null, { name: 'Piscine' });
    const post = http.expectOne('/api/modules');
    expect(post.request.method).toBe('POST');
    post.flush(mod({ id: 5, name: 'Piscine' }));
    await flushRefresh();
    expect(await created).toBe(true);

    const updated = store.saveModule(5, { archived: true });
    const patch = http.expectOne('/api/modules/5');
    expect(patch.request.method).toBe('PATCH');
    patch.flush(mod({ id: 5, archived: true }));
    await flushRefresh();
    expect(await updated).toBe(true);
  });

  it('supprime un module et oublie ses tâches terminées affichées', async () => {
    store.doneTasks.set({ 5: [task({ id: 9, done: true })] });
    const p = store.deleteModule(mod({ id: 5, name: 'Piscine' }));
    http.expectOne('/api/modules/5').flush(mod({ id: 5 }));
    await flushRefresh();
    expect(await p).toBe(true);
    expect(store.doneTasks()[5]).toBeUndefined();
    expect(store.toast()?.message).toContain('Piscine');
  });

  it('se déconnecte et vide l’état', async () => {
    store.authed.set(true);
    store.modules.set([mod()]);
    const p = store.logout();
    http.expectOne('/api/logout').flush({ ok: true });
    await p;
    expect(store.authed()).toBe(false);
    expect(store.modules()).toEqual([]);
  });
});
