"""How much of a list item the cart holds: the scan's side of the list.

A list item and a cart line meet on the PRODUCT, never on the article (the
list says "yoghurts", the shelf offers a brand). Both quantities are in the
product's base unit: `shopping_list_item.quantity` by its schema (m006),
`shopping_line.quantity` because `store_line_within` stocks it as is, with
no packaging factor.

Kept apart from `repositories.py`, which is already far past this project's
line limit; it imports nothing from it, so `repositories` can import it.
"""
from __future__ import annotations

from typing import Any


def open_trip_scanned(conn) -> dict[int, float]:
    """Per product, what the open (`shopping`) trip has scanned so far.

    Empty when no trip is open: a trip that left the shop is no longer
    anyone's cart.
    """
    return {
        int(row["product_id"]): float(row["scanned"])
        for row in conn.execute(
            "SELECT a.product_id, SUM(l.quantity) AS scanned"
            " FROM shopping_line l"
            " JOIN article a ON a.id = l.article_id"
            " JOIN shopping_session s ON s.id = l.session_id"
            " WHERE s.state = 'shopping'"
            " GROUP BY a.product_id")
    }


def scanned_in_session(conn, *, session_id: int, product_id: int,
                       excluding_line_id: int | None = None
                       ) -> tuple[float, int | None]:
    """The trip's scanned quantity of a product, and its latest line.

    `excluding_line_id` counts the cart as it will be once that line is
    gone: the removal reads it before deleting the row. The latest line is
    None when nothing of the product is left in the cart.
    """
    row = conn.execute(
        "SELECT COALESCE(SUM(l.quantity), 0) AS scanned, MAX(l.id) AS latest"
        " FROM shopping_line l JOIN article a ON a.id = l.article_id"
        " WHERE l.session_id = ? AND a.product_id = ?"
        "   AND (? IS NULL OR l.id <> ?)",
        (session_id, product_id, excluding_line_id, excluding_line_id)).fetchone()
    latest = row["latest"]
    return float(row["scanned"]), (int(latest) if latest is not None else None)


def scan_ticked_item(conn, *, session_id: int,
                     product_id: int) -> dict[str, Any] | None:
    """The list item this trip's scans ticked for the product, if any.

    `line_id IS NOT NULL` is what tells a scan's tick from a hand tick: a
    hand-ticked item is never unticked by the cart.
    """
    row = conn.execute(
        "SELECT sl.* FROM shopping_list_item sl"
        " WHERE sl.product_id = ? AND sl.session_id = ?"
        "   AND sl.line_id IS NOT NULL"
        "   AND sl.checked_at IS NOT NULL AND sl.removed_at IS NULL"
        " ORDER BY sl.id LIMIT 1",
        (product_id, session_id)).fetchone()
    return dict(row) if row is not None else None


def detach_line(conn, *, line_id: int, session_id: int, product_id: int) -> None:
    """Free a line of a FINISHED trip for deletion (dismissed from the
    put-away card), leaving what it points at as it is.

    A list item it ticked stays ticked and off the list (bought, just not
    tracked in stock): it points at another line of the product in the trip
    when one stays, else at none. A receipt line matched to it goes back to
    unmatched, as a hand unmatch would leave it.
    """
    other = conn.execute(
        "SELECT MAX(l.id) AS id FROM shopping_line l JOIN article a ON a.id = l.article_id"
        " WHERE l.session_id = ? AND a.product_id = ? AND l.id <> ?",
        (session_id, product_id, line_id)).fetchone()["id"]
    conn.execute("UPDATE shopping_list_item SET line_id = ? WHERE line_id = ?",
                 (other, line_id))
    conn.execute("UPDATE receipt_line SET line_id = NULL, match_state = 'unmatched'"
                 " WHERE line_id = ?", (line_id,))
