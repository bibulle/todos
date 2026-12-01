import { Component, type OnInit, type ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Module } from '../models';
import { StoreService } from '../store.service';

/** Création / modification d'un module (module() = null pour en créer un). */
@Component({
  selector: 'app-module-dialog',
  imports: [FormsModule],
  template: `
    <dialog #dlg class="dialog" (close)="closed.emit()" (click)="backdrop($event)">
      <form (ngSubmit)="save()">
        <header class="dialog-head">
          <span class="mod-id">{{ module() ? 'MODULE #' + module()!.id : 'NOUVEAU MODULE' }}</span>
          <button type="button" class="icon-btn" (click)="dlg.close()" aria-label="Fermer">✕</button>
        </header>
        <div class="row">
          <label class="narrow">Icône<input class="field" name="icon" maxlength="16" placeholder="📁" [(ngModel)]="icon" /></label>
          <label>Nom<input class="field" name="name" required maxlength="60" [(ngModel)]="name" /></label>
        </div>
        <label>Description<input class="field" name="description" maxlength="500" [(ngModel)]="description" /></label>
        <p class="meta-line">
          Les modules Électronique, Home Assistant, Bricolage et Satisfactory gardent leur pictogramme « plan » ; les autres affichent l'emoji.
        </p>
        <footer class="dialog-foot">
          @if (module(); as m) {
            <button type="button" class="btn btn-danger" (click)="remove(m)" [disabled]="busy()">Supprimer</button>
            <button type="button" class="btn btn-secondary" (click)="archive(m)" [disabled]="busy()">
              {{ m.archived ? 'Réafficher' : 'Archiver' }}
            </button>
          }
          <span class="spacer"></span>
          <button type="submit" class="btn btn-primary" [disabled]="busy() || !name.trim()">Enregistrer</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class ModuleDialogComponent implements OnInit {
  private readonly store = inject(StoreService);
  readonly module = input<Module | null>(null);
  readonly closed = output<void>();

  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected readonly busy = signal(false);
  protected name = '';
  protected description = '';
  protected icon = '';

  constructor() {
    afterNextRender(() => this.dlg().nativeElement.showModal());
  }

  ngOnInit(): void {
    const m = this.module();
    this.name = m?.name ?? '';
    this.description = m?.description ?? '';
    this.icon = m?.icon ?? '📁';
  }

  protected backdrop(e: MouseEvent): void {
    if (e.target === this.dlg().nativeElement) this.dlg().nativeElement.close();
  }

  private async run(fn: () => Promise<boolean>): Promise<void> {
    this.busy.set(true);
    const ok = await fn();
    this.busy.set(false);
    if (ok) this.dlg().nativeElement.close();
  }

  protected save() {
    return this.run(() =>
      this.store.saveModule(this.module()?.id ?? null, {
        name: this.name.trim(),
        description: this.description.trim(),
        icon: this.icon.trim() || '📁',
      }),
    );
  }

  protected archive(m: Module) {
    return this.run(() => this.store.saveModule(m.id, { archived: !m.archived }));
  }

  protected remove(m: Module) {
    const n = m.open_count + m.done_count;
    const extra = n ? ` et ses ${n} tâche${n > 1 ? 's' : ''}` : '';
    if (!confirm(`Supprimer définitivement le module « ${m.name} »${extra} ? (Archiver le masque sans rien perdre.)`)) return;
    return this.run(() => this.store.deleteModule(m));
  }
}
