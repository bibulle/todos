import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiError, ApiService } from './api.service';
import type { Module, ModulePatch, Task, TaskPatch } from './models';
import { isNewerBuild } from './version';

export interface Toast {
  message: string;
  action?: { label: string; run: () => void };
}

/** État de l'appli (signaux) et actions, avec rechargement après chaque modification. */
@Injectable({ providedIn: 'root' })
export class StoreService {
  private readonly api = inject(ApiService);

  readonly authed = signal<boolean | null>(null);
  readonly version = signal('');
  readonly modules = signal<Module[]>([]);
  readonly openTasks = signal<Task[]>([]);
  readonly doneTasks = signal<Record<number, Task[]>>({});
  readonly lastSync = signal<Date | null>(null);
  readonly syncError = signal(false);
  readonly toast = signal<Toast | null>(null);
  /** Version déployée plus récente que l'interface chargée (#43), sinon null. */
  readonly newVersion = signal<string | null>(null);
  /** Rechargement de la page (remplaçable dans les tests). */
  reloadPage: () => void = () => location.reload();

  readonly openByModule = computed(() => {
    const map: Record<number, Task[]> = {};
    for (const t of this.openTasks()) (map[t.module_id] ??= []).push(t);
    return map;
  });

  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  async init(): Promise<void> {
    try {
      const me = await this.api.me();
      this.version.set(me.version ?? '');
      this.noteVersion(me.version);
      this.authed.set(true);
      await this.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.authed.set(false);
      else {
        this.authed.set(false);
        this.notify(this.message(e));
      }
    }
  }

  async login(password: string): Promise<void> {
    await this.api.login(password);
    await this.init();
  }

  async logout(): Promise<void> {
    await this.api.logout().catch(() => undefined);
    this.authed.set(false);
    this.modules.set([]);
    this.openTasks.set([]);
    this.doneTasks.set({});
  }

  /** Recharge modules + tâches ouvertes (et les terminées déjà affichées). */
  async refresh(): Promise<void> {
    try {
      const [modules, tasks] = await Promise.all([this.api.modules(), this.api.tasks({ status: 'open', limit: 2000 })]);
      this.modules.set(modules);
      this.openTasks.set(tasks);
      const loaded = Object.keys(this.doneTasks()).map(Number);
      await Promise.all(loaded.map((id) => this.loadDone(id)));
      this.lastSync.set(new Date());
      this.syncError.set(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.authed.set(false);
      else this.syncError.set(true);
    }
  }

  /** Interroge le serveur : une nouvelle version a-t-elle été déployée ? */
  async checkVersion(): Promise<void> {
    try {
      const me = await this.api.me();
      this.version.set(me.version ?? '');
      this.noteVersion(me.version);
    } catch {
      /* hors ligne ou déconnecté : on réessaiera */
    }
  }

  /**
   * Nouvelle version détectée : si l'onglet n'est pas affiché, on recharge tout de suite (personne ne le voit) ;
   * sinon on affiche un bandeau, et on recharge dès que l'utilisateur quitte l'onglet ou clique « Mettre à jour ».
   */
  private noteVersion(server: string | undefined): void {
    if (!isNewerBuild(server)) return;
    this.newVersion.set(server!);
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') this.updateNow();
  }

  /** Recharge l'appli sur la nouvelle version (le service worker récupère d'abord les fichiers à jour). */
  updateNow(): void {
    const reg = typeof navigator !== 'undefined' ? navigator.serviceWorker?.getRegistration?.() : undefined;
    void Promise.resolve(reg)
      .then((r) => r?.update())
      .catch(() => undefined)
      .finally(() => this.reloadPage());
  }

  async loadDone(moduleId: number): Promise<void> {
    const tasks = await this.api.tasks({ moduleId, status: 'done', limit: 5 });
    this.doneTasks.update((d) => ({ ...d, [moduleId]: tasks }));
  }

  forgetDone(moduleId: number): void {
    this.doneTasks.update((d) => {
      const { [moduleId]: _, ...rest } = d;
      return rest;
    });
  }

  search(q: string): Promise<Task[]> {
    return this.api.tasks({ status: 'all', q, limit: 100 });
  }

  // ───────────── Tâches ─────────────

  async addTask(moduleId: number, title: string): Promise<void> {
    await this.guard(async () => {
      await this.api.createTask({ module_id: moduleId, title });
      await this.refresh();
    });
  }

  async setPinned(task: Task, pinned: boolean): Promise<void> {
    await this.guard(async () => {
      await this.api.updateTask(task.id, { pinned });
      await this.refresh();
    });
  }

  async setDone(task: Task, done: boolean): Promise<void> {
    await this.guard(async () => {
      await this.api.updateTask(task.id, { done });
      await this.refresh();
      if (done) {
        this.notify(`« ${task.title} » terminée`, { label: 'Annuler', run: () => void this.setDone(task, false) });
      }
    });
  }

  async saveTask(id: number, patch: TaskPatch): Promise<boolean> {
    return this.guard(async () => {
      await this.api.updateTask(id, patch);
      await this.refresh();
    });
  }

  async deleteTask(task: Task): Promise<boolean> {
    return this.guard(async () => {
      await this.api.deleteTask(task.id);
      await this.refresh();
      this.notify(`« ${task.title} » supprimée`);
    });
  }

  /** Glisser-déposer : nouvel ordre des tâches ouvertes d'un module (affiché tout de suite). */
  async reorderTasks(moduleId: number, ids: number[]): Promise<void> {
    const rank = new Map(ids.map((id, i) => [id, i]));
    this.openTasks.update((all) => {
      const mine = all.filter((t) => t.module_id === moduleId).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      let k = 0;
      return all.map((t) => (t.module_id === moduleId ? mine[k++] : t));
    });
    await this.guard(async () => {
      await this.api.reorderTasks(moduleId, ids);
      await this.refresh();
    });
  }

  /** Glisser-déposer : nouvel ordre des modules (affiché tout de suite). */
  async reorderModules(ids: number[]): Promise<void> {
    const rank = new Map(ids.map((id, i) => [id, i]));
    this.modules.update((all) => [...all].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)));
    await this.guard(async () => {
      await this.api.reorderModules(ids);
      await this.refresh();
    });
  }

  // ───────────── Modules ─────────────

  async saveModule(id: number | null, patch: ModulePatch): Promise<boolean> {
    return this.guard(async () => {
      if (id == null) await this.api.createModule(patch);
      else await this.api.updateModule(id, patch);
      await this.refresh();
    });
  }

  async deleteModule(m: Module): Promise<boolean> {
    return this.guard(async () => {
      await this.api.deleteModule(m.id);
      this.forgetDone(m.id);
      await this.refresh();
      this.notify(`Module « ${m.name} » supprimé`);
    });
  }

  archivedModules(): Promise<Module[]> {
    return this.api.modules(true).then((all) => all.filter((m) => m.archived));
  }

  // ───────────── Divers ─────────────

  notify(message: string, action?: Toast['action']): void {
    clearTimeout(this.toastTimer);
    this.toast.set({ message, action });
    this.toastTimer = setTimeout(() => this.toast.set(null), action ? 6000 : 3500);
  }

  private message(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  /** Exécute une action ; en cas d'erreur, l'affiche et renvoie false. */
  private async guard(fn: () => Promise<void>): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.authed.set(false);
      this.notify(this.message(e));
      return false;
    }
  }
}
