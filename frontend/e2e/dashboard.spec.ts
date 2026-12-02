import { expect, test } from '@playwright/test';

test('connexion, module, ajout, terminer, annuler, éditer', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('mauvais');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByText('Mot de passe incorrect')).toBeVisible();

  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { name: 'Tâches' })).toBeVisible();

  // Création d'un module
  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Électronique');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Électronique"]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('svg.icon')).toBeVisible();

  // Ajout d'une tâche
  await panel.getByPlaceholder('Nouvelle tâche…').fill('Mesurer les câbles');
  await panel.getByRole('button', { name: 'Ajouter' }).click();
  await expect(panel.getByText('Mesurer les câbles')).toBeVisible();
  await expect(panel.locator('.status')).toContainText('1 ouverte');

  // Terminer puis annuler
  await panel.getByRole('button', { name: 'Terminer Mesurer les câbles' }).click();
  await expect(panel.getByText('Aucune tâche ouverte')).toBeVisible();
  await page.locator('.toast').getByRole('button', { name: 'Annuler' }).click();
  await expect(panel.getByText('Mesurer les câbles')).toBeVisible();

  // Édition : notes + échéance
  await panel.getByRole('button', { name: 'Mesurer les câbles', exact: true }).click();
  await page.locator('dialog textarea[name=notes]').fill('3 m de 2,5 mm²');
  await page.locator('dialog input[name=due]').fill('2030-01-15');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(panel.locator('.task-due')).toHaveText('15/01/30');

  // Recherche
  await page.getByPlaceholder('Rechercher dans les tâches…').fill('2,5');
  await expect(page.locator('.results')).toContainText('Mesurer les câbles');
});

test('la ligne « Nouvelle tâche » est alignée en bas de chaque panneau (#10)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();

  for (const name of ['Home Assistant', 'Bricolage']) {
    await page.getByRole('button', { name: 'Nouveau module' }).click();
    await page.locator('dialog input[name=name]').fill(name);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.locator(`app-module-panel[data-module="${name}"]`)).toBeVisible();
  }
  const ha = page.locator('app-module-panel[data-module="Home Assistant"]');
  for (const t of ['Capteur piscine', 'Automatisation volets', 'Mise à jour ESPHome']) {
    await ha.getByPlaceholder('Nouvelle tâche…').fill(t);
    await ha.getByRole('button', { name: 'Ajouter' }).click();
    await expect(ha.getByText(t)).toBeVisible();
  }

  const bottom = async (name: string) => {
    const box = await page.locator(`app-module-panel[data-module="${name}"] .add-row`).boundingBox();
    return box!.y + box!.height;
  };
  expect(Math.abs((await bottom('Home Assistant')) - (await bottom('Bricolage')))).toBeLessThan(1);
});

test('une échéance proche apparaît dans « À faire bientôt » (#26)', async ({ page }) => {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Jardin');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Jardin"]');
  await panel.getByPlaceholder('Nouvelle tâche…').fill('Tailler la haie');
  await panel.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.locator('.panel.soon')).toHaveCount(0);

  await panel.getByRole('button', { name: 'Tailler la haie', exact: true }).click();
  await page.locator('dialog input[name=due]').fill(iso);
  await page.getByRole('button', { name: 'Enregistrer' }).click();

  const soon = page.locator('.panel.soon');
  await expect(soon).toContainText('Tailler la haie');
  await expect(soon.locator('.task-module')).toHaveText('Jardin');
  await soon.getByRole('button', { name: 'Terminer Tailler la haie' }).click();
  await expect(page.locator('.panel.soon')).toHaveCount(0);
});

test('épingler une tâche la fait passer en tête du panneau (#25)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();

  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Piscine');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Piscine"]');
  for (const t of ['Contrôler le sel', 'Nettoyer le filtre']) {
    await panel.getByPlaceholder('Nouvelle tâche…').fill(t);
    await panel.getByRole('button', { name: 'Ajouter' }).click();
    await expect(panel.getByText(t)).toBeVisible();
  }
  await expect(panel.locator('.task-text').first()).toHaveText('Contrôler le sel');

  await panel.getByRole('button', { name: 'Épingler Nettoyer le filtre' }).click();
  await expect(panel.locator('.task-text').first()).toHaveText('Nettoyer le filtre');
  await expect(panel.getByRole('button', { name: 'Désépingler Nettoyer le filtre' })).toHaveAttribute('aria-pressed', 'true');
});

test('checklist : ajouter des étapes, en cocher une, voir l’avancement (#23)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Cabane');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Cabane"]');
  await panel.getByPlaceholder('Nouvelle tâche…').fill('Barrière');
  await panel.getByRole('button', { name: 'Ajouter' }).click();

  await panel.getByRole('button', { name: 'Barrière', exact: true }).click();
  const step = page.getByPlaceholder('Ajouter une étape…');
  for (const s of ['Poteaux', 'Grillage', 'Portillon']) {
    await step.fill(s);
    await step.press('Enter');
  }
  await page.getByRole('checkbox', { name: 'Étape faite : Poteaux' }).check();
  await expect(page.locator('dialog legend')).toContainText('1/3');
  await page.getByRole('button', { name: 'Enregistrer' }).click();

  await expect(panel.locator('.task-progress')).toHaveText('1/3');
  await panel.getByRole('button', { name: 'Barrière', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Étape faite : Poteaux' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Étape faite : Grillage' })).not.toBeChecked();
});

/** Glisser `from` sur `to` à la souris, par petits pas (le CDK suit le mouvement du pointeur). */
async function drag(page: import('@playwright/test').Page, from: import('@playwright/test').Locator, to: import('@playwright/test').Locator) {
  await to.scrollIntoViewIfNeeded(); // la souris ne peut agir que sur la partie visible de la page
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 5, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 2, { steps: 15 });
  await page.mouse.up();
}

test('glisser-déposer : réordonner les tâches d’un panneau et les modules (#24)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  for (const name of ['Ordre A', 'Ordre B']) {
    await page.getByRole('button', { name: 'Nouveau module' }).click();
    await page.locator('dialog input[name=name]').fill(name);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.locator(`app-module-panel[data-module="${name}"]`)).toBeVisible();
  }
  const panel = page.locator('app-module-panel[data-module="Ordre A"]');
  for (const t of ['un', 'deux', 'trois']) {
    await panel.getByPlaceholder('Nouvelle tâche…').fill(t);
    await panel.getByRole('button', { name: 'Ajouter' }).click();
    await expect(panel.getByText(t, { exact: true })).toBeVisible();
  }
  await expect(panel.locator('.task-text')).toHaveText(['un', 'deux', 'trois']);

  await drag(page, panel.getByLabel('Déplacer trois'), panel.getByLabel('Déplacer un'));
  await expect(panel.locator('.task-text')).toHaveText(['trois', 'un', 'deux']);
  await page.reload();
  await expect(page.locator('app-module-panel[data-module="Ordre A"] .task-text')).toHaveText(['trois', 'un', 'deux']);

  // Modules : B avant A
  const names = () => page.locator('app-module-panel h2').allTextContents();
  const before = await names();
  const ia = before.indexOf('Ordre A');
  const ib = before.indexOf('Ordre B');
  expect(ib).toBe(ia + 1);
  await drag(
    page,
    page.locator('app-module-panel[data-module="Ordre B"] .module-handle'),
    page.locator('app-module-panel[data-module="Ordre A"] .module-handle'),
  );
  await expect.poll(names).toEqual([...before.slice(0, ia), 'Ordre B', 'Ordre A', ...before.slice(ib + 1)]);
  await page.reload();
  await expect.poll(names).toEqual([...before.slice(0, ia), 'Ordre B', 'Ordre A', ...before.slice(ib + 1)]);
});

test('les notes sont affichées en Markdown à la réouverture (#28)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Notes');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Notes"]');
  await panel.getByPlaceholder('Nouvelle tâche…').fill('Câblage');
  await panel.getByRole('button', { name: 'Ajouter' }).click();

  await panel.getByRole('button', { name: 'Câblage', exact: true }).click();
  await page.locator('dialog textarea[name=notes]').fill('**Section** 2,5 mm²\n\n- disjoncteur 20 A\n\n[schéma](https://example.com)');
  await page.getByRole('button', { name: 'Enregistrer' }).click();

  await panel.getByRole('button', { name: 'Câblage', exact: true }).click();
  const md = page.locator('dialog .markdown');
  await expect(md.locator('strong')).toHaveText('Section');
  await expect(md.locator('li')).toHaveText('disjoncteur 20 A');
  await expect(md.getByRole('link', { name: 'schéma' })).toHaveAttribute('target', '_blank');
  await page.locator('dialog').getByRole('button', { name: 'Modifier', exact: true }).click();
  await expect(page.locator('dialog textarea[name=notes]')).toHaveValue(/\*\*Section\*\*/);
});

test('nouvelle version déployée : bandeau puis rechargement (#43)', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { name: 'Tâches' })).toBeVisible();
  await expect(page.locator('.update-banner')).toHaveCount(0);

  // Le serveur annonce désormais une autre version.
  await page.route('**/api/me', (route) => route.fulfill({ json: { ok: true, version: '99.0.0' } }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.update-banner')).toContainText('99.0.0');

  await page.unroute('**/api/me');
  const reload = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Mettre à jour' }).click();
  await reload;
  await expect(page.getByRole('heading', { name: 'Tâches' })).toBeVisible();
  await expect(page.locator('.update-banner')).toHaveCount(0);
});

test('rappels : activer puis désactiver sur cet appareil quand le serveur a des clés VAPID (#30)', async ({ page }) => {
  // API Web Push simulée : le comportement réel dépend du navigateur (service worker en https seulement,
  // Chromium headless sans service de push…) ; on teste ici la logique de l'appli et le serveur.
  await page.addInitScript(() => {
    let current: { endpoint: string; toJSON(): object; unsubscribe(): Promise<boolean> } | null = null;
    const pushManager = {
      getSubscription: async () => current,
      subscribe: async () => {
        current = {
          endpoint: 'https://push.example.com/e2e',
          toJSON: () => ({ endpoint: 'https://push.example.com/e2e', keys: { p256dh: 'p256dh-e2e', auth: 'auth-e2e' } }),
          unsubscribe: async () => ((current = null), true),
        };
        return current;
      },
    };
    const reg = { pushManager };
    Object.defineProperty(window, 'PushManager', { value: function PushManager() {}, configurable: true });
    Object.defineProperty(window, 'Notification', {
      value: Object.assign(function Notification() {}, { permission: 'default', requestPermission: async () => 'granted' }),
      configurable: true,
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: async () => (current ? reg : undefined), register: async () => reg, ready: Promise.resolve(reg) },
      configurable: true,
    });
  });
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  const on = page.getByRole('button', { name: 'Activer les rappels' });
  await expect(on).toBeVisible();
  await expect(on).toHaveAttribute('title', /vers 9 h/);

  await on.click();
  const off = page.getByRole('button', { name: 'Rappels activés (désactiver)' });
  await expect(off).toBeVisible();
  // l'abonnement est enregistré côté serveur : le réenvoyer est accepté (mise à jour)
  const again = await page.evaluate(() =>
    fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: { endpoint: 'https://push.example.com/e2e', keys: { p256dh: 'p256dh-e2e', auth: 'auth-e2e' } } }),
    }).then((r) => r.status),
  );
  expect(again).toBe(201);

  await off.click();
  await expect(on).toBeVisible();
});

test('pièces jointes : joindre une photo, la voir, la supprimer (#27)', async ({ page }) => {
  // PNG 1×1
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.goto('/');
  await page.getByPlaceholder('Mot de passe').fill('pw');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'Nouveau module' }).click();
  await page.locator('dialog input[name=name]').fill('Tableau');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const panel = page.locator('app-module-panel[data-module="Tableau"]');
  await panel.getByPlaceholder('Nouvelle tâche…').fill('Repérer les disjoncteurs');
  await panel.getByRole('button', { name: 'Ajouter' }).click();

  await panel.getByRole('button', { name: 'Repérer les disjoncteurs', exact: true }).click();
  await page.getByLabel('Joindre un fichier').setInputFiles({ name: 'tableau.png', mimeType: 'image/png', buffer: png });
  const att = page.locator('dialog li.att[data-att="tableau.png"]');
  await expect(att.locator('img')).toBeVisible();
  await expect.poll(() => att.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  await expect(page.locator('dialog .att-head')).toContainText('— 1');

  // toujours là après réouverture
  await page.getByRole('button', { name: 'Fermer' }).click();
  await panel.getByRole('button', { name: 'Repérer les disjoncteurs', exact: true }).click();
  await expect(page.locator('dialog li.att[data-att="tableau.png"] img')).toBeVisible();

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Supprimer tableau.png' }).click();
  await expect(page.locator('dialog li.att')).toHaveCount(0);
});
