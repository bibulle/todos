// Stockage MongoDB : même comportement que la couche SQLite (db.ts), ids numériques conservés.
import { existsSync } from 'node:fs';
import { type Collection, GridFSBucket, type Db as MongoDb, type Document, MongoClient, MongoServerError } from 'mongodb';
import {
  DEFAULT_COLOR,
  DEFAULT_ICON,
  Db,
  MAX_ICON,
  MAX_NAME,
  MAX_NOTES,
  MAX_TITLE,
  type Attachment,
  MAX_ATTACHMENTS_PER_TASK,
  cleanAttachment,
  type Module,
  type ChecklistItem,
  type ListOptions,
  type ModuleFields,
  type PushSubscriptionData,
  cleanPushSubscription,
  NotFoundError,
  type Store,
  type Task,
  type TaskFields,
  ValidationError,
  checkDate,
  clean,
  cleanIds,
  cleanChecklist,
  parseChecklist,
  toBool,
  norm,
  now,
} from './db.js';

interface ModuleDoc {
  _id: number;
  name: string;
  name_norm: string;
  description: string;
  icon: string;
  color: string;
  position: number;
  archived: boolean;
  created_at: string;
}

interface TaskDoc {
  _id: number;
  module_id: number;
  title: string;
  notes: string;
  due_date: string | null;
  done: boolean;
  done_at: string | null;
  /** absent sur les documents créés avant le glisser-déposer = 0 */
  position?: number;
  /** absent sur les documents créés avant les checklists = [] */
  checklist?: ChecklistItem[];
  /** absent sur les documents créés avant l'épinglage = false */
  pinned?: boolean;
  created_at: string;
  updated_at: string;
}

interface PushDoc {
  _id: string; // endpoint
  keys: { p256dh: string; auth: string };
  created_at: string;
}

interface CounterDoc {
  _id: string;
  seq: number;
}

function toModule(d: ModuleDoc): Module {
  const { _id, name_norm: _n, ...rest } = d;
  return { id: _id, ...rest };
}

function toTask(d: TaskDoc, m: Pick<ModuleDoc, 'name' | 'icon'>): Task {
  const { _id, ...rest } = d;
  return { id: _id, ...rest, pinned: Boolean(d.pinned), position: d.position ?? 0, checklist: d.checklist ?? [], module_name: m.name, module_icon: m.icon };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class MongoStore implements Store {
  readonly kind = 'mongo' as const;
  private readonly modules: Collection<ModuleDoc>;
  private readonly tasks: Collection<TaskDoc>;
  private readonly counters: Collection<CounterDoc>;
  private readonly push: Collection<PushDoc>;
  /** Pièces jointes (#27) dans GridFS (bucket « attachments »), id numérique, métadonnées task_id/mime. */
  private readonly files: GridFSBucket;

  private constructor(
    private readonly client: MongoClient,
    readonly db: MongoDb,
  ) {
    this.modules = db.collection<ModuleDoc>('modules');
    this.tasks = db.collection<TaskDoc>('tasks');
    this.counters = db.collection<CounterDoc>('counters');
    this.push = db.collection<PushDoc>('push_subscriptions');
    this.files = new GridFSBucket(db, { bucketName: 'attachments' });
  }

  /** Se connecte, crée les index. `dbName` par défaut : celui de l'URL, sinon « todos ». */
  static async connect(url: string, dbName?: string): Promise<MongoStore> {
    const client = new MongoClient(url, { serverSelectionTimeoutMS: 10_000, appName: 'todos' });
    await client.connect();
    const store = new MongoStore(client, client.db(dbName || undefined));
    await store.modules.createIndex({ name_norm: 1 }, { unique: true, name: 'modules_name' });
    await store.tasks.createIndex({ module_id: 1, done: 1 }, { name: 'tasks_module' });
    return store;
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  async ping(): Promise<void> {
    await this.db.command({ ping: 1 });
  }

  private async nextId(name: 'modules' | 'tasks' | 'attachments'): Promise<number> {
    const r = await this.counters.findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
    return r!.seq;
  }

  private async moduleDoc(id: number): Promise<ModuleDoc> {
    const d = await this.modules.findOne({ _id: id });
    if (!d) throw new NotFoundError(`Module ${id} introuvable.`);
    return d;
  }

  private async assertUniqueName(name: string, exceptId?: number): Promise<void> {
    const other = await this.modules.findOne({ name_norm: norm(name), ...(exceptId != null ? { _id: { $ne: exceptId } } : {}) });
    if (other) throw new ValidationError(`Un module « ${other.name} » existe déjà.`);
  }

  /** Doublon détecté par l'index unique (écritures concurrentes). */
  private duplicate(e: unknown, name: string): never {
    if (e instanceof MongoServerError && e.code === 11000) throw new ValidationError(`Un module « ${name} » existe déjà.`);
    throw e;
  }

  // ───────────────────────── Modules ─────────────────────────

  async listModules(includeArchived = false): Promise<Module[]> {
    const docs = await this.modules
      .find(includeArchived ? {} : { archived: false })
      .sort({ archived: 1, position: 1, name_norm: 1 })
      .toArray();
    const counts = new Map<number, { open: number; done: number }>();
    for await (const c of this.tasks.aggregate<{ _id: number; open: number; done: number }>([
      { $group: { _id: '$module_id', open: { $sum: { $cond: ['$done', 0, 1] } }, done: { $sum: { $cond: ['$done', 1, 0] } } } },
    ])) {
      counts.set(c._id, { open: c.open, done: c.done });
    }
    return docs.map((d) => ({ ...toModule(d), open_count: counts.get(d._id)?.open ?? 0, done_count: counts.get(d._id)?.done ?? 0 }));
  }

  async getModule(id: number): Promise<Module> {
    return toModule(await this.moduleDoc(id));
  }

  async findModule(ref: string | number): Promise<Module> {
    if (typeof ref === 'number' || /^\s*\d+\s*$/.test(ref)) return this.getModule(Number(ref));
    const d = await this.modules.findOne({ name_norm: norm(ref) });
    if (d) return toModule(d);
    const names = (await this.listModules()).map((m) => m.name).join(', ');
    throw new NotFoundError(`Module « ${ref} » introuvable. Modules existants : ${names || 'aucun'}.`);
  }

  async createModule(name: unknown, description: unknown = '', icon: unknown = DEFAULT_ICON, color: unknown = DEFAULT_COLOR): Promise<Module> {
    const n = clean(name, 'nom', MAX_NAME, true);
    await this.assertUniqueName(n);
    const last = await this.modules.find().sort({ position: -1 }).limit(1).next();
    const doc: ModuleDoc = {
      _id: await this.nextId('modules'),
      name: n,
      name_norm: norm(n),
      description: clean(description, 'description', 500),
      icon: clean(icon, 'icône', MAX_ICON) || DEFAULT_ICON,
      color: clean(color, 'couleur', 16) || DEFAULT_COLOR,
      position: (last?.position ?? 0) + 1,
      archived: false,
      created_at: now(),
    };
    await this.modules.insertOne(doc).catch((e) => this.duplicate(e, n));
    return toModule(doc);
  }

  async updateModule(id: number, fields: ModuleFields): Promise<Module> {
    await this.moduleDoc(id);
    const u: Partial<ModuleDoc> = {};
    if (fields.name != null) {
      const n = clean(fields.name, 'nom', MAX_NAME, true);
      await this.assertUniqueName(n, id);
      u.name = n;
      u.name_norm = norm(n);
    }
    if (fields.description != null) u.description = clean(fields.description, 'description', 500);
    if (fields.icon != null) u.icon = clean(fields.icon, 'icône', MAX_ICON) || DEFAULT_ICON;
    if (fields.color != null) u.color = clean(fields.color, 'couleur', 16) || DEFAULT_COLOR;
    if (fields.archived != null) u.archived = toBool(fields.archived, 'archivé');
    if (fields.position != null) {
      const p = Number(fields.position);
      if (!Number.isInteger(p)) throw new ValidationError('La position doit être un entier.');
      u.position = p;
    }
    if (Object.keys(u).length) await this.modules.updateOne({ _id: id }, { $set: u }).catch((e) => this.duplicate(e, String(u.name)));
    return this.getModule(id);
  }

  async deleteModule(id: number): Promise<Module> {
    const m = await this.getModule(id);
    await this.deleteAttachmentsOf((await this.tasks.find({ module_id: id }, { projection: { _id: 1 } }).toArray()).map((t) => t._id));
    await this.tasks.deleteMany({ module_id: id });
    await this.modules.deleteOne({ _id: id });
    return m;
  }

  // ───────────────────────── Tâches ─────────────────────────

  async getTask(id: number): Promise<Task> {
    const t = await this.tasks.findOne({ _id: id });
    if (!t) throw new NotFoundError(`Tâche ${id} introuvable.`);
    return toTask(t, await this.moduleDoc(t.module_id));
  }

  async listTasks(
    moduleId: number | null = null,
    status = 'open',
    query: string | null = null,
    limit = 500,
    opts: ListOptions = {},
  ): Promise<Task[]> {
    const match: Document = {};
    if (moduleId != null) match.module_id = moduleId;
    if (status === 'open') match.done = false;
    else if (status === 'done') match.done = true;
    else if (status !== 'all') throw new ValidationError('status doit valoir open, done ou all.');
    if (query) {
      const rx = { $regex: escapeRegex(query), $options: 'i' };
      match.$or = [{ title: rx }, { notes: rx }];
    }
    const dueBefore = opts.dueBefore ? checkDate(opts.dueBefore) : null;
    if (dueBefore) match.due_date = { $ne: null, $lte: dueBefore };
    const sort: Document =
      status === 'done' ? { done_at: -1, _id: 1 } : { done: 1, _pin: 1, _pos: 1, _nodue: 1, due_date: 1, created_at: 1, _id: 1 };
    const lim = Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 500;
    const rows = await this.tasks
      .aggregate<TaskDoc & { m: ModuleDoc[] }>([
        { $match: match },
        {
          $addFields: {
            _nodue: { $cond: [{ $eq: [{ $ifNull: ['$due_date', null] }, null] }, 1, 0] },
            _pos: { $ifNull: ['$position', 0] },
            _pin: { $cond: [{ $eq: ['$pinned', true] }, 0, 1] },
          },
        },
        { $sort: sort },
        { $limit: Math.max(1, Math.min(lim, 2000)) },
        { $lookup: { from: 'modules', localField: 'module_id', foreignField: '_id', as: 'm' } },
        { $project: { _nodue: 0, _pin: 0, _pos: 0 } },
      ])
      .toArray();
    return rows.map(({ m, ...t }) => toTask(t, m[0] ?? { name: '?', icon: DEFAULT_ICON }));
  }

  async createTask(moduleId: number, title: unknown, notes: unknown = '', dueDate: unknown = null): Promise<Task> {
    const m = await this.moduleDoc(moduleId);
    const ts = now();
    const doc: TaskDoc = {
      _id: 0,
      module_id: moduleId,
      title: clean(title, 'titre', MAX_TITLE, true),
      notes: clean(notes, 'notes', MAX_NOTES),
      due_date: checkDate(dueDate),
      done: false,
      done_at: null,
      position: 0,
      checklist: [],
      pinned: false,
      created_at: ts,
      updated_at: ts,
    };
    doc._id = await this.nextId('tasks');
    await this.tasks.insertOne(doc);
    return toTask(doc, m);
  }

  async updateTask(id: number, fields: TaskFields): Promise<Task> {
    const current = await this.getTask(id);
    const u: Partial<TaskDoc> = {};
    if (fields.title != null) u.title = clean(fields.title, 'titre', MAX_TITLE, true);
    if (fields.notes != null) u.notes = clean(fields.notes, 'notes', MAX_NOTES);
    if (fields.due_date !== undefined) u.due_date = checkDate(fields.due_date);
    if (fields.module_id != null) u.module_id = (await this.moduleDoc(Number(fields.module_id)))._id;
    const done = fields.done != null ? toBool(fields.done, 'terminée') : null;
    if (done != null && done !== current.done) {
      u.done = done;
      u.done_at = done ? now() : null;
    }
    if (fields.checklist !== undefined) u.checklist = cleanChecklist(fields.checklist ?? []);
    if (fields.pinned != null) u.pinned = toBool(fields.pinned, 'épinglée');
    if (Object.keys(u).length) {
      u.updated_at = now();
      await this.tasks.updateOne({ _id: id }, { $set: u });
    }
    return this.getTask(id);
  }

  async reorderTasks(moduleId: number, ids: unknown): Promise<Task[]> {
    await this.moduleDoc(moduleId);
    const list = cleanIds(ids);
    const owned = new Set((await this.tasks.find({ module_id: moduleId }, { projection: { _id: 1 } }).toArray()).map((d) => d._id));
    const foreign = list.find((id) => !owned.has(id));
    if (foreign !== undefined) throw new ValidationError(`La tâche ${foreign} n'appartient pas à ce module.`);
    await this.tasks.bulkWrite(list.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { position: i + 1 } } } })));
    return this.listTasks(moduleId, 'open', null, 2000);
  }

  async savePushSubscription(sub: unknown): Promise<PushSubscriptionData> {
    const s = cleanPushSubscription(sub);
    await this.push.updateOne(
      { _id: s.endpoint },
      { $set: { keys: s.keys }, $setOnInsert: { created_at: now() } },
      { upsert: true },
    );
    return s;
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.push.deleteOne({ _id: String(endpoint) });
  }

  async listPushSubscriptions(): Promise<PushSubscriptionData[]> {
    return (await this.push.find().sort({ created_at: 1 }).toArray()).map((d) => ({ endpoint: d._id, keys: d.keys }));
  }

  async reorderModules(ids: unknown): Promise<Module[]> {
    const list = cleanIds(ids);
    for (const id of list) await this.moduleDoc(id);
    await this.modules.bulkWrite(list.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { position: i + 1 } } } })));
    return this.listModules(true);
  }

  async deleteTask(id: number): Promise<Task> {
    const t = await this.getTask(id);
    await this.tasks.deleteOne({ _id: id });
    await this.deleteAttachmentsOf([id]);
    return t;
  }

  // ───────────────────────── Pièces jointes ─────────────────────────

  async addAttachment(taskId: number, filename: unknown, mime: unknown, data: Buffer): Promise<Attachment> {
    await this.getTask(taskId);
    const a = cleanAttachment(filename, mime, data);
    if ((await this.files.find({ 'metadata.task_id': taskId }).toArray()).length >= MAX_ATTACHMENTS_PER_TASK)
      throw new ValidationError(`${MAX_ATTACHMENTS_PER_TASK} pièces jointes max par tâche.`);
    const id = await this.nextId('attachments');
    const created_at = now();
    await new Promise<void>((ok, ko) => {
      const up = this.files.openUploadStreamWithId(id as never, a.filename, { metadata: { task_id: taskId, mime: a.mime, created_at } });
      up.once('finish', () => ok()).once('error', ko);
      up.end(data);
    });
    return { id, task_id: taskId, filename: a.filename, mime: a.mime, size: data.length, created_at };
  }

  async listAttachments(taskId: number): Promise<Attachment[]> {
    await this.getTask(taskId);
    return (await this.files.find({ 'metadata.task_id': taskId }).sort({ _id: 1 }).toArray()).map(toAttachment);
  }

  async getAttachment(id: number): Promise<Attachment & { data: Buffer }> {
    const meta = await this.attachmentMeta(id);
    const chunks: Buffer[] = [];
    for await (const c of this.files.openDownloadStream(id as never)) chunks.push(c as Buffer);
    return { ...meta, data: Buffer.concat(chunks) };
  }

  async deleteAttachment(id: number): Promise<Attachment> {
    const meta = await this.attachmentMeta(id);
    await this.files.delete(id as never);
    return meta;
  }

  private async attachmentMeta(id: number): Promise<Attachment> {
    const f = (await this.files.find({ _id: id as never }).toArray())[0];
    if (!f) throw new NotFoundError(`Pièce jointe ${id} introuvable.`);
    return toAttachment(f);
  }

  private async deleteAttachmentsOf(taskIds: number[]): Promise<void> {
    if (!taskIds.length) return;
    for (const f of await this.files.find({ 'metadata.task_id': { $in: taskIds } }, { projection: { _id: 1 } }).toArray())
      await this.files.delete(f._id);
  }

  // ───────────────────────── Import ─────────────────────────

  async isEmpty(): Promise<boolean> {
    return (await this.modules.estimatedDocumentCount()) === 0 && (await this.tasks.estimatedDocumentCount()) === 0;
  }

  /** Copie une base SQLite (même schéma) dans Mongo, ids conservés. À n'appeler que sur une base Mongo vide. */
  async importFrom(db: Db): Promise<{ modules: number; tasks: number }> {
    const { modules, tasks } = db.dump();
    const mdocs: ModuleDoc[] = modules.map((r) => ({
      _id: Number(r.id),
      name: String(r.name),
      name_norm: norm(String(r.name)),
      description: String(r.description ?? ''),
      icon: String(r.icon ?? DEFAULT_ICON),
      color: String(r.color ?? DEFAULT_COLOR),
      position: Number(r.position ?? 0),
      archived: Boolean(r.archived),
      created_at: String(r.created_at),
    }));
    const tdocs: TaskDoc[] = tasks.map((r) => ({
      _id: Number(r.id),
      module_id: Number(r.module_id),
      title: String(r.title),
      notes: String(r.notes ?? ''),
      due_date: r.due_date == null ? null : String(r.due_date),
      done: Boolean(r.done),
      done_at: r.done_at == null ? null : String(r.done_at),
      position: Number(r.position ?? 0),
      checklist: parseChecklist(r.checklist),
      pinned: Boolean(r.pinned),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));
    if (mdocs.length) await this.modules.insertMany(mdocs);
    if (tdocs.length) await this.tasks.insertMany(tdocs);
    // Les compteurs reprennent après le plus grand id importé.
    const maxId = (docs: { _id: number }[]) => docs.reduce((m, d) => Math.max(m, d._id), 0);
    await this.counters.updateOne({ _id: 'modules' }, { $max: { seq: maxId(mdocs) } }, { upsert: true });
    await this.counters.updateOne({ _id: 'tasks' }, { $max: { seq: maxId(tdocs) } }, { upsert: true });
    return { modules: mdocs.length, tasks: tdocs.length };
  }
}

/** Ouvre le stockage selon la config : MongoDB si MONGO_URL est défini, sinon SQLite (DB_PATH). */
export async function openStore(cfg: {
  mongoUrl: string;
  mongoDb: string;
  dbPath: string;
  journalMode: string;
  importSqlite: boolean;
  requireMongo?: boolean;
}): Promise<Store> {
  if (!cfg.mongoUrl) {
    if (cfg.requireMongo) {
      throw new Error('REQUIRE_MONGO=true mais MONGO_URL est absent : démarrage refusé (pas de repli sur SQLite).');
    }
    return new Db(cfg.dbPath, cfg.journalMode);
  }
  const mongo = await MongoStore.connect(cfg.mongoUrl, cfg.mongoDb);
  if (cfg.importSqlite && cfg.dbPath !== ':memory:' && existsSync(cfg.dbPath) && (await mongo.isEmpty())) {
    const sqlite = new Db(cfg.dbPath, cfg.journalMode);
    try {
      const n = await mongo.importFrom(sqlite);
      console.log(`Import SQLite → MongoDB : ${n.modules} module(s), ${n.tasks} tâche(s) depuis ${cfg.dbPath}`);
    } finally {
      sqlite.close();
    }
  }
  return mongo;
}

function toAttachment(f: { _id: unknown; filename: string; length: number; metadata?: Document }): Attachment {
  return {
    id: Number(f._id),
    task_id: Number(f.metadata?.task_id),
    filename: f.filename,
    mime: String(f.metadata?.mime ?? 'application/octet-stream'),
    size: f.length,
    created_at: String(f.metadata?.created_at ?? ''),
  };
}
