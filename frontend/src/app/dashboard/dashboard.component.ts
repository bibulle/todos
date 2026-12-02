import { CdkDrag, type CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DueDatePipe, localDay } from '../due-date.pipe';
import type { Module, Task } from '../models';
import { PushService } from '../push.service';
import { StoreService } from '../store.service';
import { ModuleDialogComponent } from './module-dialog.component';
import { ModulePanelComponent } from './module-panel.component';
import { TaskDialogComponent } from './task-dialog.component';

const REFRESH_MS = 60_000;
const SOON_DAYS = 7;

@Component({
  selector: 'app-dashboard',
  imports: [DatePipe, DueDatePipe, CdkDropList, CdkDrag, ModulePanelComponent, TaskDialogComponent, ModuleDialogComponent],
  template: `
    <div class="sheet">
      <div class="titleblock">
        <div>
          <h1>Tâches</h1>
          <div class="sub">CARNET DE BORD — TABLEAU DE BORD PERSONNEL</div>
        </div>
        <div class="meta">
          PROJET : <b>Tâches Bibulle</b><br />
          RÉV : <b>{{ store.version() || '—' }}</b> — DATE : <b>{{ today | date: 'yyyy-MM-dd' }}</b><br />
          MODULES ACTIFS : <b>{{ store.modules().length }}</b> — OUVERTES : <b>{{ store.openTasks().length }}</b>
        </div>
        <div class="search">
          <input
            class="field"
            type="search"
            placeholder="Rechercher dans les tâches…"
            aria-label="Rechercher"
            [value]="query()"
            (input)="onSearch($any($event.target).value)"
          />
        </div>
      </div>

      @if (query().trim()) {
        <div class="panel results">
          <div class="panel-head">
            <span class="mod-id">RECHERCHE</span>
            <span class="status"><span class="led"></span>{{ results().length }} résultat{{ results().length > 1 ? 's' : '' }}</span>
          </div>
          <div class="task-list">
            @for (t of results(); track t.id) {
              <div class="task-item" [class.done]="t.done">
                <button type="button" class="task-check" [class.checked]="t.done" (click)="toggleResult(t)" [attr.aria-label]="(t.done ? 'Rouvrir ' : 'Terminer ') + t.title"></button>
                <button type="button" class="task-text" (click)="editingTask.set(t)">{{ t.title }}</button>
                <span class="task-due">{{ t.module_name }}</span>
              </div>
            } @empty {
              <div class="note-empty">Aucune tâche ne correspond.</div>
            }
          </div>
        </div>
      }

      @if (soon().length) {
        <div class="panel soon" aria-label="À faire bientôt">
          <div class="panel-head">
            <span class="mod-id">À FAIRE BIENTÔT — 7 JOURS</span>
            <span class="status" [class.alert]="lateCount() > 0">
              <span class="led"></span>
              @if (lateCount()) {
                {{ lateCount() }} en retard ·
              }
              {{ soon().length }} échéance{{ soon().length > 1 ? 's' : '' }}
            </span>
          </div>
          <div class="task-list">
            @for (t of soon(); track t.id) {
              <div class="task-item">
                <button type="button" class="task-check" (click)="store.setDone(t, true)" [attr.aria-label]="'Terminer ' + t.title"></button>
                <button type="button" class="task-text" (click)="editingTask.set(t)">{{ t.title }}</button>
                <span class="task-module">{{ t.module_name }}</span>
                <span class="task-due" [class.late]="(t.due_date! | dueDate).late">{{ (t.due_date! | dueDate).label }}</span>
              </div>
            }
          </div>
        </div>
      }

      <div class="bus"></div>
      <div class="grid" cdkDropList cdkDropListOrientation="mixed" (cdkDropListDropped)="dropModule($event)">
        @for (m of store.modules(); track m.id) {
          <app-module-panel
            cdkDrag
            [cdkDragData]="m"
            [cdkDragStartDelay]="{ touch: 300, mouse: 0 }"
            [module]="m"
            (edit)="editingModule.set(m)"
            (openTask)="editingTask.set($event)"
          />
        }
        <button type="button" class="panel placeholder" (click)="editingModule.set(null)">
          <div class="plus">+</div>
          <p>Nouveau module</p>
        </button>
      </div>

      @if (archivedCount() || showArchived()) {
        <div class="archived">
          <button type="button" class="linkish" (click)="toggleArchived()">
            {{ showArchived() ? 'Masquer' : 'Afficher' }} les modules archivés
          </button>
          @if (showArchived()) {
            @for (m of archived(); track m.id) {
              <button type="button" class="chip" (click)="editingModule.set(m)">{{ m.icon }} {{ m.name }}</button>
            } @empty {
              <span class="note-empty">aucun</span>
            }
          }
        </div>
      }

      <footer>
        @if (store.syncError()) {
          Synchro indisponible, nouvelle tentative dans {{ refreshSeconds }} s
        } @else if (store.lastSync(); as d) {
          Dernière synchro : {{ d | date: 'HH:mm:ss' }}
        }
        — <button type="button" class="linkish" (click)="store.refresh()">Actualiser</button>
        @switch (push.state()) {
          @case ('off') {
            — <button type="button" class="linkish" data-test="push-on" [disabled]="push.busy()" (click)="push.enable()"
              title="Notification chaque jour vers {{ push.hour() }} h : tâches en retard, du jour et du lendemain">Activer les rappels</button>
          }
          @case ('on') {
            — <button type="button" class="linkish" data-test="push-off" [disabled]="push.busy()" (click)="push.disable()"
              title="Rappels chaque jour vers {{ push.hour() }} h sur cet appareil">Rappels activés (désactiver)</button>
          }
          @case ('denied') {
            — <span title="Autoriser les notifications pour ce site dans le navigateur">Notifications bloquées</span>
          }
        }
        — <button type="button" class="linkish" (click)="store.logout()">Se déconnecter</button>
      </footer>
    </div>

    @if (editingTask(); as t) {
      <app-task-dialog [task]="t" [modules]="store.modules()" (closed)="taskClosed()" />
    }
    @if (editingModule() !== undefined) {
      <app-module-dialog [module]="editingModule() ?? null" (closed)="moduleClosed()" />
    }
  `,
})
export class DashboardComponent {
  protected readonly store = inject(StoreService);
  protected readonly push = inject(PushService);
  protected readonly today = new Date();
  protected readonly refreshSeconds = REFRESH_MS / 1000;

  protected readonly editingTask = signal<Task | null>(null);
  /** undefined = fermé, null = nouveau module */
  protected readonly editingModule = signal<Module | null | undefined>(undefined);
  protected readonly query = signal('');
  protected readonly results = signal<Task[]>([]);
  protected readonly showArchived = signal(false);
  protected readonly archived = signal<Module[]>([]);
  protected readonly archivedCount = computed(() => this.archived().length);

  /** Tâches ouvertes en retard ou à échéance dans les 7 jours, tous modules confondus (#26). */
  protected readonly soon = computed(() => {
    void this.store.lastSync(); // recalcul à chaque synchro (le jour peut changer)
    const limit = localDay(SOON_DAYS);
    return this.store
      .openTasks()
      .filter((t) => t.due_date && t.due_date <= limit)
      .sort((a, b) => a.due_date!.localeCompare(b.due_date!) || a.id - b.id);
  });
  protected readonly lateCount = computed(() => {
    const today = localDay();
    return this.soon().filter((t) => t.due_date! < today).length;
  });

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const timer = setInterval(() => {
      void this.store.refresh();
      void this.store.checkVersion();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void this.store.refresh();
        void this.store.checkVersion();
      } else if (this.store.newVersion()) {
        this.store.updateNow(); // l'utilisateur a quitté l'onglet : on en profite pour passer à la nouvelle version
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
    void this.loadArchived();
    void this.push.init();
  }

  protected dropModule(e: CdkDragDrop<unknown>): void {
    if (e.previousIndex === e.currentIndex) return;
    const ids = this.store.modules().map((m) => m.id);
    moveItemInArray(ids, e.previousIndex, e.currentIndex);
    void this.store.reorderModules(ids);
  }

  protected onSearch(q: string): void {
    this.query.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.runSearch(), 250);
  }

  private async runSearch(): Promise<void> {
    const q = this.query().trim();
    if (!q) return this.results.set([]);
    try {
      this.results.set(await this.store.search(q));
    } catch {
      this.results.set([]);
    }
  }

  protected async toggleResult(t: Task): Promise<void> {
    await this.store.setDone(t, !t.done);
    await this.runSearch();
  }

  protected taskClosed(): void {
    this.editingTask.set(null);
    if (this.query().trim()) void this.runSearch();
  }

  protected moduleClosed(): void {
    this.editingModule.set(undefined);
    void this.loadArchived();
  }

  protected async toggleArchived(): Promise<void> {
    this.showArchived.update((v) => !v);
    await this.loadArchived();
  }

  private async loadArchived(): Promise<void> {
    try {
      this.archived.set(await this.store.archivedModules());
    } catch {
      /* pas bloquant */
    }
  }
}
