/** The panel's offline queue: one `FileAttente` for every screen, the count
 *  of writes waiting shown in the header, and the banner for a write the
 *  server refused (or a read a route asked for that came back empty).
 *
 *  Replayed when the panel connects (writes left by an earlier page) and
 *  when the network comes back. No caller waits on those generic replays:
 *  each queued write carries its own promises (see `FileAttente.ajouter`). */
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { FileAttente, type Envoyeur } from '../file-attente';

export class QueueController implements ReactiveController {
  file?: FileAttente;
  /** Writes waiting for the network. */
  pending = 0;
  /** The last refusal or failed read, in French, until acknowledged. */
  error: string | null = null;

  constructor(private readonly host: ReactiveControllerHost, private readonly send: Envoyeur) {
    host.addController(this);
  }

  hostConnected(): void {
    // Once: a reconnect (HA re-parents its panels) must keep the queue whose
    // writes screens and controllers still await.
    this.file ??= new FileAttente(window.localStorage, this.send, (_action, message) => this.report(message));
    this.pending = this.file.taille(); // policy: allow-fr (existing queue API)
    this.replay();
    window.addEventListener('online', this.replay);
  }

  hostDisconnected(): void {
    window.removeEventListener('online', this.replay);
  }

  /** Sends what waits, then recounts. */
  replay = (): void => {
    void this.file?.rejouer().then(() => this.changed()); // policy: allow-fr
  };

  /** A screen wrote to the queue (`file-changee`): recount. */
  changed = (): void => {
    if (!this.file) return;
    this.pending = this.file.taille(); // policy: allow-fr
    this.host.requestUpdate();
  };

  report(message: string): void {
    this.error = message;
    this.host.requestUpdate();
  }

  acknowledge = (): void => {
    this.error = null;
    this.host.requestUpdate();
  };
}
