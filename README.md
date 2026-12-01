# todos

Gestionnaire de tâches personnel organisé par modules (Électronique, Bricolage, Home Assistant…),
avec une PWA web/mobile et un serveur MCP pour que Claude puisse lire et modifier les tâches.

- Interface : `https://todos.bibulle.fr` (installable sur l'écran d'accueil du téléphone)
- MCP : `https://todos.bibulle.fr/mcp` (Streamable HTTP, sans état)

## Architecture

Un seul conteneur Python (Starlette + uvicorn) :

| Chemin       | Rôle                                         | Authentification                         |
|--------------|----------------------------------------------|------------------------------------------|
| `/`          | PWA statique (HTML/CSS/JS sans build)        | —                                        |
| `/api/*`     | API REST utilisée par la PWA                 | cookie de session (mot de passe)         |
| `/mcp`       | Serveur MCP                                  | `Authorization: Bearer <MCP_TOKEN>` ou `X-API-Key` |
| `/healthz`   | Sonde Kubernetes                             | —                                        |

Données : SQLite dans `/data/todos.db` (volume NFS). Le journal WAL est désactivé car incompatible avec NFS.

## Outils MCP

`list_modules`, `list_tasks` (filtre module / statut / recherche), `add_task`, `update_task`,
`complete_task`, `reopen_task`, `delete_task`, `create_module`, `update_module` (renommer, archiver).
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

## Développement local

```bash
pip install -r requirements-dev.txt
python -m pytest -q tests
DB_PATH=./dev.db APP_PASSWORD=pw MCP_TOKEN=tok COOKIE_SECURE=false uvicorn app.main:app --reload
```

## Déploiement

Versions gérées par [release-please](https://github.com/googleapis/release-please) (Conventional Commits) :
après merge sur `master`, une Release PR est ouverte ; une fois mergée, la CI publie
`bibulle/todos:V<version>` sur Docker Hub puis met à jour le tag dans
`myKubernetesConfig/todos/30-deployment.yaml` ; ArgoCD déploie. Détails dans `CLAUDE.md`.

Secrets GitHub nécessaires (les mêmes que pour triumphs) : `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`, `ACTIONS_TOKEN`.
Réglage du dépôt : *Settings → Actions → General → Allow GitHub Actions to create and approve pull requests*.
