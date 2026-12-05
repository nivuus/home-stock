/** Sonder une feuille de style d'un composant Lit, sans se mentir.
 *
 *  Le piège que ce module supprime : `expect(feuille).toContain('min-height:
 *  var(--hs-touch)')` cherche la déclaration N'IMPORTE OÙ dans la feuille
 *  concaténée. Une seule autre règle qui la porte — et il y en a toujours une
 *  — suffit à garder le test vert pendant que le bouton visé retombe à 20 px.
 *  Sonde du 2026-08-22 : cinq tests de cible tactile réduits à `min-height:
 *  20px` sur leur bouton restaient tous verts.
 *
 *  La parade est celle que `tests/catalogue.test.ts` et
 *  `tests/shell-enveloppes.test.ts` emploient déjà : ISOLER la règle avant de
 *  la sonder. Ici, en tenant compte des listes de sélecteurs
 *  (`.valider-repas, .annuler-repas { … }`), que ces regex écrites à la main
 *  ratent une fois sur deux.
 */

/** La feuille d'un composant, concaténée. `static styles` est un tableau
 *  `[tokens, css\`…\`]` depuis la Task 6 : il n'y a pas de `.cssText` unique à
 *  lire. */
export function feuilleDe(composant: unknown): string {
  const styles = (composant as { styles?: unknown }).styles;
  return [styles].flat().map((s) => (s as { cssText: string }).cssText).join('\n');
}

/** La feuille de l'élément personnalisé `balise`, tel qu'il est enregistré. */
export function feuilleDeLaBalise(balise: string): string {
  const classe = customElements.get(balise);
  if (!classe) throw new Error(`Balise non enregistrée : ${balise}`);
  return feuilleDe(classe);
}

/** Le corps de la règle dont la liste de sélecteurs contient EXACTEMENT
 *  `selecteur`. Rend `''` si aucune règle ne le porte — l'appelant doit alors
 *  échouer, un sélecteur renommé étant précisément la régression à voir. */
export function regleDe(feuille: string, selecteur: string): string {
  // `[^{}]+\{[^{}]*\}` ignore naturellement les enveloppes @media : leur
  // en-tête est suivi d'un `{`, jamais d'un corps sans accolade, et les règles
  // qu'elles contiennent sont retrouvées une à une.
  // Comments go first: one placed before a rule would otherwise read as part
  // of its selector list, and one inside a body as part of a declaration.
  const sansCommentaires = feuille.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const regle of sansCommentaires.match(/[^{}]+\{[^{}]*\}/g) ?? []) {
    const [tete, corps] = regle.split('{');
    if (tete.split(',').some((s) => s.trim() === selecteur)) return corps;
  }
  return '';
}

/** The value of `property` in a rule body isolated by `regleDe`, or `''`
 *  when the rule does not declare it. */
export function declarationValue(body: string, property: string): string {
  for (const declaration of body.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    if (declaration.slice(0, colon).trim() === property) return declaration.slice(colon + 1).trim();
  }
  return '';
}

/** The custom properties a sheet declares on `:host`: the `tokens.ts` table,
 *  read from the source rather than copied into a test. */
export function hostVariables(sheet: string): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const declaration of regleDe(sheet, ':host').split(';')) {
    const colon = declaration.indexOf(':');
    const name = declaration.slice(0, colon).trim();
    if (colon > 0 && name.startsWith('--')) variables[name] = declaration.slice(colon + 1).trim();
  }
  return variables;
}

/** Resolves `var(--x, fallback)` the way a browser computes it: the variable
 *  when defined, else its fallback, recursively. jsdom does not; without this
 *  a contrast test could only read constants written in the test itself, and
 *  could never fail. */
export function resolveVar(value: string, variables: Record<string, string>, depth = 0): string {
  const text = value.trim();
  if (!text.startsWith('var(')) return text;
  if (depth > 20) throw new Error(`Circular variables: ${value}`);
  let level = 0;
  let comma = -1;
  let end = -1;
  for (let i = 4; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(') level += 1;
    else if (c === ')') {
      if (level === 0) { end = i; break; }
      level -= 1;
    } else if (c === ',' && level === 0 && comma < 0) comma = i;
  }
  const name = text.slice(4, comma >= 0 ? comma : end).trim();
  if (name in variables) return resolveVar(variables[name], variables, depth + 1);
  if (comma < 0) return '';
  return resolveVar(text.slice(comma + 1, end), variables, depth + 1);
}
