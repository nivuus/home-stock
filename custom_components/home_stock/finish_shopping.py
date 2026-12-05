"""« Terminer les courses »: stock every scanned line at once, never block.

Each line goes to its product's default location, dated today plus the
product's learned shelf life and marked estimated (no shelf life, no date).
A line whose product has no default location cannot become a batch
(`batch.location_id` is NOT NULL): it is left unstored and the trip stays
`to_store`, listed by `repo.unstored_lines`, until `store_line` puts the
last one away. Items ticked on the list leave it, scanned or not; a
hand-ticked item creates no stock.

All of it is ONE transaction: interrupted half-way, it rolls back whole,
the trip is as it was, and the finish can be sent again.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from .shopping import ShoppingError, ShoppingService, estimated_best_before
from .storage import repositories as repo


def finish_shopping(shopping: ShoppingService, session_id: int, *,
                    today: date) -> dict[str, Any]:
    """Finish trip `session_id` and say what was done.

    `today` is the household's civil date. The trip is named, never guessed:
    a finish replayed by the offline queue after its trip was done must not
    land on whatever trip is open by then.

    - `shopping`: every line is stocked when its product has a default
      location; ticked items leave the list, hand-ticked ones included.
      With nothing left to put away the trip is `done`; otherwise it stays
      `to_store`, out of anyone's way, until its last line is stored.
    - `to_store` (a finish replayed while leftovers wait, or a trip left by
      the old `session/checkout`): the same, for its lines still unstored.
      Only what this trip scanned leaves the list: items ticked by hand
      since then belong to whatever trip is open now.
    - `done`: nothing is written; the answer is read back from its lines.

    Leaving the shop learns the store's route, once (`leave_shop_within`).
    """
    with shopping.manager.db.write() as conn:
        session = repo.get_session(conn, session_id)
        if session is None:
            raise ShoppingError("Cette session de courses n'existe pas.")
        if session["state"] == "done":
            return _outcome(conn, session_id)

        for line in repo.list_lines(conn, session_id, pending_only=True):
            location_id = line["default_location_id"]
            if location_id is None:
                continue
            best_before = estimated_best_before(line["default_shelf_life_days"], today)
            shopping.store_line_within(
                conn, line, location_id=int(location_id), best_before=best_before,
                best_before_estimated=best_before is not None)
        shopping.clear_ticked_within(conn, session_id,
                                     hand_ticked=session["state"] == "shopping")
        if repo.session_totals(conn, session_id)["pending"] == 0:
            shopping.close_within(conn, session)
        elif session["closed_at"] is None:
            shopping.leave_shop_within(conn, session, state="to_store")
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
        # The cart's own figure (unpriced lines count zero), for the panel's
        # recap: never recomputed from the lines on the other side.
        "total": repo.session_totals(conn, session_id)["total"],
    }
