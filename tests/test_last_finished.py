"""The last trip still waiting for its receipt photo: `session/last_finished`.

The Courses tab offers « Photographier le ticket » for the trip just
finished, in memory; after a reload, or on another device, this read is
what brings that offer back. It names the LATEST trip only: once a receipt
is attached, or a new trip starts, there is nothing left to photograph.
"""
from __future__ import annotations

import itertools
from datetime import date

import pytest
from homeassistant.core import HomeAssistant

from custom_components.home_stock.application import StockManager
from custom_components.home_stock.finish_shopping import finish_shopping
from custom_components.home_stock.last_trip import last_finished
from custom_components.home_stock.shopping import ShoppingService
from custom_components.home_stock.storage import repositories as repo
from custom_components.home_stock.storage.database import Database
from custom_components.home_stock.storage.migrations import apply_migrations

TODAY = date(2026, 12, 5)
STOCKED, HOMELESS = 10, 20


@pytest.fixture
def service(tmp_path) -> ShoppingService:
    database = Database(str(tmp_path / "home_stock.db"))
    database.connect()
    with database.write() as conn:
        apply_migrations(conn)
        conn.execute("INSERT INTO location (id, name, kind) VALUES (1, 'Placard', 'pantry')")
        conn.execute("INSERT INTO product (id, name, base_unit, default_location_id)"
                     " VALUES (1, 'Pâtes', 'g', 1)")
        conn.execute("INSERT INTO product (id, name, base_unit) VALUES (2, 'Sans place', 'g')")
        conn.execute("INSERT INTO article (id, product_id) VALUES (10, 1)")
        conn.execute("INSERT INTO article (id, product_id) VALUES (20, 2)")
    return ShoppingService(StockManager(database), civil_today=lambda: TODAY)


def _trip(service, *articles, store="Carrefour"):
    session = service.start(store=store)
    for article_id in articles:
        service.add_line(article_id=article_id, quantity=500, unit_price=0.004,
                         idempotency_key=None)
    return session["id"]


def _last(service):
    return last_finished(service.manager.db.read())


def test_nothing_before_any_trip(service):
    assert _last(service) is None


def test_an_open_trip_is_not_finished(service):
    _trip(service, STOCKED)
    assert _last(service) is None


def test_the_finished_trip_is_offered_with_its_store_moment_and_total(service):
    session_id = _trip(service, STOCKED)
    finish_shopping(service, session_id, today=TODAY)

    last = _last(service)
    assert last is not None
    assert (last["session_id"], last["store"], last["total"]) == (session_id, "Carrefour", 2.0)
    assert last["finished_at"] == repo.get_session(service.manager.db.read(), session_id)["closed_at"]


def test_a_trip_that_left_lines_to_put_away_is_finished_too(service):
    session_id = _trip(service, STOCKED, HOMELESS)
    finish_shopping(service, session_id, today=TODAY)
    assert repo.get_session(service.manager.db.read(), session_id)["state"] == "to_store"
    assert _last(service)["session_id"] == session_id


def test_a_receipt_attached_ends_the_offer_unless_it_was_discarded(service):
    session_id = _trip(service, STOCKED)
    finish_shopping(service, session_id, today=TODAY)
    with service.manager.db.write() as conn:
        receipt_id = repo.insert_receipt(conn, media_content_id="media-source://x",
                                         captured_at="2026-12-05T18:00:00", session_id=session_id)
    assert _last(service) is None

    with service.manager.db.write() as conn:
        conn.execute("UPDATE receipt SET state = 'discarded' WHERE id = ?", (receipt_id,))
    assert _last(service)["session_id"] == session_id


def test_an_abandoned_trip_has_no_receipt_to_photograph(service):
    _trip(service, STOCKED)
    service.close()
    assert _last(service) is None


def test_a_new_trip_ends_the_offer_for_the_previous_one(service):
    session_id = _trip(service, STOCKED)
    finish_shopping(service, session_id, today=TODAY)
    _trip(service)
    assert _last(service) is None


_IDS = itertools.count(1)


async def _ws(client, type_, **payload):
    await client.send_json({"id": next(_IDS), "type": type_, **payload})
    return await client.receive_json()


async def test_the_websocket_answers_null_then_the_finished_trip(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    entry = await setup_entry(with_article=True)
    with entry.runtime_data.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_location_id = 1 WHERE id = 1")
    client = await hass_ws_client(hass)

    none = await _ws(client, "home_stock/session/last_finished")
    assert none["success"] is True and none["result"] is None

    started = await _ws(client, "home_stock/session/start", store="Leclerc")
    await _ws(client, "home_stock/session/add_line", article_id=1, quantity=500, unit_price=0.002)
    await _ws(client, "home_stock/session/finish", session_id=started["result"]["id"])

    last = await _ws(client, "home_stock/session/last_finished")
    assert last["success"] is True, last
    assert last["result"]["session_id"] == started["result"]["id"]
    assert last["result"]["store"] == "Leclerc"
    assert last["result"]["total"] == 1.0
