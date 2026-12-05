"""The last trip still waiting for its receipt photo: `session/last_finished`.

The Courses tab offers « Photographier le ticket » for the trip it has just
finished, but only in memory. After a reload, or on another device, this
read brings that offer back, tied to the trip by its id.

Only the LATEST trip is considered: a new trip started since, or a receipt
attached to it (a discarded one does not count), ends the offer. A trip
abandoned at the shop (closed with nothing ever put away) went through no
till, so it has no receipt to photograph. A trip that left lines to put
away later did go through it (`to_store`).

A read: no service pair, as for `session/unstored`.
"""
from __future__ import annotations

from typing import Any, Final

import voluptuous as vol
from homeassistant.components import websocket_api

from .const import DOMAIN
from .storage import repositories as repo

COMMAND: Final = "home_stock/session/last_finished"


def last_finished(conn) -> dict[str, Any] | None:
    """`{session_id, store, finished_at, total}` or None. `finished_at` is the
    moment the trip left the shop, stored naive UTC like every timestamp."""
    row = conn.execute(
        """
        SELECT s.id, s.store, s.closed_at, s.state FROM shopping_session s
        WHERE s.id = (SELECT MAX(id) FROM shopping_session)
          AND s.closed_at IS NOT NULL
          AND (s.state = 'to_store' OR EXISTS (
                SELECT 1 FROM shopping_line l
                WHERE l.session_id = s.id AND l.stored_at IS NOT NULL))
          AND NOT EXISTS (
                SELECT 1 FROM receipt r
                WHERE r.session_id = s.id AND r.state != 'discarded')
        """).fetchone()
    if row is None:
        return None
    return {"session_id": row["id"], "store": row["store"], "finished_at": row["closed_at"],
            "total": repo.session_totals(conn, row["id"])["total"]}


@websocket_api.websocket_command({vol.Required("type"): COMMAND})
@websocket_api.async_response
async def session_last_finished(hass, connection, msg) -> None:
    """The latest finished trip with no receipt yet, or null."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        connection.send_error(msg["id"], "not_loaded", "Le garde-manger n'est pas configuré.")
        return
    conn = entries[0].runtime_data.manager.db.read()
    connection.send_result(msg["id"], await hass.async_add_executor_job(last_finished, conn))
