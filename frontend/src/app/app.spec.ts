import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { APP_VERSION, isNewerBuild } from './version';

import { renderMarkdown } from './markdown';
import { StoreService } from './store.service';
import { dueInfo, localDay } from './due-date.pipe';
import { isMaterialIconName, moduleDescription, moduleIcon, moduleIconView, norm } from './icons';
import type { Module, Task } from './models';

const mod = (over: Partial<Module> = {}): Module => ({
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

const task = (over: Partial<Task> = {}): Task => ({
  id: 7,
  module_id: 1,
  title: 'Mesurer les câbles',
  notes: '',
  due_date: null,
  done: false,
  done_at: null,
  position: 0,
  checklist: [],
  pinned: false,
  created_at: '2026-12-01T14:00:00+00:00',
  updated_at: '2026-12-01T14:00:00+00:00',
  module_name: 'Électronique',
  module_icon: '🔌',
  ...over,
});

describe('helpers', () => {
  it('normalise les noms de module', () => {
    expect(norm('  Électronique ')).toBe('electronique');
  });

  it("reprend les pictogrammes de l'ancien dashboard", () => {
    expect(moduleIcon('electronique')).toContain('<path');
    expect(moduleIcon('Home Assistant')).toContain('<rect');
    expect(moduleIcon('Cuisine')).toBeNull();
    expect(moduleDescription('Bricolage', '')).toContain('outillage');
    expect(moduleDescription('Bricolage', 'Perso')).toBe('Perso');
  });

  it('choisit entre icône Material, pictogramme « plan » et emoji', () => {
    expect(isMaterialIconName('electrical_services')).toBe(true);
    expect(isMaterialIconName('🔌')).toBe(false);
    expect(isMaterialIconName('Home')).toBe(false);
    expect(moduleIconView('Électronique', 'memory')).toEqual({ kind: 'material', name: 'memory' });
    expect(moduleIconView('Électronique', '🔌').kind).toBe('svg');
    expect(moduleIconView('Cuisine', '🍳')).toEqual({ kind: 'emoji', text: '🍳' });
  });

  it('calcule les jours locaux décalés', () => {
    const ref = new Date(2026, 11, 30); // 30/12/2026
    expect(localDay(0, ref)).toBe('2026-12-30');
    expect(localDay(7, ref)).toBe('2027-01-06');
  });

  it('rend le Markdown des notes en HTML sûr (#28)', () => {
    const html = renderMarkdown('**Câbles** 2,5 mm²\n\n- [x] couper\n- [ ] tirer\n\n[doc](https://example.com)');
    expect(html).toContain('<strong>Câbles</strong>');
    expect(html).toContain('<li>');
    expect(html).toMatch(/<a [^>]*href="https:\/\/example.com"[^>]*target="_blank"/);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toMatch(/<input[^>]*disabled/);
    const evil = renderMarkdown('<img src=x onerror="alert(1)"> <script>alert(2)</script> [x](javascript:alert(3))');
    expect(evil).not.toContain('onerror');
    expect(evil).not.toContain('<script');
    expect(evil).not.toContain('javascript:');
  });

  it('formate les échéances', () => {
    expect(dueInfo('2026-12-24', '2026-12-01')).toEqual({ label: '24/12', late: false });
    expect(dueInfo('2026-11-20', '2026-12-01')).toEqual({ label: '20/11', late: true });
    expect(dueInfo('2027-01-05', '2026-12-01').label).toBe('05/01/27');
    expect(dueInfo('2026-12-01', '2026-12-01').label).toBe("aujourd'hui");
  });
});

describe('App', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("affiche la connexion quand la session n'est pas valide", async () => {
    const fixture = TestBed.createComponent(App);
    http.expectOne('/api/me').flush({ error: 'Non connecté' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-login')).toBeTruthy();
    expect(el.querySelector('input[type=password]')).toBeTruthy();
  });

  it('affiche « À faire bientôt » avec les échéances dépassées et des 7 prochains jours (#26)', async () => {
    const fixture = TestBed.createComponent(App);
    http.expectOne('/api/me').flush({ ok: true, version: APP_VERSION });
    await fixture.whenStable();
    http.expectOne('/api/modules').flush([mod()]);
    http.expectOne((r) => r.url === '/api/tasks' && r.params.get('status') === 'open').flush([
      task({ id: 1, title: 'En retard', due_date: localDay(-3) }),
      task({ id: 2, title: 'Dans 2 jours', due_date: localDay(2) }),
      task({ id: 3, title: 'Dans un mois', due_date: localDay(30) }),
      task({ id: 4, title: 'Sans échéance' }),
    ]);
    http.match((r) => r.url === '/api/modules' && r.params.get('archived') === '1').forEach((r) => r.flush([]));
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();

    const soon = (fixture.nativeElement as HTMLElement).querySelector('.panel.soon');
    expect(soon).toBeTruthy();
    const titles = [...soon!.querySelectorAll('.task-text')].map((e) => e.textContent?.trim());
    expect(titles).toEqual(['En retard', 'Dans 2 jours']);
    expect(soon!.querySelector('.status')?.textContent).toContain('1 en retard');
  });

  it('affiche un panneau par module avec ses tâches ouvertes', async () => {
    const fixture = TestBed.createComponent(App);
    http.expectOne('/api/me').flush({ ok: true, version: APP_VERSION });
    await fixture.whenStable();
    http.expectOne('/api/modules').flush([
      mod(),
      mod({ id: 2, name: 'Cuisine', icon: '🍳', open_count: 0 }),
      mod({ id: 3, name: 'Bricolage', icon: 'construction', open_count: 0 }),
    ]);
    http.expectOne((r) => r.url === '/api/tasks' && r.params.get('status') === 'open').flush([
      task({ checklist: [{ text: 'a', done: true }, { text: 'b', done: false }] }),
    ]);
    http.match((r) => r.url === '/api/modules' && r.params.get('archived') === '1').forEach((r) => r.flush([]));
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const panels = el.querySelectorAll('app-module-panel');
    expect(panels.length).toBe(3);
    expect(panels[2].querySelector('.icon-material')?.textContent).toContain('construction');
    expect(panels[0].querySelector('.mod-id')?.textContent).toContain('MOD.01');
    expect(panels[0].querySelector('svg.icon')).toBeTruthy();
    expect(panels[0].textContent).toContain('Mesurer les câbles');
    expect(panels[1].querySelector('.icon-emoji')?.textContent).toContain('🍳');
    expect(panels[1].textContent).toContain('Aucune tâche ouverte');
    expect(el.querySelector('.meta')?.textContent).toContain(APP_VERSION);
    expect(el.querySelector('.update-banner')).toBeNull();
    // #23 : avancement de la checklist
    expect(panels[0].querySelector('.task-progress')?.textContent?.trim()).toBe('1/2');
    // #25 : étoile d'épinglage
    const pin = panels[0].querySelector('.task-pin');
    expect(pin?.textContent).toContain('☆');
    expect(pin?.getAttribute('aria-pressed')).toBe('false');
  });

  it('réordonne les tâches tout de suite puis enregistre l’ordre (#24)', async () => {
    const store = TestBed.inject(StoreService);
    store.openTasks.set([task({ id: 1 }), task({ id: 9, module_id: 2 }), task({ id: 2 }), task({ id: 3 })]);
    const done = store.reorderTasks(1, [3, 1, 2]);
    expect(store.openTasks().map((t) => t.id)).toEqual([3, 9, 1, 2]); // l'autre module ne bouge pas
    const req = http.expectOne('/api/tasks/reorder');
    expect(req.request.body).toEqual({ module_id: 1, ids: [3, 1, 2] });
    req.flush([]);
    await new Promise((r) => setTimeout(r));
    http.expectOne('/api/modules').flush([mod()]);
    http.expectOne((r) => r.url === '/api/tasks').flush([task({ id: 3 }), task({ id: 1 }), task({ id: 2 })]);
    await done;
  });

  it('détecte une nouvelle version déployée et propose la mise à jour (#43)', async () => {
    expect(isNewerBuild('9.9.9', '1.0.0')).toBe(true);
    expect(isNewerBuild('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerBuild('dev', '1.0.0')).toBe(false);
    expect(isNewerBuild(undefined, '1.0.0')).toBe(false);

    const store = TestBed.inject(StoreService);
    let reloaded = 0;
    store.reloadPage = () => reloaded++;
    const fixture = TestBed.createComponent(App);
    http.expectOne('/api/me').flush({ ok: true, version: APP_VERSION });
    await fixture.whenStable();
    http.expectOne('/api/modules').flush([]);
    http.expectOne((r) => r.url === '/api/tasks').flush([]);
    http.match((r) => r.url === '/api/modules').forEach((r) => r.flush([]));
    await new Promise((r) => setTimeout(r));

    const check = store.checkVersion();
    http.expectOne('/api/me').flush({ ok: true, version: '99.0.0' });
    await check;
    await fixture.whenStable();
    const banner = (fixture.nativeElement as HTMLElement).querySelector('.update-banner');
    expect(banner?.textContent).toContain('99.0.0');
    expect(reloaded).toBe(0); // onglet visible : pas de rechargement imposé
    (banner!.querySelector('button') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r));
    expect(reloaded).toBe(1);
  });
});

describe('rappels Web Push (#30)', () => {
  it('décode une clé VAPID base64url', async () => {
    const { vapidKeyBytes } = await import('./push.service');
    expect([...vapidKeyBytes('AQIDBA')]).toEqual([1, 2, 3, 4]);
    expect([...vapidKeyBytes('-_8')]).toEqual([251, 255]);
  });

  it('reste « non pris en charge » sans Web Push, sans appeler le serveur', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const { PushService } = await import('./push.service');
    const push = TestBed.inject(PushService);
    const http = TestBed.inject(HttpTestingController);
    const saved = (window as { PushManager?: unknown }).PushManager;
    delete (window as { PushManager?: unknown }).PushManager;
    await push.init();
    if (saved) (window as { PushManager?: unknown }).PushManager = saved;
    expect(push.state()).toBe('unsupported');
    http.verify();
  });
});

describe('pièces jointes (#27)', () => {
  it('réduit les photos à 1600 px de côté en gardant les proportions', async () => {
    const { fitSize } = await import('./dashboard/attachments.component');
    expect(fitSize(4000, 3000)).toEqual({ w: 1600, h: 1200 });
    expect(fitSize(3000, 4000)).toEqual({ w: 1200, h: 1600 });
    expect(fitSize(800, 600)).toEqual({ w: 800, h: 600 });
  });
});
