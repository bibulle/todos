# todos

Gestionnaire de tâches personnel organisé par modules (Électronique, Bricolage, Home Assistant…),
avec une PWA web/mobile et un serveur MCP pour que Claude puisse lire et modifier les tâches.

- Interface : `https://todos.bibulle.fr` (installable sur l'écran d'accueil du téléphone)
- MCP : `https://todos.bibulle.fr/mcp` (Streamable HTTP, sans état)

## Architecture

Un seul conteneur Node.js : backend Express (TypeScript) qui sert aussi l'appli Angular buildée.

```
backend/    Express 5 + SDK MCP — API REST, /mcp, fichiers statiques ; stockage SQLite (node:sqlite) ou MongoDB
frontend/   Angular — tableau de bord « plan technique » (PWA)
```


| Chemin       | Rôle                                         | Authentification                         |
|--------------|----------------------------------------------|------------------------------------------|
| `/`          | Appli Angular (PWA)                          | —                                        |
| `/api/*`     | API REST utilisée par la PWA                 | cookie de session (mot de passe)         |
| `/mcp`       | Serveur MCP                                  | `Authorization: Bearer <MCP_TOKEN>` ou `X-API-Key` |
| `/healthz`   | Sonde Kubernetes                             | —                                        |

Données : SQLite dans `/data/todos.db` (volume NFS). Le journal WAL est désactivé car incompatible avec NFS.

## Outils MCP

`list_modules`, `list_tasks` (filtre module / statut / recherche), `add_task`, `update_task`,
`complete_task`, `reopen_task`, `delete_task`, `create_module`, `update_module` (renommer, archiver),
`move_task` (place d'une tâche dans son module, 1 = en tête), `reorder_modules` (ordre d'affichage des modules).
Un module se désigne par son nom (casse et accents ignorés) ou son id.

## Variables d'environnement

| Variable              | Défaut            | Description                                   |
|-----------------------|-------------------|-----------------------------------------------|
| `APP_PASSWORD`        | —                 | Mot de passe de l'interface web               |
| `MCP_TOKEN`           | —                 | Jeton exigé sur `/mcp` (sinon tout est refusé)|
| `SECRET_KEY`          | aléatoire         | Signature des cookies (à fixer en prod)       |
| `DB_PATH`             | `/data/todos.db`  | Fichier SQLite                                |
| `SQLITE_JOURNAL_MODE` | `DELETE`          | `WAL` possible sur disque local               |
| `COOKIE_SECURE`       | `true`            | `false` uniquement en local sans HTTPS        |
| `PORT`                | `8000`            | Port HTTP                                     |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | — | Clés Web Push des rappels (`npx web-push generate-vapid-keys`) ; absentes = rappels désactivés |
| `VAPID_SUBJECT`       | `mailto:todos@localhost` | Contact transmis aux services de push (`mailto:` ou URL) |
| `REMINDER_HOUR`       | `8`               | Heure locale (0-23, fuseau `TZ`) de l'envoi quotidien des rappels |
| `API_TOKEN`           | —                 | Jeton d'accès à `/api/*` sans session (Home Assistant, scripts) ; vide = désactivé. Voir [docs/home-assistant.md](docs/home-assistant.md) |
| `TZ`                  | UTC               | Fuseau pour « aujourd'hui » / « en retard » (`/api/stats`) ; `Europe/Paris` en prod |
| `LOGIN_MAX_FAILURES`  | `5`               | Échecs de connexion tolérés par IP avant blocage |
| `LOGIN_GLOBAL_MAX_FAILURES` | `30`        | Échecs tolérés toutes IP confondues avant blocage général |
| `LOGIN_WINDOW_MINUTES`| `15`              | Fenêtre de comptage et durée du blocage (réponse 429) |
| `MONGO_URL`           | —                 | Si défini, stockage MongoDB au lieu de SQLite (ex. `mongodb://user:mdp@mongo:27017/todos?authSource=admin`) |
| `MONGO_DB`            | celle de l'URL    | Nom de la base Mongo (à défaut : `todos`)     |
| `MONGO_IMPORT_SQLITE` | `true`            | Au 1er démarrage sur un Mongo vide, importe la base SQLite `DB_PATH` si elle existe |
| `REQUIRE_MONGO`       | `false`           | `true` en prod : refuse de démarrer sans `MONGO_URL` (jamais de repli sur une base SQLite vide) |
| `STATIC_DIR`          | auto              | Dossier du build Angular (sinon `./public` puis `frontend/dist/frontend/browser`) |

## Développement local

```bash
npm ci
npm run build && npm test
DB_PATH=./dev.db APP_PASSWORD=pw MCP_TOKEN=tok COOKIE_SECURE=false npm run start:api   # http://localhost:8000, SQLite
# avec ton Mongo : ajouter MONGO_URL=mongodb://localhost:27017/todos (la base ./dev.db y est importée au 1er lancement)
# ou, avec rechargement à chaud : npm run dev:api  +  npm run dev:web (http://localhost:4200)
```

## Déploiement

Versions gérées par [release-please](https://github.com/googleapis/release-please) (Conventional Commits) :
après merge sur `master`, une Release PR est ouverte ; une fois mergée, la CI publie
`bibulle/todos:V<version>` sur Docker Hub puis met à jour le tag dans
`myKubernetesConfig/todos/30-deployment.yaml` ; ArgoCD déploie. Détails dans `CLAUDE.md`.

Secrets GitHub nécessaires (les mêmes que pour triumphs) : `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`, `ACTIONS_TOKEN`.
Réglage du dépôt : *Settings → Actions → General → Allow GitHub Actions to create and approve pull requests*.

## Sécurité de la connexion

- Après `LOGIN_MAX_FAILURES` mots de passe faux depuis une même IP en `LOGIN_WINDOW_MINUTES` minutes, cette IP est bloquée (HTTP 429) pendant la même durée ; au-delà de `LOGIN_GLOBAL_MAX_FAILURES` échecs toutes IP confondues, la connexion est bloquée pour tout le monde. Une connexion réussie remet le compteur de l'IP à zéro. Compteurs en mémoire : ils repartent de zéro au redémarrage du pod.
- Une session web dure 90 jours. Pour **révoquer toutes les sessions** (téléphone perdu, mot de passe compromis…), changer `SECRET_KEY` dans le secret `todos-secret` et redémarrer le pod.

