"""A list item is ticked by the scan once the trip holds its quantity.

`scanned_quantity` is the sum of the open trip's lines for the item's product,
in the product's base unit like the item's own `quantity`. The scan ticks the
item when that sum reaches the quantity (« Yaourts 2/8 » until then); an item
with no quantity is ticked at the first scan. Every change to the cart —
scan, quantity corrected, line removed — keeps that rule true.
"""
from datetime import date

import pytest

from custom_components.home_stock.application import StockManager
from custom_components.home_stock.shopping import ShoppingService
from custom_components.home_stock.storage import repositories as repo
from custom_components.home_stock.storage.database import Database
from custom_components.home_stock.storage.migrations import apply_migrations


@pytest.fixture
def service(tmp_path) -> ShoppingService:
    database = Database(str(tmp_path / "home_stock.db"))
    database.connect()
    with database.write() as conn:
        apply_migrations(conn)
        conn.execute("INSERT INTO location (id, name, kind) VALUES (1, 'Frigo', 'fridge')")
        conn.execute("INSERT INTO product (id, name, base_unit, default_location_id)"
                     " VALUES (1, 'Yaourts', 'piece', 1)")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (10, 1, 'Yaourt nature')")
    return ShoppingService(StockManager(database),
                           civil_today=lambda: date(2026, 8, 21))


def _listed(service, quantity) -> int:
    with service.manager.db.write() as conn:
        return repo.insert_list_item(conn, product_id=1, quantity=quantity,
                                     added_at="2026-08-21T09:00:00")


def _view(service, item_id) -> dict:
    rows = repo.list_items(service.manager.db.read())
    return next(row for row in rows if row["id"] == item_id)


def _scan(service, quantity, key=None) -> dict:
    return service.add_line(article_id=10, quantity=quantity, unit_price=None,
                            idempotency_key=key)


def test_a_partial_scan_is_counted_and_does_not_tick(service):
    item_id = _listed(service, 8)
    service.start(store="Leclerc")

    _scan(service, 2)

    row = _view(service, item_id)
    assert row["scanned_quantity"] == 2
    assert row["checked_at"] is None


def test_the_scan_that_reaches_the_quantity_ticks(service):
    item_id = _listed(service, 8)
    session = service.start(store="Leclerc")

    for _ in range(3):
        _scan(service, 2)
    assert _view(service, item_id)["checked_at"] is None
    last = _scan(service, 2)

    row = _view(service, item_id)
    assert row["scanned_quantity"] == 8
    assert row["checked_at"] is not None
    assert (row["session_id"], row["line_id"]) == (session["id"], last["id"])


def test_an_item_without_quantity_is_ticked_at_the_first_scan(service):
    item_id = _listed(service, None)
    service.start(store="Leclerc")

    _scan(service, 1)

    row = _view(service, item_id)
    assert row["checked_at"] is not None
    assert row["scanned_quantity"] == 1


def test_nothing_is_scanned_without_an_open_trip(service):
    """Lines of a trip that left the shop are not this trip's cart."""
    item_id = _listed(service, 8)
    assert _view(service, item_id)["scanned_quantity"] == 0

    service.start(store="Leclerc")
    _scan(service, 2)
    service.checkout()

    assert _view(service, item_id)["scanned_quantity"] == 0


def test_a_free_text_item_has_nothing_scanned(service):
    with service.manager.db.write() as conn:
        item_id = repo.insert_list_item(conn, free_text="Pain",
                                        added_at="2026-08-21T09:00:00")
    assert _view(service, item_id)["scanned_quantity"] == 0


def test_removing_an_earlier_line_unticks_when_the_cart_falls_short(service):
    """The item remembers only the line that crossed the threshold; putting
    back any other one must still untick it."""
    item_id = _listed(service, 8)
    service.start(store="Leclerc")
    first = _scan(service, 2)
    for _ in range(3):
        _scan(service, 2)
    assert _view(service, item_id)["checked_at"] is not None

    service.remove_line(first["id"])

    row = _view(service, item_id)
    assert row["scanned_quantity"] == 6
    assert (row["checked_at"], row["session_id"], row["line_id"]) == (None, None, None)


def test_removing_the_crossing_line_keeps_the_tick_while_enough_remains(service):
    item_id = _listed(service, 4)
    service.start(store="Leclerc")
    first = _scan(service, 3)
    crossing = _scan(service, 2)
    third = _scan(service, 2)
    ticked_at = _view(service, item_id)["checked_at"]

    service.remove_line(crossing["id"])

    row = _view(service, item_id)
    assert row["scanned_quantity"] == 5
    assert row["checked_at"] == ticked_at
    # Re-pointed to a line still in the cart, never to the deleted one.
    assert row["line_id"] in (first["id"], third["id"])


def test_removing_a_line_leaves_a_hand_ticked_item_alone(service):
    item_id = _listed(service, 8)
    service.manager.check_list_item(item_id, at="2026-08-21T09:30:00")
    service.start(store="Leclerc")
    line = _scan(service, 2)

    service.remove_line(line["id"])

    row = _view(service, item_id)
    assert row["checked_at"] == "2026-08-21T09:30:00"
    assert (row["session_id"], row["line_id"]) == (None, None)


def test_correcting_a_line_quantity_moves_the_tick_both_ways(service):
    """One scan of a pack, then the quantity typed: the cart now holds it."""
    item_id = _listed(service, 8)
    service.start(store="Leclerc")
    line = _scan(service, 1)

    service.update_line(line["id"], quantity=8)
    assert _view(service, item_id)["checked_at"] is not None

    service.update_line(line["id"], quantity=4)
    row = _view(service, item_id)
    assert row["scanned_quantity"] == 4
    assert row["checked_at"] is None
