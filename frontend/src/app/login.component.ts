import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { StoreService } from './store.service';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <div class="sheet login">
      <form class="titleblock login-card" (ngSubmit)="submit()">
        <div>
          <h1>Tâches</h1>
          <div class="sub">CARNET DE BORD — ACCÈS RÉSERVÉ</div>
        </div>
        <input
          class="field"
          type="password"
          name="password"
          placeholder="Mot de passe"
          autocomplete="current-password"
          required
          [(ngModel)]="password"
          [disabled]="busy()"
        />
        <button class="btn btn-primary" type="submit" [disabled]="busy() || !password">Se connecter</button>
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
      </form>
    </div>
  `,
})
export class LoginComponent {
  private readonly store = inject(StoreService);
  protected password = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  async submit(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.store.login(this.password);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Échec de connexion');
    } finally {
      this.busy.set(false);
    }
  }
}
