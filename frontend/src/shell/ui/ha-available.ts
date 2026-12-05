/** `ha-*` elements are NOT registered by our bundle: Home Assistant defines
 *  them, some in `app.js` before our module runs, most in chunks it loads on
 *  demand. `docs/claude/ha-components.md` lists which exist when
 *  `/home-stock` is opened directly (the kitchen tablet) and which only after
 *  a Lovelace dashboard was visited. An unknown element throws nothing: it
 *  renders as an empty `display: inline`, silently. Hence this module, and
 *  the `hs-*` wrappers that render a plain-HTML fallback until the element
 *  is defined. Nothing forces a chunk to load: `loadCardHelpers` does not
 *  exist on a direct open, and when it does everything is already defined. */

type Rappel = () => void;

const abonnes = new Map<string, Rappel[]>();

/** Synchrone, parce que le rendu de Lit l'est : une enveloppe doit décider
 *  MAINTENANT si elle rend `<ha-card>` ou son repli. */
export function isDefined(name: string): boolean {
  return typeof customElements !== 'undefined' && Boolean(customElements.get(name));
}

/** Calls `onDefined` if the element is registered later. One
 *  `customElements.whenDefined` per name, however many instances: there may
 *  be dozens on screen.
 *
 *  Returns an unsubscribe function. On the kitchen tablet, which opens
 *  `/home-stock` directly, `ha-svg-icon` arrives late (the sidebar loads it
 *  asynchronously) and the Lovelace-only elements (`ha-card`,
 *  `ha-menu-button`…) never arrive: every mount would stack a callback that
 *  never resolves if nothing removed it on unmount — a leak growing with
 *  each navigation on a kiosk that runs all day. */
export function whenDefined(name: string, onDefined: Rappel): () => void {
  if (isDefined(name)) return () => {};
  const existants = abonnes.get(name);
  if (existants) {
    existants.push(onDefined);
  } else {
    abonnes.set(name, [onDefined]);
    void customElements.whenDefined(name).then(() => {
      for (const rappel of abonnes.get(name) ?? []) rappel();
      abonnes.delete(name);
    });
  }
  return () => {
    const restants = abonnes.get(name);
    if (!restants) return;
    const index = restants.indexOf(onDefined);
    if (index >= 0) restants.splice(index, 1);
    // Ne pas laisser une entrée vide dans la table : sinon
    // `pendingCountForTests` (et tout futur code qui s'y fierait) verrait un
    // nom encore « en attente » alors que plus personne n'écoute.
    if (restants.length === 0) abonnes.delete(name);
  };
}

/** Uniquement pour les tests : l'état ci-dessus est un module singleton. */
export function resetForTests(): void {
  abonnes.clear();
}

/** Uniquement pour les tests : le nombre de noms encore en attente. La purge
 *  de `abonnes` n'est observable par aucune API publique — `whenDefined`
 *  court-circuite sur `isDefined` dès que l'élément existe — et un test qui
 *  prétendrait la vérifier sans y accéder mesurerait autre chose. */
export function pendingCountForTests(): number {
  return abonnes.size;
}
