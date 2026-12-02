// Tableau de bord (#22) : recherche, modules archivés ; écran de connexion.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { mod, task, tick } from '../../testing/fixtures';
import { LoginComponent } from '../login.component';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [DashboardComponent], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('cherche dans toutes les tâches et affiche les résultats', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/api/modules' && r.params.get('archived') === '1').flush([]);
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector('input[type=search]') as HTMLInputElement;
    input.value = 'câble';
    input.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 300)); // anti-rebond de 250 ms
    const req = http.expectOne((r) => r.url === '/api/tasks' && r.params.get('q') === 'câble');
    expect(req.request.params.get('status')).toBe('all');
    req.flush([task({ title: 'Mesurer les câbles' }), task({ id: 8, title: 'Câble terminé', done: true })]);
    await tick();
    await fixture.whenStable();
    const results = el.querySelector('.panel.results')!;
    expect(results.textContent).toContain('2 résultats');
    expect(results.querySelectorAll('.task-item.done')).toHaveLength(1);

    input.value = '';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(el.querySelector('.panel.results')).toBeNull();
  });

  it('affiche les modules archivés à la demande', async () => {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/api/modules' && r.params.get('archived') === '1').flush([
      mod(),
      mod({ id: 4, name: 'Satisfactory', icon: '🏭', archived: true }),
    ]);
    await tick();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('modules archivés'))!;
    expect(toggle.textContent).toContain('Afficher');
    toggle.click();
    http.expectOne((r) => r.url === '/api/modules' && r.params.get('archived') === '1').flush([
      mod({ id: 4, name: 'Satisfactory', icon: '🏭', archived: true }),
    ]);
    await tick();
    await fixture.whenStable();
    expect(el.querySelector('.archived .chip')?.textContent).toContain('Satisfactory');
  });
});

describe('LoginComponent', () => {
  it('affiche l’erreur renvoyée par le serveur', async () => {
    TestBed.configureTestingModule({ imports: [LoginComponent], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const pw = el.querySelector('input[type=password]') as HTMLInputElement;
    pw.value = 'mauvais';
    pw.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    http.expectOne('/api/login').flush({ error: 'Mot de passe incorrect' }, { status: 401, statusText: 'Unauthorized' });
    await tick();
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toContain('Mot de passe incorrect');
    http.verify();
  });
});
