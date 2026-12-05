/** Accès à Home Assistant depuis un panneau enregistré.
 *
 *  HA passe l'objet `hass` au composant : la connexion websocket et
 *  l'authentification sont déjà les siennes. On ne lit aucun jeton, on n'ouvre
 *  aucune seconde session.
 */
import type { MoneyFormat } from './money';

export type Hass = {
  connection: {
    sendMessagePromise<T>(message: object): Promise<T>;
    subscribeMessage<T>(rappel: (event: T) => void, message: object): Promise<() => void>;
  };
  language: string;
  /** The profile's locale (Home Assistant frontend `hass.locale`). */
  locale?: { language: string };
  /** `currency` is the ISO 4217 code from General settings; `time_zone`
   *  the household's IANA zone, in which instants are shown. */
  config: { currency: string; time_zone?: string };
  /** The sidebar mode the user chose (Home Assistant frontend
   *  `hass.dockedSidebar`): read by the header's menu-button fallback. */
  dockedSidebar?: 'docked' | 'always_hidden' | 'auto';
  /** True in Home Assistant's kiosk mode, where no sidebar toggle shows. */
  kioskMode?: boolean;
  /** L'appel de service de Home Assistant, tel que le composant custom le
   *  reçoit déjà dans `hass` — aucune requête REST, aucun jeton à part. Ne
   *  sert aujourd'hui qu'à `home_stock.resync_off` (écran Réglages) : ce
   *  service n'a pas d'équivalent websocket, un appel de service est le seul
   *  moyen de le déclencher depuis le panneau. */
  callService(domain: string, service: string, serviceData?: Record<string, unknown>): Promise<unknown>;
  /** Home Assistant's authenticated fetch (frontend `src/types.ts`,
   *  `fetchWithAuth(path, init)`): it refreshes an expired access token
   *  before sending, then adds the authorization header. Its only use is the
   *  receipt photo upload, an HTTP view (`/api/media_source/local_source/upload`)
   *  rather than a websocket command. Reading `hass.auth.data.access_token`
   *  directly is what this replaces: that token is never refreshed, so a
   *  panel left open past its lifetime got a 401. */
  fetchWithAuth(path: string, init?: RequestInit): Promise<Response>;
  /** Ce que Home Assistant ne remplace QUE quand le thème bouge. L'objet
   *  `hass`, lui, est remplacé à chaque changement d'état de la maison —
   *  plusieurs fois par seconde sur la tablette de la cuisine. Le panneau
   *  compare ces deux références pour ne recalculer les couleurs de texte
   *  qu'à bon escient (voir `panneau.ts`, `themeAChange`). */
  themes?: { darkMode?: boolean };
  selectedTheme?: unknown;
};

export class Connexion {
  constructor(private hass: Hass) {}

  private moneyFormat?: MoneyFormat;

  /** How to write an amount for this person: see `money.ts`. The same object
   *  while locale and currency stay the same, so a screen bound to it is not
   *  re-rendered on every `hass` update. */
  money(): MoneyFormat {
    const locale = this.hass.locale?.language ?? this.hass.language;
    const currency = this.hass.config.currency;
    if (this.moneyFormat?.locale !== locale || this.moneyFormat.currency !== currency) {
      this.moneyFormat = { locale, currency };
    }
    return this.moneyFormat;
  }

  appeler<T>(type: string, charge: object = {}): Promise<T> {
    return this.hass.connection.sendMessagePromise<T>({ type, ...charge });
  }

  /** S'abonne au résumé : le stock bouge sur le téléphone pendant qu'on range. */
  abonner<T>(rappel: (resume: T) => void): Promise<() => void> {
    return this.hass.connection.subscribeMessage<T>(rappel, { type: 'home_stock/subscribe' });
  }

  /** Appelle un service Home Assistant (pas une commande websocket du
   *  domaine) — voir `home_stock.resync_off`, qui n'existe que sous cette
   *  forme (spec 13 : un service, pas une commande websocket). */
  appelerService(domaine: string, service: string, donnees: Record<string, unknown> = {}): Promise<unknown> {
    return this.hass.callService(domaine, service, donnees);
  }

  /** Téléverse une image dans un dossier de `media/` et rend le
   *  `media_content_id` que Home Assistant lui donne.
   *
   *  Le composant n'écrit AUCUNE vue HTTP : celle-ci est fournie par Home
   *  Assistant, plafonne à 20 Mo, refuse ce qui n'est pas une image, et
   *  exige un compte administrateur. Un refus de sa part remonte tel quel —
   *  l'écran le traduit en français.
   */
  async televerserMedia(fichier: File, dossier: string): Promise<string> {
    const corps = new FormData();
    corps.append('media_content_id', dossier);
    corps.append('file', fichier);
    const reponse = await this.hass.fetchWithAuth('/api/media_source/local_source/upload', {
      method: 'POST',
      body: corps,
    });
    if (!reponse.ok) throw new Error(String(reponse.status));
    const rendu = (await reponse.json()) as { media_content_id: string };
    return rendu.media_content_id;
  }
}
