import { Component, inject } from '@angular/core';
import { DashboardComponent } from './dashboard/dashboard.component';
import { LoginComponent } from './login.component';
import { StoreService } from './store.service';

@Component({
  selector: 'app-root',
  imports: [DashboardComponent, LoginComponent],
  template: `
    @switch (store.authed()) {
      @case (true) {
        <app-dashboard />
      }
      @case (false) {
        <app-login />
      }
      @default {
        <div class="sheet"><p class="loading">Chargement…</p></div>
      }
    }
    @if (store.newVersion(); as v) {
      <div class="update-banner" role="status">
        <span>Nouvelle version <b>{{ v }}</b> disponible</span>
        <button type="button" class="btn btn-primary" (click)="store.updateNow()">Mettre à jour</button>
      </div>
    }
    @if (store.toast(); as t) {
      <div class="toast" role="status">
        <span>{{ t.message }}</span>
        @if (t.action; as a) {
          <button type="button" class="linkish" (click)="a.run(); store.toast.set(null)">{{ a.label }}</button>
        }
      </div>
    }
  `,
})
export class App {
  protected readonly store = inject(StoreService);

  constructor() {
    void this.store.init();
  }
}
