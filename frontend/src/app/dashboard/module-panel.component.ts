import { Component, computed, inject, input, output, signal } from '@angular/core';
import { CdkDrag, type CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { DomSanitizer } from '@angular/platform-browser';
import { DueDatePipe } from '../due-date.pipe';
import { moduleDescription, moduleIconView } from '../icons';
import type { Module, Task } from '../models';
import { StoreService } from '../store.service';

/** Un panneau « MOD.xx » de l'ancien dashboard, rendu interactif. */
@Component({
  selector: 'app-module-panel',
  imports: [DueDatePipe, CdkDropList, CdkDrag, CdkDragHandle],
  host: { class: 'panel', '[attr.data-module]': 'module().name' },
  template: `
    <div class="panel-head">
      <span class="mod-id module-handle" cdkDragHandle title="Glisser pour déplacer le module">{{ modId() }}</span>
      <span class="status" [class.idle]="!module().open_count">
        <span class="led"></span>{{ module().open_count }} ouverte{{ module().open_count > 1 ? 's' : '' }}
      </span>
    </div>

    <button type="button" class="panel-title" (click)="edit.emit(module())" title="Modifier le module">
      @switch (iconView().kind) {
        @case ('material') {
          <span class="icon icon-material" aria-hidden="true">{{ $any(iconView()).name }}</span>
        }
        @case ('svg') {
          <svg class="icon" viewBox="0 0 48 48" [innerHTML]="svg()"></svg>
        }
        @default {
          <span class="icon icon-emoji">{{ $any(iconView()).text }}</span>
        }
      }
      <h2>{{ module().name }}</h2>
    </button>
    @if (desc()) {
      <p class="desc">{{ desc() }}</p>
    }

    <div class="task-list">
      <div class="drop-list" cdkDropList [cdkDropListData]="open()" (cdkDropListDropped)="drop($event)" [cdkDropListDisabled]="open().length < 2">
        @for (t of open(); track t.id) {
        <div class="task-item" cdkDrag [cdkDragData]="t" [cdkDragStartDelay]="{ touch: 250, mouse: 0 }" cdkDragLockAxis="y" cdkDragBoundary=".task-list">
          @if (open().length > 1) {
            <span class="drag-handle" cdkDragHandle [attr.aria-label]="'Déplacer ' + t.title" title="Glisser pour déplacer">⋮⋮</span>
          }
          <button type="button" class="task-check" (click)="store.setDone(t, true)" [attr.aria-label]="'Terminer ' + t.title"></button>
          <button type="button" class="task-text" (click)="openTask.emit(t)">{{ t.title }}</button>
          @if (t.checklist.length) {
            <span class="task-progress" [class.complete]="stepsDone(t) === t.checklist.length" [title]="'Étapes faites : ' + stepsDone(t) + ' sur ' + t.checklist.length">
              {{ stepsDone(t) }}/{{ t.checklist.length }}
            </span>
          }
          <button
            type="button"
            class="task-pin"
            [class.on]="t.pinned"
            (click)="store.setPinned(t, !t.pinned)"
            [attr.aria-pressed]="t.pinned"
            [attr.aria-label]="(t.pinned ? 'Désépingler ' : 'Épingler ') + t.title"
            [title]="t.pinned ? 'Désépingler' : 'Épingler en tête'"
          >
            {{ t.pinned ? '★' : '☆' }}
          </button>
          @if (t.due_date) {
            <span class="task-due" [class.late]="(t.due_date | dueDate).late">{{ (t.due_date | dueDate).label }}</span>
          }
          @if (t.notes) {
            <span class="task-notes" title="A des notes">¶</span>
          }
        </div>
        } @empty {
          <div class="note-empty">Aucune tâche ouverte</div>
        }
      </div>

      @if (showDone()) {
        @for (t of done(); track t.id) {
          <div class="task-item done">
            <button type="button" class="task-check checked" (click)="store.setDone(t, false)" [attr.aria-label]="'Rouvrir ' + t.title"></button>
            <button type="button" class="task-text" (click)="openTask.emit(t)">{{ t.title }}</button>
          </div>
        }
        @if (module().done_count > done().length) {
          <div class="note-more">+{{ module().done_count - done().length }} plus anciennes…</div>
        }
      }
    </div>

    <!-- Pied du panneau, collé en bas : la ligne « Nouvelle tâche » est alignée d'un panneau à l'autre -->
    <div class="panel-foot">
      @if (module().done_count) {
        <button type="button" class="btn btn-secondary" (click)="toggleDone()">
          {{ showDone() ? 'Masquer les terminées' : 'Terminées (' + module().done_count + ')' }}
        </button>
      }
      <form class="add-row" (submit)="add($event, input)">
        <input #input class="field" placeholder="Nouvelle tâche…" maxlength="300" autocomplete="off" [attr.aria-label]="'Nouvelle tâche dans ' + module().name" />
        <button type="submit" class="btn btn-primary" aria-label="Ajouter">+</button>
      </form>
    </div>
  `,
})
export class ModulePanelComponent {
  protected readonly store = inject(StoreService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly module = input.required<Module>();
  readonly edit = output<Module>();
  readonly openTask = output<Task>();

  protected readonly showDone = signal(false);
  protected readonly modId = computed(() => 'MOD.' + String(this.module().id).padStart(2, '0'));
  protected readonly desc = computed(() => moduleDescription(this.module().name, this.module().description));
  protected readonly open = computed(() => this.store.openByModule()[this.module().id] ?? []);
  protected readonly done = computed(() => this.store.doneTasks()[this.module().id] ?? []);
  protected readonly iconView = computed(() => moduleIconView(this.module().name, this.module().icon));
  protected readonly svg = computed(() => {
    const v = this.iconView();
    // tracés statiques, définis dans icons.ts (jamais issus des données)
    return v.kind === 'svg' ? this.sanitizer.bypassSecurityTrustHtml(v.svg) : null;
  });

  protected drop(e: CdkDragDrop<Task[]>): void {
    if (e.previousIndex === e.currentIndex) return;
    const ids = this.open().map((t) => t.id);
    moveItemInArray(ids, e.previousIndex, e.currentIndex);
    void this.store.reorderTasks(this.module().id, ids);
  }

  protected stepsDone(t: Task): number {
    return t.checklist.filter((c) => c.done).length;
  }

  protected async add(e: Event, input: HTMLInputElement): Promise<void> {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    input.disabled = true;
    await this.store.addTask(this.module().id, title);
    input.disabled = false;
    input.value = '';
    input.focus();
  }

  protected async toggleDone(): Promise<void> {
    if (this.showDone()) {
      this.showDone.set(false);
      this.store.forgetDone(this.module().id);
    } else {
      await this.store.loadDone(this.module().id);
      this.showDone.set(true);
    }
  }
}
