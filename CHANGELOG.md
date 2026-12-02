# Changelog

## [1.5.0](https://github.com/bibulle/todos/compare/todos-v1.4.0...todos-v1.5.0) (2026-12-02)


### Features

* intégration Home Assistant (jeton d'API, /api/stats) ([2775de9](https://github.com/bibulle/todos/commit/2775de99dad2f74cd1ea4fed84c71e8832d31ab0))
* intégration Home Assistant (jeton d'API, /api/stats) ([d31ec91](https://github.com/bibulle/todos/commit/d31ec91aedfcabe051ec5a2d39d65a6616edbf09)), closes [#29](https://github.com/bibulle/todos/issues/29)
* option REQUIRE_MONGO (prod sur MongoDB uniquement) ([d687142](https://github.com/bibulle/todos/commit/d687142edc722a1ee7fb4dcbcab569b370eba7f1))
* option REQUIRE_MONGO (prod sur MongoDB uniquement) ([5918fa7](https://github.com/bibulle/todos/commit/5918fa7572d8d6d195bcdf579fbcdaddeec6a6ac))
* photos et pièces jointes sur les tâches ([d29d584](https://github.com/bibulle/todos/commit/d29d58409b4e3c49bdb926280b9418a665c88ab2))
* photos et pièces jointes sur les tâches ([c4ebe88](https://github.com/bibulle/todos/commit/c4ebe88f2b518a9a323b1cc0353907a1928c2836)), closes [#27](https://github.com/bibulle/todos/issues/27)
* prévenir d'une nouvelle version et mettre l'appli à jour ([163d9ab](https://github.com/bibulle/todos/commit/163d9abf14762f3cdfdd67993038024ab4ae56b5))
* prévenir d'une nouvelle version et mettre l'appli à jour ([cd218ec](https://github.com/bibulle/todos/commit/cd218ec09e29251ab557e3a9c29030fb040918f0)), closes [#43](https://github.com/bibulle/todos/issues/43)
* rappels d'échéance par notification Web Push ([0a7c307](https://github.com/bibulle/todos/commit/0a7c3074a887c7b3375fe389c3064467a551cdea))
* rappels d'échéance par notification Web Push ([36799ee](https://github.com/bibulle/todos/commit/36799eed84b0d505feb51fd32ba53b77a9761f40)), closes [#30](https://github.com/bibulle/todos/issues/30)
* rendu Markdown des notes ([021aedb](https://github.com/bibulle/todos/commit/021aedb17ecb0ea81460a9edc3d0dfeeb9d03819))
* rendu Markdown des notes ([c67c672](https://github.com/bibulle/todos/commit/c67c672bb9d648c18dbb05ba7ca165f46910a1ca)), closes [#28](https://github.com/bibulle/todos/issues/28)


### Bug Fixes

* booléens stricts pour done et archived dans l'API ([2d5f0b2](https://github.com/bibulle/todos/commit/2d5f0b20dc402132b68789ee9553237b9485602b))
* booléens stricts pour done et archived dans l'API ([6762c2c](https://github.com/bibulle/todos/commit/6762c2c5a2a663be40e0c07795bbcf248334efe2)), closes [#21](https://github.com/bibulle/todos/issues/21)

## [1.4.0](https://github.com/bibulle/todos/compare/todos-v1.3.0...todos-v1.4.0) (2026-12-02)


### Features

* épingler une tâche en tête de son module ([0eadbdc](https://github.com/bibulle/todos/commit/0eadbdc0df1bf37afda95dfcd941eab96d7387b3))
* épingler une tâche en tête de son module ([25d8223](https://github.com/bibulle/todos/commit/25d8223e92a3ed7e17c1cfbcda0e2de22a9f67a1)), closes [#25](https://github.com/bibulle/todos/issues/25)
* **mcp:** outils move_task et reorder_modules ([a61e12a](https://github.com/bibulle/todos/commit/a61e12a4f882e96eee75bd6d25b94d99fef632a0))
* panneau « À faire bientôt » (retards et 7 prochains jours) ([bef785f](https://github.com/bibulle/todos/commit/bef785fb4e0f294c81ddd02fb6eaed7802054d9e))
* panneau « À faire bientôt » (retards et 7 prochains jours) ([7563c66](https://github.com/bibulle/todos/commit/7563c667f6eaa0e8439355ea5fe236c0260b5fa7)), closes [#26](https://github.com/bibulle/todos/issues/26)
* réordonner tâches et modules par glisser-déposer ([ba75162](https://github.com/bibulle/todos/commit/ba751623fd05577fe5422a326720095fecdf3aa1))
* réordonner tâches et modules par glisser-déposer ([5b7ff76](https://github.com/bibulle/todos/commit/5b7ff761a0b989c992735ee4d4ac4d0e391149fe)), closes [#24](https://github.com/bibulle/todos/issues/24)
* sous-tâches / checklist dans une tâche ([0f31de4](https://github.com/bibulle/todos/commit/0f31de4aef2682de9c4cdb8a83bbd382348f46f6))
* sous-tâches / checklist dans une tâche ([f03e246](https://github.com/bibulle/todos/commit/f03e24699d705a860752f561e23df52f888481db)), closes [#23](https://github.com/bibulle/todos/issues/23)


### Bug Fixes

* limiter les tentatives de connexion (429 après trop d'échecs) ([b21f94f](https://github.com/bibulle/todos/commit/b21f94f83a9dc91bbb09cb722de3fbc0f133a0be))
* limiter les tentatives de connexion (429 après trop d'échecs) ([eaf8c13](https://github.com/bibulle/todos/commit/eaf8c13a3bb0c61ca1afa91202e99f959642f727)), closes [#20](https://github.com/bibulle/todos/issues/20)

## [1.3.0](https://github.com/bibulle/todos/compare/todos-v1.2.1...todos-v1.3.0) (2026-12-02)


### Features

* stockage MongoDB optionnel (MONGO_URL), SQLite par défaut ([c5691b1](https://github.com/bibulle/todos/commit/c5691b1031c0c9137ed30d9a9507f449419bb590))
* stockage MongoDB optionnel (MONGO_URL), SQLite par défaut ([9101d53](https://github.com/bibulle/todos/commit/9101d534b0b36334b3d0c72829992e06e458021d)), closes [#7](https://github.com/bibulle/todos/issues/7)

## [1.2.1](https://github.com/bibulle/todos/compare/todos-v1.2.0...todos-v1.2.1) (2026-12-01)


### Bug Fixes

* aligner la ligne « Nouvelle tâche » en bas de chaque panneau ([fc48ddb](https://github.com/bibulle/todos/commit/fc48ddba4d510d46f00254b9d4c9acae91c68bbe))
* aligner la ligne « Nouvelle tâche » en bas de chaque panneau ([fb433e2](https://github.com/bibulle/todos/commit/fb433e222ad53cb9f2aaa56178cfad4c2cadefe5)), closes [#10](https://github.com/bibulle/todos/issues/10)

## [1.2.0](https://github.com/bibulle/todos/compare/todos-v1.1.0...todos-v1.2.0) (2026-12-01)


### Features

* icônes Material Icons pour les modules ([963beda](https://github.com/bibulle/todos/commit/963beda79334481a215265f55e28615729852e13))
* icônes Material Icons pour les modules ([46e3341](https://github.com/bibulle/todos/commit/46e334185c82060963e989cc2ee01da67b57a49a))

## [1.1.0](https://github.com/bibulle/todos/compare/todos-v1.0.0...todos-v1.1.0) (2026-12-01)


### Features

* passage à Angular + Node.js et retour du look de l'ancien dashboard ([f9c47c9](https://github.com/bibulle/todos/commit/f9c47c9afa3e5c7d33e12553773cac4c5fdbbf4a))
* passage à Angular + Node.js et retour du look de l'ancien dashboard ([ff67ad4](https://github.com/bibulle/todos/commit/ff67ad45cef09731c49656dbdae685a3492f07e9))

## 1.0.0 (2026-12-01)


### Features

* première version - tâches par module, PWA et serveur MCP ([6e3ea1b](https://github.com/bibulle/todos/commit/6e3ea1b55678f67d4e4f41b6efd845c308f744af))
* première version - tâches par module, PWA et serveur MCP ([2493518](https://github.com/bibulle/todos/commit/24935181224d018a7bf082658a6f4ef2d04f2b35))
