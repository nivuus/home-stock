"""Closing a NAMED trip, and dismissing a line left to put away.

- `ShoppingService.close(session_id)` / `home_stock/session/close`: the trip
  is named, like a finish. A replay after the trip was closed answers for it
  and never closes the trip opened since; a missing `session_id` is refused,
  never defaulted to whichever trip is unclosed.
- `remove_line` on a line a finish left `to_store` (the Stock tab's
  « Retirer » on « À ranger »): the line goes, no movement is written (it
  never became stock: no false waste), and a trip with nothing left to put
  away becomes `done`, as a put-away of its last line would make it.
"""
from __future__ import annotations

from datetime import date

import pytest
from homeassistant.core import HomeAssistant

from custom_components.home_stock.application import StockManager
from custom_components.home_stock.finish_shopping import finish_shopping
from custom_components.home_stock.shopping import ShoppingError, ShoppingService
from custom_components.home_stock.storage import repositories as repo
from custom_components.home_stock.storage.database import Database
from custom_components.home_stock.storage.migrations import apply_migrations

TODAY = date(2026, 12, 5)
PASTA, MYSTERY = 10, 30          # 30 has no default location: it waits


@pytest.fixture
def service(tmp_path) -> ShoppingService:
    database = Database(str(tmp_path / "home_stock.db"))
    database.connect()
    with database.write() as conn:
        apply_migrations(conn)
        conn.execute("INSERT INTO location (id, name, kind) VALUES (1, 'Placard', 'pantry')")
        conn.execute("INSERT INTO product (id, name, base_unit, default_location_id,"
                     " default_shelf_life_days) VALUES (1, 'Pâtes', 'g', 1, 5)")
        conn.execute("INSERT INTO product (id, name, base_unit) VALUES (3, 'Mystère', 'piece')")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (10, 1, 'Panzani')")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (30, 3, 'Truc')")
    return ShoppingService(StockManager(database), civil_today=lambda: TODAY)


def _scan(service, *articles):
    return [service.add_line(article_id=a, quantity=1, unit_price=None,
                             idempotency_key=None)["id"] for a in articles]


def _state(service, session_id):
    return repo.get_session(service.manager.db.read(), session_id)["state"]


def _count(service, table):
    return service.manager.db.read().execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


# --- close names its trip ----------------------------------------------------

def test_close_closes_the_trip_it_names(service):
    session = service.start(store="Leclerc")

    result = service.close(session["id"])

    assert result["id"] == session["id"]
    assert result["state"] == "done"
    assert service.current() is None


def test_a_replayed_close_answers_for_its_trip_and_leaves_the_new_one_open(service):
    first = service.start(store="Leclerc")
    service.close(first["id"])
    second = service.start(store="Lidl")

    replay = service.close(first["id"])

    assert replay["id"] == first["id"]
    assert replay["state"] == "done"
    assert _state(service, second["id"]) == "shopping"


def test_close_never_guesses_the_trip(service):
    service.start(store="Leclerc")
    with pytest.raises(TypeError):
        service.close()  # type: ignore[call-arg]


def test_close_of_an_unknown_trip_is_refused(service):
    with pytest.raises(ShoppingError):
        service.close(4242)


# --- dismissing a line left to put away --------------------------------------

def test_dismissing_the_last_leftover_closes_the_trip_and_writes_no_movement(service):
    session = service.start(store="Leclerc")
    _pasta, mystery = _scan(service, PASTA, MYSTERY)
    finish_shopping(service, session["id"], today=TODAY)
    assert _state(service, session["id"]) == "to_store"
    movements, batches = _count(service, "movement"), _count(service, "batch")

    service.remove_line(mystery)

    assert repo.unstored_lines(service.manager.db.read()) == []
    assert _state(service, session["id"]) == "done"
    # It never became stock: no waste, no correction, nothing in the journal.
    assert _count(service, "movement") == movements
    assert _count(service, "batch") == batches


def test_dismissing_one_of_two_leftovers_keeps_the_trip_waiting(service):
    session = service.start(store="Leclerc")
    first, second = _scan(service, MYSTERY, MYSTERY)
    finish_shopping(service, session["id"], today=TODAY)

    service.remove_line(first)

    assert _state(service, session["id"]) == "to_store"
    assert [line["id"] for line in repo.unstored_lines(service.manager.db.read())] == [second]


# --- the websocket command ---------------------------------------------------

async def _send(client, id_, type_, **payload):
    await client.send_json({"id": id_, "type": type_, **payload})
    return await client.receive_json()


async def test_the_command_requires_the_trip_and_closes_that_one(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    await setup_entry(with_article=True)
    client = await hass_ws_client(hass)
    started = await _send(client, 1, "home_stock/session/start", store="Leclerc")

    unnamed = await _send(client, 2, "home_stock/session/close")
    assert unnamed["success"] is False
    assert unnamed["error"]["code"] == "invalid_format"

    closed = await _send(client, 3, "home_stock/session/close",
                         session_id=started["result"]["id"], idempotency_key="close-1")
    assert closed["success"] is True, closed.get("error")
    assert closed["result"]["id"] == started["result"]["id"]
    assert closed["result"]["state"] == "done"

    unknown = await _send(client, 4, "home_stock/session/close", session_id=4242)
    assert unknown["success"] is False
    assert unknown["error"]["code"] == "shopping_refused"
