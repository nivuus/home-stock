/** Correcting a journal line. The journal never hides a mistake: the wrong
 *  line stays visible, struck through, with its reversal right below it.
 *  That is what lets anyone understand, six months later, why a day carries
 *  a negative value.
 *
 *  Correcting takes TWO taps, and the detail says BEFORE, in plain words,
 *  what the correction will do: that it cancels 200 g of pasta (310 kcal,
 *  €0.42) and puts 200 g back into the batch of 2026-08-14. An irreversible
 *  operation that does not announce itself is one triggered by mistake.
 *
 *  A Lit reactive controller rather than a child element: it renders inside
 *  the journal's own shadow root, under the line it corrects, with the
 *  journal's styles. */
import { html, nothing, type ReactiveController, type ReactiveControllerHost } from 'lit';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { formatNumber } from '../nombres';
import { formatMoney, type MoneyFormat } from '../money';
import { formatInstantDay } from '../dates';
import type { ApercuCorrection, EntreeJournal } from './journal-model';
import '../shell/ui/hs-spinner';

/** What the journal lends its corrections. */
export type CorrectionsHost = ReactiveControllerHost & HTMLElement & {
  connexion?: Connexion;
  /** The offline queue. Correcting is a write like any other: it is often
   *  done from the kitchen, where the network is no better than in a shop. */
  file?: FileAttente;
  money?: MoneyFormat;
  /** Home Assistant's time zone: the day a batch entered the stock. */
  timeZone?: string;
};

export class MovementCorrections implements ReactiveController {
  /** The id of the line whose detail is open, and what the server says a
   *  correction would do to it. */
  private openId: number | null = null;
  private preview: ApercuCorrection | null = null;
  /** What the first tap armed: a line, or a whole meal. The command TYPE is
   *  not stored here: it is spelled out at the moment of sending. The
   *  offline-queue contract is checked by scanning the sources, and a
   *  command passed through a variable would be invisible to it. */
  private armed: { cible: 'mouvement' | 'repas'; id: number } | null = null;

  constructor(private readonly host: CorrectionsHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  isOpen(entry: EntreeJournal): boolean {
    return this.openId === entry.id;
  }

  /** Opens the detail and asks the server what the correction would do. The
   *  panel never COMPUTES it: the quantity given back, the batch it goes to
   *  and any refusal are facts only the server knows. */
  async toggle(entry: EntreeJournal): Promise<void> {
    if (this.openId === entry.id) {
      this.openId = null;
      this.host.requestUpdate();
      return;
    }
    this.openId = entry.id;
    this.preview = null;
    this.armed = null;
    this.host.requestUpdate();
    const connexion = this.host.connexion;
    if (!connexion) return;
    try {
      this.preview = await connexion.appeler<ApercuCorrection>(
        'home_stock/movement/correction_preview', { movement_id: entry.id });
    } catch {
      // The detail stays open and empty: better than a screen that closes on
      // its own without saying why.
      this.preview = null;
    }
    this.host.requestUpdate();
  }

  private write(type: string, payload: Record<string, unknown>): void {
    const file = this.host.file;
    if (!file) return;
    file.add(type, payload);
    this.host.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
    void file.rejouer();
  }

  private confirm(): void {
    const armed = this.armed;
    if (!armed) return;
    if (armed.cible === 'mouvement') {
      this.write('home_stock/movement/correct', { movement_id: armed.id });
    } else {
      this.write('home_stock/meal/correct', { meal_id: armed.id });
    }
    this.armed = null;
    this.openId = null;
    this.host.requestUpdate();
  }

  private arm(armed: { cible: 'mouvement' | 'repas'; id: number } | null): void {
    this.armed = armed;
    this.host.requestUpdate();
  }

  render() {
    const preview = this.preview;
    if (!preview) {
      return html`<div class="detail"><hs-spinner label="Chargement…"></hs-spinner></div>`;
    }
    const money = this.host.money!;
    const batch = preview.batch_entered_at
      ? ` et remet ${formatNumber(preview.quantity, money.locale)} ${preview.base_unit ?? ''} `
        + `dans le lot du ${formatInstantDay(preview.batch_entered_at, money.locale, this.host.timeZone)}`
      : '';
    const figures = [
      preview.kcal === null ? null : `${Math.round(preview.kcal)} kcal`,
      preview.cost === null ? null : formatMoney(preview.cost, money),
    ].filter(Boolean).join(', ');
    return html`
      <div class="detail">
        <p class="annonce">${
          `Annule ${formatNumber(preview.quantity, money.locale)} ${preview.base_unit ?? ''} `
          + `de ${preview.product_name ?? ''}`
          + (figures ? ` — ${figures}` : '') + batch + '.'
        }</p>
        ${preview.refusal ? html`<p class="refus">${preview.refusal}</p>` : nothing}
        ${this.armed ? html`
          <button class="confirmer-correction hs-primary hs-full" @click=${() => this.confirm()}>
            Confirmer
          </button>
          <button class="annuler-correction hs-neutral hs-full"
            @click=${() => this.arm(null)}>Annuler</button>
        ` : html`
          ${preview.correctable ? html`
            <button class="corriger hs-primary hs-full" @click=${() => {
              this.arm({ cible: 'mouvement', id: preview.movement_id });
            }}>Corriger</button>
          ` : nothing}
          ${!preview.correctable && preview.meal_id ? html`
            <button class="corriger-repas hs-primary hs-full" @click=${() => {
              this.arm({ cible: 'repas', id: preview.meal_id! });
            }}>Corriger le repas</button>
          ` : nothing}
        `}
      </div>
    `;
  }
}
