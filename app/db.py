"""Couche de données SQLite : modules et tâches."""

from __future__ import annotations

import datetime as dt
import os
import sqlite3
import threading
import unicodedata

DB_PATH = os.environ.get("DB_PATH", "/data/todos.db")
# WAL est incompatible avec NFS : journal classique par défaut.
JOURNAL_MODE = os.environ.get("SQLITE_JOURNAL_MODE", "DELETE")

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS modules (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon        TEXT NOT NULL DEFAULT '📁',
    color       TEXT NOT NULL DEFAULT '#0f766e',
    position    INTEGER NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS modules_name ON modules(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    module_id   INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT '',
    due_date    TEXT,
    done        INTEGER NOT NULL DEFAULT 0,
    done_at     TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_module ON tasks(module_id, done);
"""

MAX_NAME = 60
MAX_TITLE = 300
MAX_NOTES = 20000


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def conn() -> sqlite3.Connection:
    c = getattr(_local, "c", None)
    if c is None:
        os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)
        c = sqlite3.connect(DB_PATH)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys = ON")
        c.execute(f"PRAGMA journal_mode = {JOURNAL_MODE}")
        c.execute("PRAGMA busy_timeout = 5000")
        _local.c = c
    return c


def init() -> None:
    c = conn()
    c.executescript(SCHEMA)
    c.commit()


def _norm(s: str) -> str:
    """Minuscule et sans accents, pour retrouver un module par son nom."""
    s = unicodedata.normalize("NFKD", s.strip().strip("[]").strip())
    return "".join(ch for ch in s if not unicodedata.combining(ch)).casefold()


def _clean(value: str | None, field: str, max_len: int, required: bool = False) -> str:
    value = (value or "").strip()
    if required and not value:
        raise ValueError(f"Le champ « {field} » est obligatoire.")
    if len(value) > max_len:
        raise ValueError(f"Le champ « {field} » dépasse {max_len} caractères.")
    return value


def _check_date(value: str | None) -> str | None:
    if value in (None, ""):
        return None
    try:
        return dt.date.fromisoformat(value).isoformat()
    except ValueError:
        raise ValueError("La date doit être au format AAAA-MM-JJ.") from None


# ───────────────────────── Modules ─────────────────────────

def _module_row(r: sqlite3.Row) -> dict:
    d = dict(r)
    d["archived"] = bool(d["archived"])
    return d


def list_modules(include_archived: bool = False) -> list[dict]:
    sql = """
        SELECT m.*,
               COALESCE(SUM(CASE WHEN t.done = 0 THEN 1 END), 0) AS open_count,
               COALESCE(SUM(CASE WHEN t.done = 1 THEN 1 END), 0) AS done_count
        FROM modules m LEFT JOIN tasks t ON t.module_id = m.id
        {where}
        GROUP BY m.id ORDER BY m.archived, m.position, m.name COLLATE NOCASE
    """.format(where="" if include_archived else "WHERE m.archived = 0")
    return [_module_row(r) for r in conn().execute(sql)]


def get_module(module_id: int) -> dict:
    r = conn().execute("SELECT * FROM modules WHERE id = ?", (module_id,)).fetchone()
    if r is None:
        raise LookupError(f"Module {module_id} introuvable.")
    return _module_row(r)


def find_module(ref: str | int) -> dict:
    """Retrouve un module par son id ou son nom (casse et accents ignorés)."""
    if isinstance(ref, int) or (isinstance(ref, str) and ref.strip().isdigit()):
        return get_module(int(ref))
    target = _norm(str(ref))
    for r in conn().execute("SELECT * FROM modules"):
        if _norm(r["name"]) == target:
            return _module_row(r)
    names = ", ".join(m["name"] for m in list_modules())
    raise LookupError(f"Module « {ref} » introuvable. Modules existants : {names or 'aucun'}.")


def create_module(name: str, description: str = "", icon: str = "📁", color: str = "#0f766e") -> dict:
    name = _clean(name, "nom", MAX_NAME, required=True)
    c = conn()
    for r in c.execute("SELECT name FROM modules"):
        if _norm(r["name"]) == _norm(name):
            raise ValueError(f"Un module « {r['name']} » existe déjà.")
    pos = c.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM modules").fetchone()[0]
    with c:
        cur = c.execute(
            "INSERT INTO modules (name, description, icon, color, position, created_at) VALUES (?,?,?,?,?,?)",
            (name, _clean(description, "description", 500), _clean(icon, "icône", 16) or "📁",
             _clean(color, "couleur", 16) or "#0f766e", pos, now()),
        )
    return get_module(cur.lastrowid)


def update_module(module_id: int, **fields) -> dict:
    get_module(module_id)
    updates: dict = {}
    if fields.get("name") is not None:
        name = _clean(fields["name"], "nom", MAX_NAME, required=True)
        for r in conn().execute("SELECT id, name FROM modules WHERE id != ?", (module_id,)):
            if _norm(r["name"]) == _norm(name):
                raise ValueError(f"Un module « {r['name']} » existe déjà.")
        updates["name"] = name
    if fields.get("description") is not None:
        updates["description"] = _clean(fields["description"], "description", 500)
    if fields.get("icon") is not None:
        updates["icon"] = _clean(fields["icon"], "icône", 16) or "📁"
    if fields.get("color") is not None:
        updates["color"] = _clean(fields["color"], "couleur", 16) or "#0f766e"
    if fields.get("archived") is not None:
        updates["archived"] = 1 if fields["archived"] else 0
    if fields.get("position") is not None:
        updates["position"] = int(fields["position"])
    if updates:
        sets = ", ".join(f"{k} = ?" for k in updates)
        c = conn()
        with c:
            c.execute(f"UPDATE modules SET {sets} WHERE id = ?", (*updates.values(), module_id))
    return get_module(module_id)


def delete_module(module_id: int) -> dict:
    m = get_module(module_id)
    c = conn()
    with c:
        c.execute("DELETE FROM modules WHERE id = ?", (module_id,))
    return m


# ───────────────────────── Tâches ─────────────────────────

_TASK_SELECT = """
    SELECT t.*, m.name AS module_name, m.icon AS module_icon
    FROM tasks t JOIN modules m ON m.id = t.module_id
"""


def _task_row(r: sqlite3.Row) -> dict:
    d = dict(r)
    d["done"] = bool(d["done"])
    return d


def get_task(task_id: int) -> dict:
    r = conn().execute(_TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if r is None:
        raise LookupError(f"Tâche {task_id} introuvable.")
    return _task_row(r)


def list_tasks(module_id: int | None = None, status: str = "open", query: str | None = None,
               limit: int = 500) -> list[dict]:
    where, params = [], []
    if module_id is not None:
        where.append("t.module_id = ?")
        params.append(module_id)
    if status == "open":
        where.append("t.done = 0")
    elif status == "done":
        where.append("t.done = 1")
    elif status != "all":
        raise ValueError("status doit valoir open, done ou all.")
    if query:
        where.append("(t.title LIKE ? OR t.notes LIKE ?)")
        params += [f"%{query}%", f"%{query}%"]
    sql = _TASK_SELECT
    if where:
        sql += " WHERE " + " AND ".join(where)
    if status == "done":
        sql += " ORDER BY t.done_at DESC"
    else:
        sql += " ORDER BY t.done, (t.due_date IS NULL), t.due_date, t.created_at"
    sql += " LIMIT ?"
    params.append(max(1, min(int(limit), 2000)))
    return [_task_row(r) for r in conn().execute(sql, params)]


def create_task(module_id: int, title: str, notes: str = "", due_date: str | None = None) -> dict:
    get_module(module_id)
    ts = now()
    c = conn()
    with c:
        cur = c.execute(
            "INSERT INTO tasks (module_id, title, notes, due_date, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            (module_id, _clean(title, "titre", MAX_TITLE, required=True), _clean(notes, "notes", MAX_NOTES),
             _check_date(due_date), ts, ts),
        )
    return get_task(cur.lastrowid)


def update_task(task_id: int, **fields) -> dict:
    current = get_task(task_id)
    updates: dict = {}
    if fields.get("title") is not None:
        updates["title"] = _clean(fields["title"], "titre", MAX_TITLE, required=True)
    if fields.get("notes") is not None:
        updates["notes"] = _clean(fields["notes"], "notes", MAX_NOTES)
    if "due_date" in fields and fields["due_date"] is not ...:
        updates["due_date"] = _check_date(fields["due_date"])
    if fields.get("module_id") is not None:
        updates["module_id"] = get_module(int(fields["module_id"]))["id"]
    if fields.get("done") is not None and bool(fields["done"]) != current["done"]:
        updates["done"] = 1 if fields["done"] else 0
        updates["done_at"] = now() if fields["done"] else None
    if updates:
        updates["updated_at"] = now()
        sets = ", ".join(f"{k} = ?" for k in updates)
        c = conn()
        with c:
            c.execute(f"UPDATE tasks SET {sets} WHERE id = ?", (*updates.values(), task_id))
    return get_task(task_id)


def delete_task(task_id: int) -> dict:
    t = get_task(task_id)
    c = conn()
    with c:
        c.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    return t
