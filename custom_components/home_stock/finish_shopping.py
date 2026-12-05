"""« Terminer les courses »: stock every scanned line at once, never block.

Each line goes to its product's default location, dated today plus the
product's learned shelf life and marked estimated (no shelf life, no date).
A line whose product has no default location cannot become a batch
(`batch.location_id` is NOT NULL): it is left unstored, listed by
`repo.unstored_lines`, and put away later with `store_line`. Items ticked
on the list leave it, scanned or not; a hand-ticked item creates no stock.
Then the trip is closed through `ShoppingService.close_within`, which
learns the store's route.

All of it is ONE transaction. Once `current_session` only shows an open
trip, a finish interrupted half-way would leave a checked-out trip no
screen shows; rolled back whole, the trip stays open and the finish can be
sent again.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from .shopping import ShoppingError, ShoppingService, _now
from .storage import repositories as repo


def finish_shopping(shopping: ShoppingService, *, today: date,
                    idempotency_key: str | None = None) -> dict[str, Any]:
    """Finish the open trip and say what was done.

    `today` is the household's civil date. Replayed with an
    `idempotency_key` once no trip is open, it answers for the trip closed
    last, recomputed from that trip's lines, and writes nothing. Without a
    key, finishing with no open trip is refused.

    Only the OPEN trip, never one `session/checkout` left `to_store`: a
    replay arriving after its trip was finished would otherwise pick such a
    trip up and stock it. That one closes through `session/close` or its
    last `store_line`, and its lines are in `unstored_lines` meanwhile.
    """
    with shopping.manager.db.write() as conn:
        session = repo.current_session(conn)
        if session is None:
            closed = repo.last_closed_session(conn) if idempotency_key else None
            if closed is None:
                raise ShoppingError("Aucune session de courses en cours.")
            return _outcome(conn, int(closed["id"]))

        session_id = int(session["id"])
        for line in repo.list_lines(conn, session_id, pending_only=True):
            location_id = line["default_location_id"]
            if location_id is None:
                continue
            shelf_life = line["default_shelf_life_days"]
            best_before = (None if shelf_life is None
                           else (today + timedelta(days=int(shelf_life))).isoformat())
            shopping.store_line_within(
                conn, line, location_id=int(location_id), best_before=best_before,
                best_before_estimated=shelf_life is not None)
        repo.remove_checked_items(conn, session_id, at=_now())
        shopping.close_within(conn, session)
        return _outcome(conn, session_id)


def _outcome(conn, session_id: int) -> dict[str, Any]:
    """What the trip ended as, read back from its lines and the list."""
    lines = conn.execute(
        "SELECT id, batch_id, stored_at FROM shopping_line"
        " WHERE session_id = ? ORDER BY id", (session_id,)).fetchall()
    return {
        "session_id": session_id,
        "stored": [{"line_id": int(row["id"]), "batch_id": int(row["batch_id"])}
                   for row in lines if row["stored_at"] is not None],
        "to_store": [int(row["id"]) for row in lines if row["stored_at"] is None],
        "unticked_removed": repo.count_hand_ticked_removed(conn, session_id),
    }
