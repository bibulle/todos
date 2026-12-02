# Intégration Home Assistant

todos expose une petite API pour Home Assistant (HA) :

- des **capteurs** : tâches ouvertes, en retard, échéances proches (par module et au total) ;
- la **création de tâches** depuis une automatisation (« nettoyer le filtre » quand la pression monte, « changer la pile » quand un capteur est faible…).

## 1. Jeton d'API

Ajouter un jeton dédié (différent de `MCP_TOKEN`) dans le secret Kubernetes `todos-secret`, clé `API_TOKEN`, puis la variable dans le déploiement :

```yaml
            - name: API_TOKEN
              valueFrom:
                secretKeyRef:
                  name: todos-secret
                  key: API_TOKEN
            - name: TZ                 # « aujourd'hui » / « en retard » calculés à l'heure de Paris
              value: Europe/Paris
```

Côté HA, dans `secrets.yaml` :

```yaml
todos_api: "Bearer <la valeur de API_TOKEN>"
```

Le jeton s'envoie en `Authorization: Bearer …` (ou `X-API-Key: …`) et donne accès à toute l'API `/api/*`. Sans `API_TOKEN`, cet accès est désactivé.

## 2. Capteurs (`/api/stats`)

`GET /api/stats` renvoie :

```json
{
  "today": "2026-12-02",
  "totals": { "open": 8, "late": 1, "due_today": 0, "due_soon": 2, "modules": 4,
              "next_due": { "id": 3, "title": "Finir la barrière", "module": "Cabane", "due_date": "2026-11-20" } },
  "modules": [ { "id": 1, "name": "Électronique", "icon": "electrical_services",
                 "open": 2, "late": 0, "due_today": 0, "due_soon": 1 } ]
}
```

`late` = échéance dépassée, `due_soon` = échéance d'ici 7 jours (retards compris). Les modules archivés sont ignorés.

Dans `configuration.yaml` :

```yaml
rest:
  - resource: https://todos.bibulle.fr/api/stats
    headers:
      Authorization: !secret todos_api
    scan_interval: 300
    sensor:
      - name: "Tâches ouvertes"
        unique_id: todos_open
        icon: mdi:format-list-checks
        value_template: "{{ value_json.totals.open }}"
        json_attributes_path: "$.totals"
        json_attributes: [late, due_today, due_soon, next_due]
      - name: "Tâches en retard"
        unique_id: todos_late
        icon: mdi:calendar-alert
        value_template: "{{ value_json.totals.late }}"
      - name: "Tâches Cabane"
        unique_id: todos_cabane
        value_template: >
          {{ (value_json.modules | selectattr('name', 'eq', 'Cabane') | list | first).open | default(0) }}
```

## 3. Créer une tâche depuis une automatisation

```yaml
rest_command:
  todos_ajouter:
    url: https://todos.bibulle.fr/api/tasks
    method: POST
    headers:
      Authorization: !secret todos_api
    content_type: "application/json"
    payload: >
      {"module": {{ module | tojson }}, "title": {{ titre | tojson }},
       "notes": {{ (notes | default('')) | tojson }}, "due_date": {{ (echeance | default(none)) | tojson }}}
```

`module` est le **nom** du module (casse et accents ignorés) ; `module_id` marche aussi. Réponse 201 avec la tâche, ou 404 si le module n'existe pas (le message liste les modules existants).

Exemples d'automatisations :

```yaml
automation:
  - alias: "Piscine : filtre à nettoyer"
    trigger:
      - platform: numeric_state
        entity_id: sensor.piscine_pression_filtre
        above: 1.3
        for: "00:30:00"
    action:
      - service: rest_command.todos_ajouter
        data:
          module: "Piscine"
          titre: "Nettoyer le filtre à sable"
          notes: "Pression {{ states('sensor.piscine_pression_filtre') }} bar"
          echeance: "{{ now().date() + timedelta(days=2) }}"

  - alias: "Pile faible"
    trigger:
      - platform: numeric_state
        entity_id: sensor.capteur_portail_batterie
        below: 15
    action:
      - service: rest_command.todos_ajouter
        data:
          module: "Home Assistant"
          titre: "Changer la pile : {{ trigger.to_state.name }}"

  - alias: "Notifier les tâches en retard (chaque matin)"
    trigger:
      - platform: time
        at: "08:30:00"
    condition:
      - condition: numeric_state
        entity_id: sensor.taches_en_retard
        above: 0
    action:
      - service: notify.mobile_app_mon_telephone
        data:
          title: "Tâches en retard"
          message: "{{ states('sensor.taches_en_retard') }} tâche(s) en retard"
```

Pour éviter les doublons (une automatisation qui se redéclenche), il est possible de vérifier d'abord qu'une tâche du même titre n'est pas déjà ouverte : `GET /api/tasks?q=filtre&module_id=…`.
