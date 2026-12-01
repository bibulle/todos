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
* Le commit, le push et l'ouverture de la pull request (toujours en draft) ne nécessitent pas de feu vert préalable de l'utilisateur
* Un feu vert explicite de l'utilisateur reste obligatoire avant toute montée de version (c'est-à-dire avant de merger la Release PR générée automatiquement par `release-please`, cf. « Processus de livraison » ci-dessous), une fois qu'il a testé l'application localement
* Le merge de la Release PR peut être fait automatiquement une fois ce feu vert obtenu : elle ne contient par construction que la montée de version, le `CHANGELOG.md` et les fichiers de version, jamais de code fonctionnel

## Commandes

Ce projet est en Python (pas de npm) : les équivalents de `npm test` / `npm run start:api` sont :

```bash
pip install -r requirements-dev.txt
python -m pytest -q tests                      # tests (API web + MCP)
DB_PATH=./dev.db APP_PASSWORD=pw MCP_TOKEN=tok SECRET_KEY=dev COOKIE_SECURE=false \
  uvicorn app.main:app --port 8000              # serveur (API + PWA + MCP), doit démarrer sans erreur
curl -fs http://127.0.0.1:8000/healthz          # doit répondre "ok"
```

Le frontend (`static/`) est servi par le même serveur, sans étape de build.

## Processus de livraison

1. Branche dédiée depuis `master` à jour → commits au format **Conventional Commits**
   (`feat: …`, `fix: …`, `chore: …`) : c'est ce que lit `release-please` pour calculer la version.
2. PR en draft vers `master` ; la CI lance les tests, vérifie le démarrage du serveur et construit l'image Docker (sans la publier).
3. Après merge sur `master`, `release-please` ouvre ou met à jour la **Release PR**
   (montée de `VERSION`, `.release-please-manifest.json`, `CHANGELOG.md`).
4. **Feu vert explicite de l'utilisateur** (après test en local), puis merge de la Release PR.
5. La CI crée la release `vX.Y.Z`, publie `bibulle/todos:VX.Y.Z` sur Docker Hub et met à jour
   `todos/30-deployment.yaml` dans myKubernetesConfig ; ArgoCD déploie.

## Repères techniques

* SQLite sur NFS : ne pas activer le journal WAL (incompatible NFS) ; un seul réplica, stratégie `Recreate`.
* Le SDK MCP est `mcp` 2.x (`MCPServer`, plus `FastMCP`) ; versions épinglées dans `requirements.txt`.
* Les erreurs métier des outils MCP doivent être levées en `ToolError` (décorateur `friendly`) pour que le message arrive au modèle.
* Secrets (`APP_PASSWORD`, `MCP_TOKEN`, `SECRET_KEY`) : jamais dans le dépôt ; ils vivent dans le secret Kubernetes `todos-secret`.
