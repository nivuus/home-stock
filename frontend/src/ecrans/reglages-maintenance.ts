/** The two maintenance sections of the settings: the Open Food Facts resync
 *  and the Grocy migration check (« Bascule »). Both are one button that
 *  starts something on the server and a report of what came back.
 *
 *  A Lit reactive controller rather than a child element: it renders inside
 *  the settings' own shadow root, with its styles and its tests. */
import { css, html, nothing, type ReactiveController, type ReactiveControllerHost } from 'lit';
import type { Connexion } from '../connexion';
import '../shell/ui/hs-spinner';

const CHECK_LABEL = 'Contrôler';
const CHECKING_LABEL = 'Contrôle en cours…';

/** One migration check, as `home_stock/migration/check` returns it. */
export type ControleBascule = {
  code: string;
  label: string;
  grocy_count: number;
  home_count: number;
  gap: number;
  verdict: 'ok' | 'empty' | 'gap' | 'unacknowledged';
  blocking: boolean;
  details: string[];
};

export type RapportBascule = {
  checks: ControleBascule[];
  blocking: string[];
  archive_path: string | null;
  ok: boolean;
};

/** The only messages `home_stock.resync_off` is known to return, already
 *  written in French to be read as is (see `resync_off` in `services.py`).
 *  Anything else, an unexpected Python exception never translated, gets the
 *  generic message rather than being shown raw: the same allow-list idea as
 *  `CODES_DE_REFUS_EN_FRANCAIS` in `file-attente.ts`, for a service call that
 *  carries only a text, no structured error code. */
const MESSAGES_RESYNC_CONNUS: ReadonlySet<string> = new Set([
  'Une resynchronisation Open Food Facts est déjà en cours.',
]);
const MESSAGE_RESYNC_GENERIQUE = "La resynchronisation n'a pas pu être lancée.";
const MESSAGE_CONTROLE_GENERIQUE = "Le contrôle n'a pas pu être lancé.";

/** What each verdict SAYS, in words. `empty` never renders as a success,
 *  and above all never as "gap: 0": a checker that measures nothing and
 *  shows no gap turns a missing datum into a proof of success. */
const VERDICTS: Record<ControleBascule['verdict'], string> = {
  ok: 'conforme',
  empty: "rien mesuré — ce contrôle n'a rien pu comparer",
  gap: 'écart',
  unacknowledged: 'à acquitter, un par un',
};

function messageResyncAffichable(err: unknown): string {
  const text = err && typeof err === 'object' && 'message' in err
    && typeof (err as { message: unknown }).message === 'string'
    ? (err as { message: string }).message : null;
  return text !== null && MESSAGES_RESYNC_CONNUS.has(text) ? text : MESSAGE_RESYNC_GENERIQUE;
}

export type MaintenanceHost = ReactiveControllerHost & { connexion?: Connexion };

export class MaintenanceSections implements ReactiveController {
  private report: RapportBascule | null = null;
  private checking = false;
  private checkError: string | null = null;
  private resyncing = false;
  private resyncMessage: string | null = null;
  private resyncError: string | null = null;

  constructor(private readonly host: MaintenanceHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  private change(apply: () => void): void {
    apply();
    this.host.requestUpdate();
  }

  /** Not through the offline queue: `home_stock.resync_off` is a Home
   *  Assistant SERVICE, not a websocket command, and a resync delayed
   *  offline then replayed hours later would be worse than a plain failure
   *  to retry by hand. */
  private async resync(): Promise<void> {
    const connexion = this.host.connexion;
    if (!connexion || this.resyncing) return;
    this.change(() => { this.resyncing = true; this.resyncMessage = null; this.resyncError = null; });
    try {
      await connexion.appelerService('home_stock', 'resync_off', { all: true });
      this.resyncMessage = 'Resynchronisation lancée en tâche de fond — environ 40 minutes pour tout le catalogue. '
        + 'Les champs corrigés à la main ne sont jamais écrasés.';
    } catch (err) {
      this.resyncError = messageResyncAffichable(err);
    } finally {
      this.change(() => { this.resyncing = false; });
    }
  }

  /** The check goes through the websocket COMMAND, not the service: the
   *  owner runs it twenty times during the migration. `archive: false`
   *  because writing 1 123 rows on every tap would be absurd. */
  private async check(): Promise<void> {
    const connexion = this.host.connexion;
    if (!connexion || this.checking) return;
    this.change(() => { this.checking = true; this.checkError = null; });
    try {
      this.report = await connexion.appeler<RapportBascule>(
        'home_stock/migration/check', { archive: false });
    } catch {
      // A raw Python exception message has no place before the owner's
      // eyes: same allow-list as the resync.
      this.report = null;
      this.checkError = MESSAGE_CONTROLE_GENERIQUE;
    } finally {
      this.change(() => { this.checking = false; });
    }
  }

  renderResync() {
    return html`
      <button class="resynchroniser hs-primary hs-full" ?disabled=${this.resyncing}
        @click=${() => this.resync()}>
        ${this.resyncing ? 'Lancement…' : 'Resynchroniser Open Food Facts'}
      </button>
      ${this.resyncMessage ? html`<p class="message-resync">${this.resyncMessage}</p>` : nothing}
      ${this.resyncError ? html`<p class="error hs-error">${this.resyncError}</p>` : nothing}
    `;
  }

  renderCheck() {
    return html`
      <button class="controler hs-primary hs-full" ?disabled=${this.checking}
        @click=${() => this.check()}>${CHECK_LABEL}</button>
      ${this.renderReport()}
      ${this.checkError ? html`<p class="error hs-error">${this.checkError}</p>` : nothing}
    `;
  }

  private renderReport() {
    if (this.checking) {
      return html`<p class="explication controle-en-cours">
        <hs-spinner label=${CHECKING_LABEL}></hs-spinner> ${CHECKING_LABEL}</p>`;
    }
    const report = this.report;
    if (!report) return nothing;
    const blocking = report.blocking.length;
    return html`
      <p class="verdict-bascule">
        ${blocking === 0
          ? 'Aucun contrôle bloquant : la bascule peut continuer.'
          : `${blocking} contrôles bloquants : ne pas continuer.`}
      </p>
      <ul class="check-list">
        ${report.checks.map((check) => html`
          <li class="controle ${check.blocking ? 'bloquant' : ''}" data-code=${check.code}>
            <span class="controle-code">${check.code}</span>
            <span class="controle-label">${check.label}</span>
            <span class="controle-chiffres">
              ${check.verdict === 'empty'
                ? VERDICTS.empty
                : `${check.grocy_count} chez Grocy, ${check.home_count} ici`
                  + ` — ${VERDICTS[check.verdict]} : ${check.gap}`}
            </span>
            ${check.details.length > 0 ? html`
              <span class="controle-details">${check.details[0]}</span>
            ` : nothing}
          </li>
        `)}
      </ul>
    `;
  }
}

export const maintenanceStyles = css`
  .resynchroniser, .controler { min-height: var(--hs-touch); }
  .message-resync { color: var(--hs-text-2); font-size: 0.875rem; margin: var(--hs-space-2) 0 0; }
  .controle-en-cours { display: flex; align-items: center; gap: var(--hs-space-2); margin-block-start: var(--hs-space-2); }
  .verdict-bascule { margin: var(--hs-space-3) 0 var(--hs-space-1); font-weight: 500; }
  .check-list { list-style: none; margin: 0; padding: 0; }
  .controle {
    display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--hs-space-2);
    padding-block: 6px; border-block-end: 1px solid var(--hs-divider);
    font-size: 0.9rem;
  }
  .controle:last-child { border-block-end: none; }
  .controle-code { font-weight: 700; min-width: 2.5em; }
  .controle-label { flex: 1; min-width: 0; }
  .controle-chiffres { color: var(--hs-text-2); }
  .controle-details { flex-basis: 100%; color: var(--hs-text-2); font-size: 0.85rem; }
  /* No fill under text (spec 6.1 ter): a blocking check's red is a border,
     the text staying --hs-text under the three palettes. */
  .controle.bloquant {
    color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger);
    padding-inline-start: var(--hs-space-2);
  }
  .controle.bloquant .controle-chiffres,
  .controle.bloquant .controle-details { color: var(--hs-text); }
`;
