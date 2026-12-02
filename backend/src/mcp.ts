// Serveur MCP : expose les modules et tâches à Claude.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { type Module, NotFoundError, type Store, type Task, type TaskFields, ValidationError } from './db.js';

export const INSTRUCTIONS = `Gestionnaire de tâches personnel de Bibulle, organisé par modules (sujets : Électronique,
Bricolage, Home Assistant…).
- Un module se désigne par son nom (casse et accents ignorés) ou son id.
- « J'ai fait / termine la tâche X » → complete_task. « Annule / supprime X » → delete_task.
- Si le module d'une nouvelle tâche est ambigu, demander à l'utilisateur plutôt que deviner.
- Pour retrouver une tâche à partir d'une description, utiliser list_tasks avec query.
- « Qu'est-ce qui est en retard / à faire cette semaine ? » → list_tasks avec due_before (date du jour, ou dans 7 jours).
- Ne créer un module que si l'utilisateur le demande explicitement.
- « Mets X en premier / avant Y » → move_task ; « affiche Cabane en premier » → reorder_modules.
- Une tâche peut avoir une checklist d'étapes : add_checklist_items pour en ajouter, check_checklist_item pour cocher une étape (« j'ai posé les poteaux »).
`;

const moduleRef = z.string().describe('Nom du module (ex. « Électronique ») ou son id');
const taskId = z.number().int().describe('Identifiant numérique de la tâche');

function slimTask(t: Task): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: t.id,
    title: t.title,
    module_name: t.module_name,
    done: t.done,
    created_at: t.created_at,
  };
  if (t.notes) out.notes = t.notes;
  if (t.due_date) out.due_date = t.due_date;
  if (t.done_at) out.done_at = t.done_at;
  if (t.checklist.length) out.checklist = t.checklist.map((c, i) => ({ index: i, ...c }));
  if (t.pinned) out.pinned = true;
  return out;
}

function slimModule(m: Module): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['id', 'name', 'icon', 'description', 'archived', 'open_count', 'done_count'] as const) {
    if (k in m) out[k] = m[k];
  }
  return out;
}

/** Résultat d'outil : JSON en texte + contenu structuré (les listes sont enveloppées dans `result`). */
function ok(value: unknown): CallToolResult {
  const structured = Array.isArray(value) ? { result: value } : (value as Record<string, unknown>);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: structured };
}

/** Transforme les erreurs métier en résultat isError pour que Claude voie le message. */
function friendly<A>(fn: (args: A) => unknown): (args: A) => Promise<CallToolResult> {
  return async (args: A) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      if (e instanceof ValidationError || e instanceof NotFoundError) {
        return { content: [{ type: 'text', text: e.message }], isError: true };
      }
      throw e;
    }
  };
}

export function buildMcpServer(db: Store, version: string): McpServer {
  const mcp = new McpServer({ name: 'todos', title: 'Tâches Bibulle', version }, { instructions: INSTRUCTIONS });

  mcp.registerTool(
    'list_modules',
    {
      description: 'Liste les modules avec leur nombre de tâches ouvertes et terminées.',
      inputSchema: { include_archived: z.boolean().default(false) },
      annotations: { readOnlyHint: true },
    },
    friendly(async ({ include_archived }) => (await db.listModules(include_archived)).map(slimModule)),
  );

  mcp.registerTool(
    'list_tasks',
    {
      description: 'Liste les tâches. Par défaut : les tâches ouvertes de tous les modules.',
      inputSchema: {
        module: z.string().nullish().describe('Filtrer sur un module (nom ou id). Vide = tous'),
        status: z.enum(['open', 'done', 'all']).default('open'),
        query: z.string().nullish().describe('Texte à chercher dans le titre et les notes'),
        limit: z.number().int().min(1).max(500).default(100),
        due_before: z
          .string()
          .nullish()
          .describe("Seulement les tâches à échéance au plus tard ce jour (AAAA-MM-JJ, inclus) : pour « en retard » ou « à faire bientôt »"),
      },
      annotations: { readOnlyHint: true },
    },
    friendly(async ({ module, status, query, limit, due_before }) => {
      const moduleId = module ? (await db.findModule(module)).id : null;
      return (await db.listTasks(moduleId, status, query ?? null, limit, { dueBefore: due_before ?? null })).map(slimTask);
    }),
  );

  mcp.registerTool(
    'add_task',
    {
      description: 'Ajoute une tâche dans un module existant.',
      inputSchema: {
        module: moduleRef,
        title: z.string().describe('Texte court de la tâche'),
        notes: z.string().default('').describe('Détails optionnels (texte libre, Markdown accepté)'),
        due_date: z.string().nullish().describe('Échéance optionnelle, AAAA-MM-JJ'),
        pinned: z.boolean().default(false).describe('Épingler la tâche en tête de son module'),
      },
    },
    friendly(async ({ module, title, notes, due_date, pinned }) => {
      const t = await db.createTask((await db.findModule(module)).id, title, notes, due_date ?? null);
      return slimTask(pinned ? await db.updateTask(t.id, { pinned: true }) : t);
    }),
  );

  mcp.registerTool(
    'update_task',
    {
      description: 'Modifie une tâche (titre, notes, module, échéance, épinglage). Seuls les champs fournis changent.',
      inputSchema: {
        task_id: taskId,
        title: z.string().nullish(),
        notes: z.string().nullish().describe('Remplace les notes existantes'),
        module: z.string().nullish().describe('Déplacer vers ce module (nom ou id)'),
        due_date: z.string().nullish().describe("AAAA-MM-JJ, ou chaîne vide pour retirer l'échéance"),
        checklist: z
          .array(z.object({ text: z.string(), done: z.boolean().default(false) }))
          .nullish()
          .describe('Remplace toute la checklist (liste vide pour la supprimer)'),
        pinned: z.boolean().nullish().describe('true pour épingler en tête du module, false pour désépingler'),
      },
    },
    friendly(async ({ task_id, title, notes, module, due_date, checklist, pinned }) => {
      const fields: TaskFields = { title, notes, pinned };
      if (checklist != null) fields.checklist = checklist;
      if (module) fields.module_id = (await db.findModule(module)).id;
      if (due_date != null) fields.due_date = due_date;
      return slimTask(await db.updateTask(task_id, fields));
    }),
  );

  mcp.registerTool(
    'move_task',
    {
      description:
        "Déplace une tâche ouverte dans l'ordre de son module (comme le glisser-déposer) : position 1 = en tête. Les autres tâches gardent leur ordre relatif.",
      inputSchema: {
        task_id: taskId,
        position: z.number().int().min(1).describe('Nouvelle place, 1 = première ; au-delà du nombre de tâches = dernière'),
      },
      annotations: { idempotentHint: true },
    },
    friendly(async ({ task_id, position }) => {
      const t = await db.getTask(task_id);
      if (t.done) throw new ValidationError('Seules les tâches ouvertes peuvent être déplacées.');
      const ids = (await db.listTasks(t.module_id, 'open', null, 2000)).map((x) => x.id).filter((id) => id !== t.id);
      ids.splice(Math.min(position - 1, ids.length), 0, t.id);
      return (await db.reorderTasks(t.module_id, ids)).map(slimTask);
    }),
  );

  mcp.registerTool(
    'add_checklist_items',
    {
      description: "Ajoute des étapes (sous-tâches à cocher) à la fin de la checklist d'une tâche.",
      inputSchema: {
        task_id: taskId,
        items: z.array(z.string()).min(1).describe('Textes des étapes à ajouter, dans l’ordre'),
      },
    },
    friendly(async ({ task_id, items }) => {
      const t = await db.getTask(task_id);
      return slimTask(await db.updateTask(task_id, { checklist: [...t.checklist, ...items.map((text) => ({ text, done: false }))] }));
    }),
  );

  mcp.registerTool(
    'reorder_modules',
    {
      description:
        "Change l'ordre d'affichage des modules. Donne les modules (noms ou ids) dans l'ordre voulu ; ceux non cités restent après, dans leur ordre actuel.",
      inputSchema: {
        modules: z.array(z.string()).min(1).describe('Modules dans le nouvel ordre, ex. ["Cabane", "Électronique"]'),
      },
      annotations: { idempotentHint: true },
    },
    friendly(async ({ modules }) => {
      const first: number[] = [];
      for (const ref of modules) {
        const id = (await db.findModule(ref)).id;
        if (!first.includes(id)) first.push(id);
      }
      const rest = (await db.listModules(true)).map((m) => m.id).filter((id) => !first.includes(id));
      return (await db.reorderModules([...first, ...rest])).filter((m) => !m.archived).map(slimModule);
    }),
  );

  mcp.registerTool(
    'check_checklist_item',
    {
      description: "Coche (ou décoche) une étape de la checklist d'une tâche, désignée par son index (0 = première) ou par son texte.",
      inputSchema: {
        task_id: taskId,
        index: z.number().int().min(0).nullish().describe('Position de l’étape (0 = première), voir le champ index renvoyé'),
        text: z.string().nullish().describe('À défaut d’index : texte (ou début du texte) de l’étape, casse ignorée'),
        done: z.boolean().default(true).describe('false pour décocher'),
      },
      annotations: { idempotentHint: true },
    },
    friendly(async ({ task_id, index, text, done }) => {
      const t = await db.getTask(task_id);
      let i = index ?? -1;
      if (i < 0 && text) {
        const q = text.trim().toLowerCase();
        i = t.checklist.findIndex((c) => c.text.toLowerCase() === q);
        if (i < 0) i = t.checklist.findIndex((c) => c.text.toLowerCase().startsWith(q));
      }
      if (i < 0 || i >= t.checklist.length) {
        throw new NotFoundError(
          `Étape introuvable. Étapes : ${t.checklist.map((c, k) => `${k}: ${c.text}`).join(' ; ') || 'aucune'}.`,
        );
      }
      const checklist = t.checklist.map((c, k) => (k === i ? { ...c, done } : c));
      return slimTask(await db.updateTask(task_id, { checklist }));
    }),
  );

  mcp.registerTool(
    'complete_task',
    {
      description: 'Marque une tâche comme terminée.',
      inputSchema: { task_id: taskId },
      annotations: { idempotentHint: true },
    },
    friendly(async ({ task_id }) => slimTask(await db.updateTask(task_id, { done: true }))),
  );

  mcp.registerTool(
    'reopen_task',
    {
      description: 'Rouvre une tâche terminée.',
      inputSchema: { task_id: taskId },
      annotations: { idempotentHint: true },
    },
    friendly(async ({ task_id }) => slimTask(await db.updateTask(task_id, { done: false }))),
  );

  mcp.registerTool(
    'delete_task',
    {
      description: 'Supprime définitivement une tâche (pour une tâche faite, préférer complete_task).',
      inputSchema: { task_id: taskId },
      annotations: { destructiveHint: true },
    },
    friendly(async ({ task_id }) => ({ deleted: true, task: slimTask(await db.deleteTask(task_id)) })),
  );

  mcp.registerTool(
    'create_module',
    {
      description: "Crée un nouveau module (sujet). Uniquement sur demande explicite de l'utilisateur.",
      inputSchema: {
        name: z.string(),
        description: z.string().default(''),
        icon: z.string().default('📁').describe("Un emoji (ex. 🔌) ou un nom d'icône Material Icons (ex. electrical_services)"),
      },
    },
    friendly(async ({ name, description, icon }) => slimModule(await db.createModule(name, description, icon))),
  );

  mcp.registerTool(
    'update_module',
    {
      description: 'Renomme, modifie ou archive un module. Archiver le masque sans perdre ses tâches.',
      inputSchema: {
        module: moduleRef,
        name: z.string().nullish(),
        description: z.string().nullish(),
        icon: z.string().nullish().describe("Un emoji ou un nom d'icône Material Icons (ex. construction)"),
        archived: z.boolean().nullish().describe('true pour masquer le module, false pour le réafficher'),
      },
    },
    friendly(async ({ module, name, description, icon, archived }) => {
      const m = await db.findModule(module);
      return slimModule(await db.updateModule(m.id, { name, description, icon, archived }));
    }),
  );

  return mcp;
}
