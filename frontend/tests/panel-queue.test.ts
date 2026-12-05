/** The panel's queue controller. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueueController } from '../src/panel/queue';

describe('panel queue controller', () => {
  afterEach(() => window.localStorage.clear());

  it('keeps its queue across a reconnect: a write awaited before still settles', async () => {
    const host = { addController: vi.fn(), removeController: vi.fn(), requestUpdate: vi.fn(),
                   updateComplete: Promise.resolve(true) };
    let online = false;
    const send = vi.fn(async () => { if (!online) throw new Error('network'); return 'ok'; });
    const queue = new QueueController(host, send);
    queue.hostConnected();
    const first = queue.file!;
    const tracked = first.ajouter('home_stock/session/finish', { session_id: 7 }); // policy: allow-fr
    await first.rejouer(); // policy: allow-fr
    // Moved in the DOM (HA re-parents panels): disconnected, then connected.
    queue.hostDisconnected();
    queue.hostConnected();
    expect(queue.file).toBe(first);
    online = true;
    queue.replay();
    await expect(tracked.settled).resolves.toEqual({ sent: true, response: 'ok' });
  });
});
