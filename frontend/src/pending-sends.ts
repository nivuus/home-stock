/** The count of writes still waiting for the network, as the panel shows it
 *  under a screen's header. The text is French, like the rest of the UI. */
export function pendingSendsText(count: number): string {
  return `${count} envoi${count > 1 ? 's' : ''} en attente de réseau`;
}
