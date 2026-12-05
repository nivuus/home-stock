/** The « Magasins et parcours » section of the settings: the known stores,
 *  the route learnt in each one, and merging two shop signs.
 *
 *  The learnt order lives PER STORE; the global aisle order stays the
 *  fallback for an aisle never seen there. A Lit reactive controller rather
 *  than a child element: it renders inside the settings' own shadow root,
 *  so its rows share the settings' styles and tests. */
import { css, html, nothing, type ReactiveController, type ReactiveControllerHost } from 'lit';
import type { Connexion } from '../connexion';
import type { Store as Magasin } from '../courses-etat';
import { moveItem, type ParcoursMagasin } from './reglages-model';
import '../shell/ui/hs-icon-button';
import '../shell/ui/hs-spinner';

const PINNED = 'épinglé';

export type StoresHost = ReactiveControllerHost & { connexion?: Connexion };

export class StoresSection implements ReactiveController {
  private stores: Magasin[] = [];
  private openId: number | null = null;
  private route: ParcoursMagasin | null = null;
  /** The merge armed by the first tap: the second confirms. Two taps,
   *  because merging reassigns sessions and prices. */
  private mergeArmed: number | null = null;
  private mergeError: string | null = null;

  constructor(private readonly host: StoresHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** Set by the settings' own load. */
  set magasins(stores: Magasin[]) {
    this.stores = stores;
    this.host.requestUpdate();
  }

  /** Applies a state change and re-renders the settings. */
  private change(apply: () => void): void {
    apply();
    this.host.requestUpdate();
  }

  private async open(store: Magasin): Promise<void> {
    this.change(() => { this.mergeArmed = null; this.mergeError = null; });
    if (this.openId === store.id) {
      this.change(() => { this.openId = null; this.route = null; });
      return;
    }
    this.change(() => { this.openId = store.id; this.route = null; });
    const connexion = this.host.connexion;
    if (!connexion) return;
    const route = await connexion.appeler<ParcoursMagasin>(
      'home_stock/store/aisles', { store_id: store.id });
    this.change(() => { this.route = route; });
  }

  /** Moving an aisle PINS it: the learning will not move it any more. That
   *  is what moving it by hand means. */
  private async move(index: number, step: -1 | 1): Promise<void> {
    const route = this.route;
    const connexion = this.host.connexion;
    if (!route || !connexion) return;
    const order = moveItem(route.aisles, index, step);
    if (order === null) return;
    const moved = await connexion.appeler<ParcoursMagasin>(
      'home_stock/store/reorder_aisles',
      { store_id: route.store_id, aisle_ids: order.map((r) => r.aisle_id) });
    this.change(() => { this.route = moved; });
  }

  /** « Reprendre l'apprentissage »: the row becomes automatic again. A
   *  command of its own: re-pinning every other row does not unpin this
   *  one. */
  private async unpin(aisleId: number): Promise<void> {
    const route = this.route;
    const connexion = this.host.connexion;
    if (!route || !connexion) return;
    const unpinned = await connexion.appeler<ParcoursMagasin>(
      'home_stock/store/unpin_aisle', { store_id: route.store_id, aisle_id: aisleId });
    this.change(() => { this.route = unpinned; });
  }

  private async merge(mergeId: number): Promise<void> {
    const keep = this.stores.find((m) => m.id !== mergeId);
    const connexion = this.host.connexion;
    if (!keep || !connexion) return;
    this.change(() => { this.mergeError = null; });
    try {
      const answer = await connexion.appeler<{ stores: Magasin[] }>(
        'home_stock/store/merge', { keep_id: keep.id, merge_id: mergeId });
      this.stores = answer.stores;
    } catch (err) {
      // The refusal is already in French on the server's side; shown as is,
      // next to the button.
      this.mergeError = (err as Error)?.message ?? 'Fusion impossible.';
    }
    this.change(() => { this.mergeArmed = null; });
  }

  render() {
    if (this.stores.length === 0) return html`<p class="vide">Aucun magasin connu.</p>`;
    return html`
      <ul class="store-list">
        ${this.stores.map((store) => html`
          <li class="magasin">
            <button class="magasin-onglet ${this.openId === store.id ? 'hs-primary' : 'hs-neutral'}"
              aria-pressed=${this.openId === store.id ? 'true' : 'false'}
              @click=${() => { void this.open(store); }}>
              ${store.name}
            </button>
            ${this.stores.length > 1 ? html`
              ${this.mergeArmed === store.id ? html`
                <button class="confirmer-fusion hs-danger"
                  @click=${() => { void this.merge(store.id); }}>Confirmer</button>
                <button class="annuler-fusion hs-neutral"
                  @click=${() => this.change(() => { this.mergeArmed = null; })}>Annuler</button>
              ` : html`
                <button class="fusionner hs-plain"
                  @click=${() => this.change(() => { this.mergeArmed = store.id; })}>Fusionner</button>
              `}
            ` : nothing}
            ${this.openId === store.id ? this.renderRoute() : nothing}
          </li>
        `)}
      </ul>
      ${this.mergeError ? html`<p class="merge-error hs-error">${this.mergeError}</p>` : nothing}
    `;
  }

  private renderRoute() {
    const route = this.route;
    if (!route) {
      return html`<p class="vide chargement-parcours">
        <hs-spinner label="Chargement du parcours…"></hs-spinner></p>`;
    }
    return html`
      <p class="fiabilite">${
        route.reliable
          ? `Ordre appris de ce magasin (${route.observed_sessions} sessions).`
          : `${route.observed_sessions} session${route.observed_sessions > 1 ? 's' : ''}`
            + ` sur ${route.required_sessions} : l’ordre par défaut est encore utilisé.`
      }</p>
      <ul class="store-aisle-list">
        ${route.aisles.map((aisle, index) => html`
          <li class="rayon-magasin ${aisle.source === 'manual' ? 'epingle' : ''}">
            <span class="rayon-magasin-nom">${aisle.aisle_name}</span>
            ${aisle.source === 'manual' ? html`
              <span class="marque-epingle">${PINNED}</span>
              <button class="reprendre-apprentissage hs-plain"
                @click=${() => { void this.unpin(aisle.aisle_id); }}>
                Reprendre l’apprentissage
              </button>
            ` : nothing}
            <hs-icon-button class="monter-rayon-magasin" icon="up" label="Monter ${aisle.aisle_name}"
              ?disabled=${index === 0}
              @click=${() => { void this.move(index, -1); }}></hs-icon-button>
            <hs-icon-button class="descendre-rayon-magasin" icon="down" label="Descendre ${aisle.aisle_name}"
              ?disabled=${index === route.aisles.length - 1}
              @click=${() => { void this.move(index, 1); }}></hs-icon-button>
          </li>
        `)}
      </ul>
    `;
  }
}

export const storesStyles = css`
  .store-list, .store-aisle-list { list-style: none; margin: 0; padding: 0; }
  .magasin, .rayon-magasin {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--hs-space-2);
    padding-block: var(--hs-space-2); border-block-end: 1px solid var(--hs-divider);
  }
  .magasin:last-child, .rayon-magasin:last-child { border-block-end: none; }
  .store-aisle-list { flex-basis: 100%; padding-inline-start: var(--hs-space-3); }
  .magasin-onglet, .fusionner, .confirmer-fusion, .annuler-fusion, .reprendre-apprentissage {
    min-height: var(--hs-touch); min-width: var(--hs-touch); font-size: 0.9rem;
  }
  .magasin-onglet { justify-content: flex-start; }
  .magasin-onglet, .rayon-magasin-nom { flex: 1 1 auto; }
  .marque-epingle { font-size: 0.8rem; color: var(--hs-text-2); }
  .fiabilite { flex-basis: 100%; margin: var(--hs-space-1) 0; font-size: 0.875rem; color: var(--hs-text-2); }
  .chargement-parcours { flex-basis: 100%; display: flex; justify-content: center; }
  .merge-error { font-size: 0.9rem; margin: var(--hs-space-2) 0 0; }
`;
