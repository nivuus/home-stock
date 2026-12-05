/** The unit-conversion offer of the item sheet: when the server proposes to
 *  move a product counted by the piece to grams or millilitres, show what it
 *  would touch (a dry run), then apply it on a second tap.
 *
 *  A Lit reactive controller rather than a child element: it renders into the
 *  sheet's own shadow root, so the sheet's styles and its tests see the same
 *  DOM as before the split. It owns its state and nothing else of the sheet. */
import { html, nothing, type ReactiveController, type ReactiveControllerHost } from 'lit';
import type { Connexion } from '../connexion';
import { errorMessage, type OffreConversion, type RapportConversion } from './fiche-model';

/** The offer's French texts, one single-line string each. */
function offerText(offer: OffreConversion): string {
  return `Passer de pièce à ${offer.to_unit} — 1 unité = ${offer.reference_quantity} ${offer.to_unit}`;
}

function reportText(report: RapportConversion): string {
  const touched = `${report.articles} article(s), ${report.batches} lot(s), ${report.movements} mouvement(s) concernés`;
  const reweighed = report.articles_using_reference.length;
  const tail = reweighed
    ? `— dont ${reweighed} article(s) qui seront re-pesé(s) avec un poids de référence estimé, faute de poids propre.`
    : '.';
  return `${touched} ${tail}`;
}

const SHOW_EFFECT_LABEL = "Voir l'effet du changement d'unité";

export class UnitConversionOffer implements ReactiveController {
  private report: RapportConversion | null = null;
  private error: string | null = null;

  constructor(private readonly host: ReactiveControllerHost,
              private readonly connexion: () => Connexion | undefined) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** A new scan: forget the previous product's report. */
  reset(): void {
    this.report = null;
    this.error = null;
  }

  private async convert(offer: OffreConversion, dryRun: boolean): Promise<void> {
    const connexion = this.connexion();
    if (!connexion) return;
    this.error = null;
    this.host.requestUpdate();
    try {
      this.report = await connexion.appeler<RapportConversion>(
        'home_stock/product/convert_unit', {
          product_id: offer.product_id, to_unit: offer.to_unit,
          reference_quantity: offer.reference_quantity, dry_run: dryRun,
        });
    } catch (err) {
      this.error = errorMessage(err);
    }
    this.host.requestUpdate();
  }

  render(offer: OffreConversion | null) {
    if (!offer) return nothing;
    const report = this.report;
    return html`
      <section class="conversion-offre">
        <p>${offerText(offer)}</p>
        ${report ? html`
          <p class="rapport-conversion">${reportText(report)}</p>
          ${report.applied
            ? html`<p class="conversion-appliquee">Conversion appliquée.</p>`
            : html`<button class="appliquer-conversion hs-primary hs-full"
                @click=${() => this.convert(offer, false)}>
                Appliquer la conversion
              </button>`}
        ` : html`<button class="voir-effet hs-primary hs-full" @click=${() => this.convert(offer, true)}>
            ${SHOW_EFFECT_LABEL}
          </button>`}
        ${this.error ? html`<p class="erreur-conversion hs-error">${this.error}</p>` : nothing}
      </section>
    `;
  }
}
