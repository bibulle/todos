import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, type OnInit, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Attachment } from '../models';

/** Côté le plus long des photos après réduction (#27). */
export const MAX_IMAGE_SIDE = 1600;
const MAX_BYTES = 10 * 1024 * 1024;

/** Dimensions réduites pour que le plus grand côté fasse au plus `max` (proportions gardées). */
export function fitSize(w: number, h: number, max = MAX_IMAGE_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

/**
 * Réduit une photo (JPEG/PNG/WebP) en JPEG de MAX_IMAGE_SIDE px max. Renvoie le fichier d'origine si le
 * navigateur ne sait pas la décoder (HEIC…) ou si elle est déjà petite.
 */
export async function shrinkImage(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { w, h } = fitSize(bmp.width, bmp.height);
    if (w === bmp.width && file.size < 1_500_000) {
      bmp.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function jpegName(name: string): string {
  return name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
}

@Component({
  selector: 'app-attachments',
  template: `
    <section class="attachments" role="group" aria-labelledby="att-head">
      <div class="att-head" id="att-head">Photos et fichiers{{ items().length ? ' — ' + items().length : '' }}</div>
      @if (items().length) {
        <ul class="att-list">
          @for (a of items(); track a.id) {
            <li class="att" [attr.data-att]="a.filename">
              <a [href]="url(a)" target="_blank" rel="noopener" [title]="a.filename + ' (' + kb(a.size) + ')'">
                @if (a.mime.startsWith('image/')) {
                  <img [src]="url(a)" [alt]="a.filename" loading="lazy" />
                } @else {
                  <span class="att-file">📄<small>{{ a.filename }}</small></span>
                }
              </a>
              <button type="button" class="icon-btn att-del" (click)="remove(a)" [attr.aria-label]="'Supprimer ' + a.filename">✕</button>
            </li>
          }
        </ul>
      }
      <div class="att-actions">
        <label class="btn btn-secondary">
          📷 Photo
          <input type="file" accept="image/*" capture="environment" hidden (change)="pick($event)" aria-label="Prendre une photo" />
        </label>
        <label class="btn btn-secondary">
          📎 Fichier
          <input type="file" accept="image/*,application/pdf" multiple hidden (change)="pick($event)" aria-label="Joindre un fichier" />
        </label>
        @if (busy()) {
          <span class="meta-line">Envoi…</span>
        }
      </div>
      @if (error()) {
        <p class="att-error" role="alert">{{ error() }}</p>
      }
    </section>
  `,
  styles: `
    .att-list { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 0 0 8px; padding: 0; }
    .att { position: relative; }
    .att img, .att-file { display: flex; width: 84px; height: 84px; object-fit: cover; border: 1px solid var(--line-strong); border-radius: 3px; color: var(--paper); }
    .att-file { flex-direction: column; align-items: center; justify-content: center; font-size: 28px; text-decoration: none; overflow: hidden; }
    .att-file small { font-size: 10px; max-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .att-del { position: absolute; top: -6px; right: -6px; background: var(--blue-deep); border-radius: 50%; }
    .att-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .att-actions label { cursor: pointer; }
    .att-error { color: var(--danger); margin: 6px 0 0; }
  `,
})
export class AttachmentsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly taskId = input.required<number>();
  protected readonly items = signal<Attachment[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  ngOnInit(): void {
    void this.load();
  }

  protected url(a: Attachment): string {
    return `/api/attachments/${a.id}`;
  }

  protected kb(n: number): string {
    return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`;
  }

  private async load(): Promise<void> {
    try {
      this.items.set(await firstValueFrom(this.http.get<Attachment[]>(`/api/tasks/${this.taskId()}/attachments`)));
    } catch {
      /* la tâche reste éditable */
    }
  }

  protected async pick(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    this.busy.set(true);
    this.error.set('');
    try {
      for (const f of files) {
        const blob = await shrinkImage(f);
        if (blob.size > MAX_BYTES) throw new Error(`« ${f.name} » est trop lourd (10 Mo max).`);
        const name = blob === f ? f.name : jpegName(f.name);
        const type = blob.type || f.type || 'application/octet-stream';
        const a = await firstValueFrom(
          this.http.post<Attachment>(`/api/tasks/${this.taskId()}/attachments`, blob, {
            params: { name },
            headers: { 'Content-Type': type },
          }),
        );
        this.items.update((l) => [...l, a]);
      }
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse ? String(err.error?.error ?? err.statusText) : err instanceof Error ? err.message : 'Envoi impossible',
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(a: Attachment): Promise<void> {
    if (!confirm(`Supprimer « ${a.filename} » ?`)) return;
    try {
      await firstValueFrom(this.http.delete(`/api/attachments/${a.id}`));
      this.items.update((l) => l.filter((x) => x.id !== a.id));
    } catch (err) {
      this.error.set(err instanceof HttpErrorResponse ? String(err.error?.error ?? err.statusText) : 'Suppression impossible');
    }
  }
}
