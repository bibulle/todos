// Couche de données SQLite : modules et tâches.
// Schéma identique à la version Python : une base existante est reprise telle quelle.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export class NotFoundError extends Error {}
export class ValidationError extends Error {}

const SCHEMA = `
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

CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint    TEXT PRIMARY KEY,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    filename    TEXT NOT NULL,
    mime        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    data        BLOB NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_task ON attachments(task_id);
`;

export const MAX_NAME = 60;
export const MAX_TITLE = 300;
export const MAX_NOTES = 20000;
/** Un emoji, ou un nom d'icône Material (ex. « electrical_services »). */
export const MAX_ICON = 40;
export const DEFAULT_ICON = '📁';
export const DEFAULT_COLOR = '#0f766e';

export interface Module {
  id: number;
  name: string;
  description: string;
  icon: string;
  color: string;
  position: number;
  archived: boolean;
  created_at: string;
  open_count?: number;
  done_count?: number;
}

export interface Task {
  id: number;
  module_id: number;
  title: string;
  notes: string;
  due_date: string | null;
  done: boolean;
  done_at: string | null;
  /** Ordre manuel dans le module (glisser-déposer) ; 0 = pas encore placée (avant les tâches placées) */
  position: number;
  /** Sous-tâches / étapes à cocher */
  checklist: ChecklistItem[];
  /** Épinglée : affichée en tête de son module */
  pinned: boolean;
  created_at: string;
  updated_at: string;
  module_name: string;
  module_icon: string;
}

export type TaskStatus = 'open' | 'done' | 'all';

/** Abonnement Web Push tel que renvoyé par PushSubscription.toJSON() dans le navigateur. */
export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Valide un abonnement reçu du navigateur. */
export function cleanPushSubscription(value: unknown): PushSubscriptionData {
  const v = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof v?.endpoint === 'string' ? v.endpoint : '';
  if (!/^https:\/\/\S+$/.test(endpoint) || endpoint.length > 1000) throw new ValidationError('Abonnement : « endpoint » https attendu.');
  const p256dh = typeof v?.keys?.p256dh === 'string' ? v.keys.p256dh : '';
  const auth = typeof v?.keys?.auth === 'string' ? v.keys.auth : '';
  if (!p256dh || !auth || p256dh.length > 200 || auth.length > 100) throw new ValidationError('Abonnement : clés p256dh et auth attendues.');
  return { endpoint, keys: { p256dh, auth } };
}

export interface ChecklistItem {
  text: string;
  done: boolean;
}

export const MAX_CHECKLIST_ITEMS = 50;
export const MAX_CHECKLIST_TEXT = 200;

export interface ListOptions {
  /** Seulement les tâches ayant une échéance au plus tard ce jour (AAAA-MM-JJ, inclus) */
  dueBefore?: string | null;
}

export interface ModuleFields {
  name?: string | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  archived?: boolean | null;
  position?: number | null;
}

export interface TaskFields {
  title?: string | null;
  notes?: string | null;
  /** undefined = inchangé, null ou '' = retirer l'échéance */
  due_date?: string | null;
  module_id?: number | null;
  done?: boolean | null;
  /** Remplace toute la liste */
  checklist?: unknown;
  pinned?: boolean | null;
}

/** Valide une checklist reçue (API, MCP, import) : [{ text, done }], textes non vides, 50 étapes max. */
export function cleanChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) throw new ValidationError('La checklist doit être une liste d’étapes.');
  if (value.length > MAX_CHECKLIST_ITEMS) throw new ValidationError(`La checklist est limitée à ${MAX_CHECKLIST_ITEMS} étapes.`);
  return value.map((item) => {
    const o = typeof item === 'string' ? { text: item, done: false } : (item as Record<string, unknown>);
    if (!o || typeof o !== 'object') throw new ValidationError('Étape de checklist invalide.');
    const done = o.done ?? false;
    if (typeof done !== 'boolean') throw new ValidationError('« done » d’une étape doit valoir true ou false.');
    return { text: clean(o.text, 'étape', MAX_CHECKLIST_TEXT, true), done };
  });
}

/** Lit la checklist stockée (JSON côté SQLite), tolérante aux valeurs anciennes ou absentes. */
export function parseChecklist(raw: unknown): ChecklistItem[] {
  if (Array.isArray(raw)) return raw as ChecklistItem[];
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Booléen strict : true/false, 1/0, "true"/"false", "1"/"0" ; sinon erreur de validation. */
export function toBool(value: unknown, field: string): boolean {
  if (value === true || value === 1 || value === 'true' || value === '1') return true;
  if (value === false || value === 0 || value === 'false' || value === '0') return false;
  throw new ValidationError(`Le champ « ${field} » doit valoir true ou false.`);
}

/** Liste d'ids d'un réordonnancement : entiers distincts, au moins un. */
export function cleanIds(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length) throw new ValidationError('« ids » doit être une liste non vide d’identifiants.');
  const ids = value.map(Number);
  if (ids.some((n) => !Number.isInteger(n))) throw new ValidationError('« ids » ne doit contenir que des identifiants.');
  if (new Set(ids).size !== ids.length) throw new ValidationError('« ids » contient des doublons.');
  return ids;
}

/** Horodatage ISO 8601 UTC à la seconde, au même format que la version Python. */
// ───────────────────────── Pièces jointes (#27) ─────────────────────────

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_TASK = 20;
/** Types acceptés : images (affichées en miniature) et PDF. */
export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf'];

export interface Attachment {
  id: number;
  task_id: number;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
}

/** Valide nom, type et taille d'une pièce jointe. */
export function cleanAttachment(filename: unknown, mime: unknown, data: Buffer): { filename: string; mime: string } {
  const m = String(mime ?? '').split(';')[0].trim().toLowerCase();
  if (!ATTACHMENT_TYPES.includes(m)) throw new ValidationError('Pièce jointe : seules les images et les PDF sont acceptés.');
  if (!data.length) throw new ValidationError('Pièce jointe vide.');
  if (data.length > MAX_ATTACHMENT_BYTES) throw new ValidationError(`Pièce jointe trop lourde (${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo max).`);
  // eslint-disable-next-line no-control-regex
  const name = String(filename ?? '').replace(/[\x00-\x1f/\\]/g, '').trim().slice(0, 120) || 'photo';
  return { filename: name, mime: m };
}

export function now(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

/** Minuscule et sans accents, pour retrouver un module par son nom. */
export function norm(s: string): string {
  return s
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .trim()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

export function clean(value: unknown, field: string, maxLen: number, required = false): string {
  const v = value == null ? '' : String(value).trim();
  if (required && !v) throw new ValidationError(`Le champ « ${field} » est obligatoire.`);
  if ([...v].length > maxLen) throw new ValidationError(`Le champ « ${field} » dépasse ${maxLen} caractères.`);
  return v;
}

export function checkDate(value: unknown): string | null {
  if (value == null || value === '') return null;
  const s = String(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]) return s;
  }
  throw new ValidationError('La date doit être au format AAAA-MM-JJ.');
}

export type Row = Record<string, SQLInputValue>;

function moduleRow(r: Row): Module {
  const m = { ...r } as unknown as Module;
  m.archived = Boolean(r.archived);
  return m;
}

function taskRow(r: Row): Task {
  const t = { ...r } as unknown as Task;
  t.done = Boolean(r.done);
  t.checklist = parseChecklist(r.checklist);
  t.pinned = Boolean(r.pinned);
  return t;
}

const TASK_SELECT = `
    SELECT t.*, m.name AS module_name, m.icon AS module_icon
    FROM tasks t JOIN modules m ON m.id = t.module_id
`;

type Awaitable<T> = T | Promise<T>;

/** Stockage des modules et tâches : SQLite (Db, par défaut) ou MongoDB (MongoStore). */
export interface Store {
  readonly kind: 'sqlite' | 'mongo';
  listModules(includeArchived?: boolean): Awaitable<Module[]>;
  getModule(id: number): Awaitable<Module>;
  findModule(ref: string | number): Awaitable<Module>;
  createModule(name: unknown, description?: unknown, icon?: unknown, color?: unknown): Awaitable<Module>;
  updateModule(id: number, fields: ModuleFields): Awaitable<Module>;
  deleteModule(id: number): Awaitable<Module>;
  getTask(id: number): Awaitable<Task>;
  listTasks(moduleId?: number | null, status?: string, query?: string | null, limit?: number, opts?: ListOptions): Awaitable<Task[]>;
  createTask(moduleId: number, title: unknown, notes?: unknown, dueDate?: unknown): Awaitable<Task>;
  updateTask(id: number, fields: TaskFields): Awaitable<Task>;
  deleteTask(id: number): Awaitable<Task>;
  /** Pièces jointes (#27) ; supprimées avec leur tâche (et leur module). */
  addAttachment(taskId: number, filename: unknown, mime: unknown, data: Buffer): Awaitable<Attachment>;
  listAttachments(taskId: number): Awaitable<Attachment[]>;
  getAttachment(id: number): Awaitable<Attachment & { data: Buffer }>;
  deleteAttachment(id: number): Awaitable<Attachment>;
  /** Range les tâches `ids` du module dans cet ordre (positions 1..n). */
  reorderTasks(moduleId: number, ids: unknown): Awaitable<Task[]>;
  /** Range les modules `ids` dans cet ordre (positions 1..n). */
  reorderModules(ids: unknown): Awaitable<Module[]>;
  /** Abonnements Web Push des appareils (rappels d'échéance, #30). */
  savePushSubscription(sub: unknown): Awaitable<PushSubscriptionData>;
  deletePushSubscription(endpoint: string): Awaitable<void>;
  listPushSubscriptions(): Awaitable<PushSubscriptionData[]>;
  ping(): Awaitable<void>;
  close(): Awaitable<void>;
}

export class Db implements Store {
  readonly kind = 'sqlite' as const;
  readonly sql: DatabaseSync;

  constructor(path: string, journalMode = 'DELETE') {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.sql = new DatabaseSync(path);
    this.sql.exec('PRAGMA foreign_keys = ON');
    // WAL est incompatible avec NFS : journal classique par défaut.
    if (!/^[A-Za-z]+$/.test(journalMode)) throw new Error(`SQLITE_JOURNAL_MODE invalide : ${journalMode}`);
    this.sql.exec(`PRAGMA journal_mode = ${journalMode}`);
    this.sql.exec('PRAGMA busy_timeout = 5000');
    this.sql.exec(SCHEMA);
    this.migrate();
  }

  /** Colonnes ajoutées après coup : ajoutées aux bases existantes au démarrage. */
  private migrate(): void {
    const cols = (this.sql.prepare('PRAGMA table_info(tasks)').all() as Row[]).map((c) => String(c.name));
    if (!cols.includes('position')) this.sql.exec('ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('checklist')) this.sql.exec("ALTER TABLE tasks ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]'");
    if (!cols.includes('pinned')) this.sql.exec('ALTER TABLE tasks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }

  close(): void {
    if (this.sql.isOpen) this.sql.close();
  }

  ping(): void {
    this.sql.prepare('SELECT 1').get();
  }

  /** Lignes brutes, pour l'import vers MongoDB. */
  dump(): { modules: Row[]; tasks: Row[] } {
    return {
      modules: this.sql.prepare('SELECT * FROM modules ORDER BY id').all() as Row[],
      tasks: this.sql.prepare('SELECT * FROM tasks ORDER BY id').all() as Row[],
    };
  }

  private tx<T>(fn: () => T): T {
    this.sql.exec('BEGIN');
    try {
      const r = fn();
      this.sql.exec('COMMIT');
      return r;
    } catch (e) {
      this.sql.exec('ROLLBACK');
      throw e;
    }
  }

  // ───────────────────────── Modules ─────────────────────────

  listModules(includeArchived = false): Module[] {
    const sql = `
      SELECT m.*,
             COALESCE(SUM(CASE WHEN t.done = 0 THEN 1 END), 0) AS open_count,
             COALESCE(SUM(CASE WHEN t.done = 1 THEN 1 END), 0) AS done_count
      FROM modules m LEFT JOIN tasks t ON t.module_id = m.id
      ${includeArchived ? '' : 'WHERE m.archived = 0'}
      GROUP BY m.id ORDER BY m.archived, m.position, m.name COLLATE NOCASE`;
    return (this.sql.prepare(sql).all() as Row[]).map(moduleRow);
  }

  getModule(id: number): Module {
    const r = this.sql.prepare('SELECT * FROM modules WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new NotFoundError(`Module ${id} introuvable.`);
    return moduleRow(r);
  }

  /** Retrouve un module par son id ou son nom (casse et accents ignorés). */
  findModule(ref: string | number): Module {
    if (typeof ref === 'number' || /^\s*\d+\s*$/.test(ref)) return this.getModule(Number(ref));
    const target = norm(ref);
    for (const r of this.sql.prepare('SELECT * FROM modules').all() as Row[]) {
      if (norm(String(r.name)) === target) return moduleRow(r);
    }
    const names = this.listModules().map((m) => m.name).join(', ');
    throw new NotFoundError(`Module « ${ref} » introuvable. Modules existants : ${names || 'aucun'}.`);
  }

  private assertUniqueName(name: string, exceptId?: number): void {
    for (const r of this.sql.prepare('SELECT id, name FROM modules').all() as Row[]) {
      if (r.id !== exceptId && norm(String(r.name)) === norm(name)) {
        throw new ValidationError(`Un module « ${r.name} » existe déjà.`);
      }
    }
  }

  createModule(name: unknown, description: unknown = '', icon: unknown = DEFAULT_ICON, color: unknown = DEFAULT_COLOR): Module {
    const n = clean(name, 'nom', MAX_NAME, true);
    this.assertUniqueName(n);
    const pos = (this.sql.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM modules').get() as Row).p;
    const res = this.sql
      .prepare('INSERT INTO modules (name, description, icon, color, position, created_at) VALUES (?,?,?,?,?,?)')
      .run(
        n,
        clean(description, 'description', 500),
        clean(icon, 'icône', MAX_ICON) || DEFAULT_ICON,
        clean(color, 'couleur', 16) || DEFAULT_COLOR,
        pos,
        now(),
      );
    return this.getModule(Number(res.lastInsertRowid));
  }

  updateModule(id: number, fields: ModuleFields): Module {
    this.getModule(id);
    const u: Record<string, SQLInputValue> = {};
    if (fields.name != null) {
      const n = clean(fields.name, 'nom', MAX_NAME, true);
      this.assertUniqueName(n, id);
      u.name = n;
    }
    if (fields.description != null) u.description = clean(fields.description, 'description', 500);
    if (fields.icon != null) u.icon = clean(fields.icon, 'icône', MAX_ICON) || DEFAULT_ICON;
    if (fields.color != null) u.color = clean(fields.color, 'couleur', 16) || DEFAULT_COLOR;
    if (fields.archived != null) u.archived = toBool(fields.archived, 'archivé') ? 1 : 0;
    if (fields.position != null) {
      const p = Number(fields.position);
      if (!Number.isInteger(p)) throw new ValidationError('La position doit être un entier.');
      u.position = p;
    }
    this.applyUpdate('modules', id, u);
    return this.getModule(id);
  }

  deleteModule(id: number): Module {
    const m = this.getModule(id);
    this.tx(() => this.sql.prepare('DELETE FROM modules WHERE id = ?').run(id));
    return m;
  }

  // ───────────────────────── Tâches ─────────────────────────

  getTask(id: number): Task {
    const r = this.sql.prepare(TASK_SELECT + ' WHERE t.id = ?').get(id) as Row | undefined;
    if (!r) throw new NotFoundError(`Tâche ${id} introuvable.`);
    return taskRow(r);
  }

  listTasks(moduleId: number | null = null, status: string = 'open', query: string | null = null, limit = 500, opts: ListOptions = {}): Task[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (moduleId != null) {
      where.push('t.module_id = ?');
      params.push(moduleId);
    }
    if (status === 'open') where.push('t.done = 0');
    else if (status === 'done') where.push('t.done = 1');
    else if (status !== 'all') throw new ValidationError('status doit valoir open, done ou all.');
    if (query) {
      where.push('(t.title LIKE ? OR t.notes LIKE ?)');
      params.push(`%${query}%`, `%${query}%`);
    }
    const dueBefore = opts.dueBefore ? checkDate(opts.dueBefore) : null;
    if (dueBefore) {
      where.push('t.due_date IS NOT NULL AND t.due_date <= ?');
      params.push(dueBefore);
    }
    let sql = TASK_SELECT;
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql +=
      status === 'done'
        ? ' ORDER BY t.done_at DESC'
        : ' ORDER BY t.done, t.pinned DESC, t.position, (t.due_date IS NULL), t.due_date, t.created_at';
    sql += ' LIMIT ?';
    const lim = Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 500;
    params.push(Math.max(1, Math.min(lim, 2000)));
    return (this.sql.prepare(sql).all(...params) as Row[]).map(taskRow);
  }

  createTask(moduleId: number, title: unknown, notes: unknown = '', dueDate: unknown = null): Task {
    this.getModule(moduleId);
    const ts = now();
    const res = this.sql
      .prepare('INSERT INTO tasks (module_id, title, notes, due_date, created_at, updated_at) VALUES (?,?,?,?,?,?)')
      .run(
        moduleId,
        clean(title, 'titre', MAX_TITLE, true),
        clean(notes, 'notes', MAX_NOTES),
        checkDate(dueDate),
        ts,
        ts,
      );
    return this.getTask(Number(res.lastInsertRowid));
  }

  updateTask(id: number, fields: TaskFields): Task {
    const current = this.getTask(id);
    const u: Record<string, SQLInputValue> = {};
    if (fields.title != null) u.title = clean(fields.title, 'titre', MAX_TITLE, true);
    if (fields.notes != null) u.notes = clean(fields.notes, 'notes', MAX_NOTES);
    if (fields.due_date !== undefined) u.due_date = checkDate(fields.due_date);
    if (fields.module_id != null) u.module_id = this.getModule(Number(fields.module_id)).id;
    const done = fields.done != null ? toBool(fields.done, 'terminée') : null;
    if (done != null && done !== current.done) {
      u.done = done ? 1 : 0;
      u.done_at = done ? now() : null;
    }
    if (fields.checklist !== undefined) u.checklist = JSON.stringify(cleanChecklist(fields.checklist ?? []));
    if (fields.pinned != null) u.pinned = toBool(fields.pinned, 'épinglée') ? 1 : 0;
    if (Object.keys(u).length) {
      u.updated_at = now();
      this.applyUpdate('tasks', id, u);
    }
    return this.getTask(id);
  }

  reorderTasks(moduleId: number, ids: unknown): Task[] {
    this.getModule(moduleId);
    const list = cleanIds(ids);
    const owned = new Set(
      (this.sql.prepare('SELECT id FROM tasks WHERE module_id = ?').all(moduleId) as Row[]).map((r) => Number(r.id)),
    );
    const foreign = list.find((id) => !owned.has(id));
    if (foreign !== undefined) throw new ValidationError(`La tâche ${foreign} n'appartient pas à ce module.`);
    this.tx(() => {
      const st = this.sql.prepare('UPDATE tasks SET position = ? WHERE id = ?');
      list.forEach((id, i) => st.run(i + 1, id));
    });
    return this.listTasks(moduleId, 'open', null, 2000);
  }

  savePushSubscription(sub: unknown): PushSubscriptionData {
    const s = cleanPushSubscription(sub);
    this.sql
      .prepare(
        'INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?,?,?,?) ' +
          'ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth',
      )
      .run(s.endpoint, s.keys.p256dh, s.keys.auth, now());
    return s;
  }

  deletePushSubscription(endpoint: string): void {
    this.sql.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint));
  }

  listPushSubscriptions(): PushSubscriptionData[] {
    return (this.sql.prepare('SELECT * FROM push_subscriptions ORDER BY created_at').all() as Row[]).map((r) => ({
      endpoint: String(r.endpoint),
      keys: { p256dh: String(r.p256dh), auth: String(r.auth) },
    }));
  }

  reorderModules(ids: unknown): Module[] {
    const list = cleanIds(ids);
    for (const id of list) this.getModule(id);
    this.tx(() => {
      const st = this.sql.prepare('UPDATE modules SET position = ? WHERE id = ?');
      list.forEach((id, i) => st.run(i + 1, id));
    });
    return this.listModules(true);
  }

  deleteTask(id: number): Task {
    const t = this.getTask(id);
    this.sql.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    return t;
  }

  addAttachment(taskId: number, filename: unknown, mime: unknown, data: Buffer): Attachment {
    this.getTask(taskId);
    const a = cleanAttachment(filename, mime, data);
    const n = (this.sql.prepare('SELECT COUNT(*) AS n FROM attachments WHERE task_id = ?').get(taskId) as Row).n;
    if (Number(n) >= MAX_ATTACHMENTS_PER_TASK) throw new ValidationError(`${MAX_ATTACHMENTS_PER_TASK} pièces jointes max par tâche.`);
    const r = this.sql
      .prepare('INSERT INTO attachments (task_id, filename, mime, size, data, created_at) VALUES (?,?,?,?,?,?)')
      .run(taskId, a.filename, a.mime, data.length, data, now());
    return this.attachmentMeta(Number(r.lastInsertRowid));
  }

  listAttachments(taskId: number): Attachment[] {
    this.getTask(taskId);
    return (
      this.sql.prepare('SELECT id, task_id, filename, mime, size, created_at FROM attachments WHERE task_id = ? ORDER BY id').all(taskId) as Row[]
    ).map(attachmentRow);
  }

  getAttachment(id: number): Attachment & { data: Buffer } {
    const r = this.sql.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new NotFoundError(`Pièce jointe ${id} introuvable.`);
    return { ...attachmentRow(r), data: Buffer.from(r.data as Uint8Array) };
  }

  deleteAttachment(id: number): Attachment {
    const a = this.attachmentMeta(id);
    this.sql.prepare('DELETE FROM attachments WHERE id = ?').run(id);
    return a;
  }

  private attachmentMeta(id: number): Attachment {
    const r = this.sql.prepare('SELECT id, task_id, filename, mime, size, created_at FROM attachments WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new NotFoundError(`Pièce jointe ${id} introuvable.`);
    return attachmentRow(r);
  }

  private applyUpdate(table: 'modules' | 'tasks', id: number, u: Record<string, SQLInputValue>): void {
    const keys = Object.keys(u);
    if (!keys.length) return;
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    this.sql.prepare(`UPDATE ${table} SET ${sets} WHERE id = ?`).run(...keys.map((k) => u[k]), id);
  }
}

function attachmentRow(r: Row): Attachment {
  return {
    id: Number(r.id),
    task_id: Number(r.task_id),
    filename: String(r.filename),
    mime: String(r.mime),
    size: Number(r.size),
    created_at: String(r.created_at),
  };
}
