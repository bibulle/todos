import { Component, type OnInit, type ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import type { ChecklistItem, Module, Task } from '../models';
import { renderMarkdown } from '../markdown';
import { StoreService } from '../store.service';
import { AttachmentsComponent } from './attachments.component';

@Component({
  selector: 'app-task-dialog',
  imports: [FormsModule, AttachmentsComponent],
  template: `
    <dialog #dlg class="dialog" (close)="closed.emit()" (click)="backdrop($event)">
      <form (ngSubmit)="save()">
        <header class="dialog-head">
          <span class="mod-id">TÂCHE #{{ task().id }}</span>
          <button type="button" class="icon-btn" (click)="dlg.close()" aria-label="Fermer">✕</button>
        </header>
        <label>Titre<input class="field" name="title" required maxlength="300" [(ngModel)]="title" /></label>
        @if (editNotes || !notes.trim()) {
          <label
            >Notes
            <textarea
              class="field"
              name="notes"
              rows="6"
              maxlength="20000"
              placeholder="Détails, liens, mesures… (Markdown : **gras**, - liste, [lien](https://…))"
              [(ngModel)]="notes"
            ></textarea>
          </label>
          @if (notes.trim()) {
            <button type="button" class="linkish notes-toggle" (click)="editNotes = false">Aperçu</button>
          }
        } @else {
          <div class="notes-view">
            <div class="notes-head">
              <span class="notes-label">Notes</span>
              <button type="button" class="linkish" (click)="editNotes = true">Modifier</button>
            </div>
            <div class="markdown" [innerHTML]="notesHtml()" (dblclick)="editNotes = true"></div>
          </div>
        }
        <fieldset class="checklist">
          <legend>Étapes{{ checklist.length ? ' — ' + doneCount() + '/' + checklist.length : '' }}</legend>
          @for (c of checklist; track $index; let i = $index) {
            <div class="step" [class.done]="c.done">
              <input type="checkbox" [(ngModel)]="c.done" [ngModelOptions]="{ standalone: true }" [attr.aria-label]="'Étape faite : ' + c.text" />
              <input class="field" maxlength="200" [(ngModel)]="c.text" [ngModelOptions]="{ standalone: true }" aria-label="Texte de l'étape" />
              <button type="button" class="icon-btn" (click)="removeStep(i)" [attr.aria-label]="'Retirer l’étape ' + c.text">✕</button>
            </div>
          }
          <div class="step add">
            <input
              #newStep
              class="field"
              maxlength="200"
              placeholder="Ajouter une étape…"
              aria-label="Nouvelle étape"
              (keydown.enter)="$event.preventDefault(); addStep(newStep)"
            />
            <button type="button" class="btn btn-secondary" (click)="addStep(newStep)" aria-label="Ajouter l’étape">+</button>
          </div>
        </fieldset>
        <app-attachments [taskId]="task().id" />
        <div class="row">
          <label
            >Module
            <select class="field" name="module" [(ngModel)]="moduleId">
              @for (m of modules(); track m.id) {
                <option [ngValue]="m.id">{{ m.name }}</option>
              }
            </select>
          </label>
          <label>Échéance<input class="field" type="date" name="due" [(ngModel)]="due" /></label>
        </div>
        <label class="check-row"><input type="checkbox" name="pinned" [(ngModel)]="pinned" /> Épinglée en tête du module</label>
        <p class="meta-line">
          Créée le {{ fmt(task().created_at) }}
          @if (task().done_at) {
            — terminée le {{ fmt(task().done_at!) }}
          }
        </p>
        <footer class="dialog-foot">
          <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Supprimer</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-secondary" (click)="toggle()" [disabled]="busy()">
            {{ task().done ? 'Rouvrir' : 'Terminer' }}
          </button>
          <button type="submit" class="btn btn-primary" [disabled]="busy() || !title.trim()">Enregistrer</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class TaskDialogComponent implements OnInit {
  private readonly store = inject(StoreService);
  readonly task = input.required<Task>();
  readonly modules = input.required<Module[]>();
  readonly closed = output<void>();

  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected readonly busy = signal(false);
  protected title = '';
  protected notes = '';
  /** Notes en édition (sinon rendu Markdown) ; une tâche sans notes s'ouvre directement en édition. */
  protected editNotes = false;

  private readonly sanitizer = inject(DomSanitizer);

  /** Déjà nettoyé par DOMPurify (renderMarkdown) ; le nettoyeur d'Angular retirerait les cases à cocher. */
  protected notesHtml(): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.notes));
  }
  protected due = '';
  protected moduleId = 0;
  protected checklist: ChecklistItem[] = [];

  protected doneCount(): number {
    return this.checklist.filter((c) => c.done).length;
  }

  protected addStep(input: HTMLInputElement): void {
    const text = input.value.trim();
    if (!text || this.checklist.length >= 50) return;
    this.checklist.push({ text, done: false });
    input.value = '';
    input.focus();
  }

  protected removeStep(i: number): void {
    this.checklist.splice(i, 1);
  }
  protected pinned = false;

  constructor() {
    afterNextRender(() => this.dlg().nativeElement.showModal());
  }

  ngOnInit(): void {
    const t = this.task();
    this.title = t.title;
    this.notes = t.notes;
    this.due = t.due_date ?? '';
    this.moduleId = t.module_id;
    this.checklist = t.checklist.map((c) => ({ ...c }));
    this.pinned = t.pinned;
  }

  protected fmt(iso: string): string {
    return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  protected backdrop(e: MouseEvent): void {
    if (e.target === this.dlg().nativeElement) this.dlg().nativeElement.close();
  }

  private async run(fn: () => Promise<boolean | void>): Promise<void> {
    this.busy.set(true);
    const ok = await fn();
    this.busy.set(false);
    if (ok !== false) this.dlg().nativeElement.close();
  }

  protected save() {
    return this.run(() =>
      this.store.saveTask(this.task().id, {
        title: this.title.trim(),
        notes: this.notes,
        due_date: this.due || null,
        module_id: this.moduleId,
        checklist: this.checklist.map((c) => ({ text: c.text.trim(), done: c.done })).filter((c) => c.text),
        pinned: this.pinned,
      }),
    );
  }

  protected toggle() {
    return this.run(() => this.store.setDone(this.task(), !this.task().done));
  }

  protected remove() {
    if (!confirm(`Supprimer définitivement « ${this.task().title} » ?`)) return;
    return this.run(() => this.store.deleteTask(this.task()));
  }
}
