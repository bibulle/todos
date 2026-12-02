import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import type { Module, ModulePatch, Task, TaskPatch } from './models';

/** Erreur d'API avec le message renvoyé par le serveur. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  private async run<T>(obs: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(obs);
    } catch (e) {
      if (e instanceof HttpErrorResponse) {
        const msg = (e.error && typeof e.error === 'object' && e.error.error) || (e.status === 0 ? 'Serveur injoignable' : e.statusText);
        throw new ApiError(e.status, String(msg));
      }
      throw e;
    }
  }

  me() {
    return this.run(this.http.get<{ ok: boolean; version?: string }>('/api/me'));
  }
  login(password: string) {
    return this.run(this.http.post<{ ok: boolean }>('/api/login', { password }));
  }
  logout() {
    return this.run(this.http.post<{ ok: boolean }>('/api/logout', {}));
  }

  modules(archived = false) {
    const params = archived ? new HttpParams().set('archived', '1') : undefined;
    return this.run(this.http.get<Module[]>('/api/modules', { params }));
  }
  createModule(m: ModulePatch) {
    return this.run(this.http.post<Module>('/api/modules', m));
  }
  updateModule(id: number, m: ModulePatch) {
    return this.run(this.http.patch<Module>(`/api/modules/${id}`, m));
  }
  deleteModule(id: number) {
    return this.run(this.http.delete<Module>(`/api/modules/${id}`));
  }

  reorderTasks(moduleId: number, ids: number[]) {
    return this.run(this.http.post<Task[]>('/api/tasks/reorder', { module_id: moduleId, ids }));
  }
  reorderModules(ids: number[]) {
    return this.run(this.http.post<Module[]>('/api/modules/reorder', { ids }));
  }

  tasks(opts: { moduleId?: number; status?: 'open' | 'done' | 'all'; q?: string; limit?: number } = {}) {
    let params = new HttpParams().set('status', opts.status ?? 'open');
    if (opts.moduleId != null) params = params.set('module_id', opts.moduleId);
    if (opts.q) params = params.set('q', opts.q);
    if (opts.limit) params = params.set('limit', opts.limit);
    return this.run(this.http.get<Task[]>('/api/tasks', { params }));
  }
  createTask(t: { module_id: number; title: string; notes?: string; due_date?: string | null }) {
    return this.run(this.http.post<Task>('/api/tasks', t));
  }
  updateTask(id: number, t: TaskPatch) {
    return this.run(this.http.patch<Task>(`/api/tasks/${id}`, t));
  }
  deleteTask(id: number) {
    return this.run(this.http.delete<Task>(`/api/tasks/${id}`));
  }
}
