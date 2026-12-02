# Instructions pour Claude — dépôt `todos`

Gestionnaire de tâches personnel de Bibulle : PWA web/mobile + API REST + serveur MCP,
déployé dans le cluster Kubernetes via [myKubernetesConfig](https://github.com/bibulle/myKubernetesConfig).
Voir `README.md` pour l'architecture.

## Contraintes critiques (OBLIGATOIRES)

* S'aligner avec `master` (le dépôt distant GitHub) avant de créer une branche, puis régulièrement pendant le travail (avant l'ouverture de la PR, avant la montée de version, avant le merge final)
* Travailler exclusivement dans une branche dédiée par fonctionnalité/tâche (pas dans `master`)
* Ne jamais pousser de modifications directement sur la branche `master` (toujours passer par une pull request)
* Ne pas modifier le code fonctionnel existant (hors ajustements mineurs strictement nécessaires, ou demande expresse de l'utilisateur)
* Aucun test ne doit être supprimé, désactivé ou ignoré (`skip`, `xit`, `xdescribe`, `pending`, `pytest.mark.skip`, `xfail`, etc.)
* Avant de committer/pousser : vérifier que les tests unitaires (frontend/backend) et e2e (s'ils existent) passent, et que les serveurs démarrent sans erreur (voir « Commandes » ci-dessous)
* Le commit, le push et l'ouverture de la pull request (toujours en draft) ne nécessitent pas de feu vert préalable de l'utilisateur ; c'est la CI qui la sort du brouillon (« prête pour revue ») dès que les tests et le build Docker sont verts — ne pas le faire à la main
* Un feu vert explicite de l'utilisateur reste obligatoire avant toute montée de version (c'est-à-dire avant de merger la Release PR générée automatiquement par `release-please`, cf. « Processus de livraison » ci-dessous), une fois qu'il a testé l'application localement
* Le merge de la Release PR peut être fait automatiquement une fois ce feu vert obtenu : elle ne contient par construction que la montée de version, le `CHANGELOG.md` et les fichiers de version, jamais de code fonctionnel

## Commandes

Monorepo npm (workspaces `backend` et `frontend`), Node ≥ 22.13 (Node 24 en CI et dans l'image) :

```bash
npm ci
npm run build                                   # build Angular (frontend/dist) + backend (backend/dist)
npm test                                        # tests unitaires backend (vitest + supertest, API + MCP, sur SQLite ET MongoDB) et frontend (Angular/vitest)
                                                #   MongoDB des tests : MONGO_TEST_URL si défini (CI, ou ton Mongo), sinon mongod temporaire via mongodb-memory-server
npm run test:coverage                           # mêmes tests avec mesure de couverture (rapport texte + coverage/)
npx --workspace=frontend playwright install chromium   # une fois
npm run test:e2e                                # e2e Playwright (lance le vrai serveur sur une base jetable)
DB_PATH=./dev.db APP_PASSWORD=pw MCP_TOKEN=tok SECRET_KEY=dev COOKIE_SECURE=false \
  npm run start:api                             # serveur (API + appli + MCP) sur :8000, doit démarrer sans erreur
curl -fs http://127.0.0.1:8000/healthz          # doit répondre "ok"
MONGO_URL=mongodb://localhost:27017/todos …  npm run start:api   # même chose sur MongoDB (sans MONGO_URL : SQLite)
E2E_MONGO_URL=mongodb://localhost:27017 npm run test:e2e         # e2e sur MongoDB
```

En développement : `npm run dev:api` (backend en watch) et `npm run dev:web` (`ng serve` sur :4200, proxy `/api` et `/mcp` vers :8000).

## Processus de livraison

1. Branche dédiée depuis `master` à jour → commits au format **Conventional Commits**
   (`feat: …`, `fix: …`, `chore: …`) : c'est ce que lit `release-please` pour calculer la version.
2. PR en draft vers `master` ; la CI lance en parallèle les tests backend, les tests frontend, le démarrage du serveur + e2e (dans l'image Playwright officielle, dont la version doit rester égale à celle de `@playwright/test`, épinglée), et construit l'image Docker (sans la publier).
   Si tout est vert, le job `ready-for-review` passe automatiquement la PR en « prête pour revue » (PR du dépôt uniquement, pas les forks).
   Un nouveau push sur une PR déjà prête ne la remet pas en brouillon.
3. Après merge sur `master`, `release-please` ouvre ou met à jour la **Release PR**
   (montée de `VERSION`, `.release-please-manifest.json`, `CHANGELOG.md`).
4. **Feu vert explicite de l'utilisateur** (après test en local), puis merge de la Release PR.
5. La CI crée la release `vX.Y.Z`, publie `bibulle/todos:VX.Y.Z` sur Docker Hub et met à jour
   `todos/30-deployment.yaml` dans myKubernetesConfig ; ArgoCD déploie.

## Repères techniques

* Stockage : interface `Store` (`backend/src/db.ts`) avec deux implémentations de même comportement, `Db` (SQLite, par défaut) et `MongoStore` (`backend/src/mongo.ts`), choisie par `MONGO_URL`. Toute évolution du stockage doit être faite dans les deux, et les tests backend tournent sur les deux.
* Nouveau champ de stockage : l'ajouter dans les deux implémentations ; côté SQLite, par `Db.migrate()` (`ALTER TABLE … ADD COLUMN` si absente) pour que les bases existantes soient mises à jour au démarrage ; côté Mongo, traiter le champ absent des anciens documents (ex. `pinned` absent = false, `checklist` absente = []).
* MongoDB : ids numériques conservés (compteurs dans la collection `counters`) ; au premier démarrage sur un Mongo vide, la base SQLite `DB_PATH` est importée si elle existe (désactivable avec `MONGO_IMPORT_SQLITE=false`).
* Prod : MongoDB uniquement (`REQUIRE_MONGO=true`, plus de volume `/data`) ; SQLite reste le stockage du dev local et des tests.
* SQLite sur NFS : ne pas activer le journal WAL (incompatible NFS) ; un seul réplica, stratégie `Recreate`.
* SQLite via le module natif `node:sqlite` (pas de dépendance native à compiler) ; schéma identique à l'ancienne version Python, une base existante est reprise telle quelle.
* MCP : `@modelcontextprotocol/sdk` 1.x, transport Streamable HTTP **sans état** (un `McpServer` + un transport par requête, réponses JSON).
* Les erreurs métier (`ValidationError`, `NotFoundError`) des outils MCP passent par `friendly()` pour revenir en `isError` avec le message lisible par le modèle.
* Frontend : Angular (composants standalone, signaux, sans zone.js). Le look « plan technique » (grille bleue, panneaux `MOD.xx`, police Architects Daughter) reprend l'ancien dashboard Google Sites ; les polices sont auto-hébergées via `@fontsource`.
* Icône d'un module (champ `icon`, 40 caractères max) : un nom d'icône Material Icons Outlined (ex. `electrical_services`) est prioritaire ; sinon un nom connu (Électronique, Home Assistant, Bricolage, Satisfactory) garde son pictogramme « plan » (`frontend/src/app/icons.ts`) ; sinon l'emoji est affiché.
* Rappels (#30) : Web Push (`web-push`, clés `VAPID_*`), abonnements stockés dans les deux stores (`push_subscriptions`), envoi quotidien à `REMINDER_HOUR` par `Reminders` (`backend/src/reminders.ts`) ; handlers `push`/`notificationclick` dans `frontend/public/sw.js`, bouton « Activer les rappels » en pied de page (`push.service.ts`). Le service worker n'est enregistré qu'en https.
* Pièces jointes (#27) : images et PDF, 10 Mo max, 20 par tâche ; SQLite = table `attachments` (BLOB, `ON DELETE CASCADE`), Mongo = GridFS bucket `attachments` (id numérique, `metadata.task_id`), supprimées avec la tâche ou le module. Photos réduites à 1600 px côté client (`attachments.component.ts`). L'import SQLite → Mongo ne reprend pas les pièces jointes.
* Intégrations (Home Assistant…) : jeton `API_TOKEN` accepté sur `/api/*` en plus de la session, synthèse `GET /api/stats`, `POST /api/tasks` accepte `module` (nom) ; doc dans `docs/home-assistant.md`.
* Secrets (`APP_PASSWORD`, `MCP_TOKEN`, `API_TOKEN`, `VAPID_PRIVATE_KEY`, `SECRET_KEY`) : jamais dans le dépôt ; ils vivent dans le secret Kubernetes `todos-secret`.
