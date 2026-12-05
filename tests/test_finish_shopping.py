"""Finishing a trip: every scanned line goes into stock at once, never blocking.

The logic (`finish_shopping.finish_shopping`) is tested without Home
Assistant; the websocket command and the service at the end of the file.
"""
from __future__ import annotations

import itertools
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

# Articles: 10 = pasta (cupboard, keeps 5 days), 20 = yoghurt (fridge, no
# shelf life known), 30 = something with no default location at all.
PASTA, YOGHURT, MYSTERY = 10, 20, 30


@pytest.fixture
def service(tmp_path) -> ShoppingService:
    database = Database(str(tmp_path / "home_stock.db"))
    database.connect()
    with database.write() as conn:
        apply_migrations(conn)
        conn.execute("INSERT INTO location (id, name, kind) VALUES (1, 'Placard', 'pantry')")
        conn.execute("INSERT INTO location (id, name, kind) VALUES (2, 'Frigo', 'fridge')")

        def aisle(name):
            return conn.execute("SELECT id FROM aisle WHERE name = ?", (name,)).fetchone()["id"]

        conn.execute(
            "INSERT INTO product (id, name, base_unit, default_location_id,"
            " default_shelf_life_days, aisle_id) VALUES (1, 'Pâtes', 'g', 1, 5, ?)",
            (aisle("Épicerie salée"),))
        conn.execute(
            "INSERT INTO product (id, name, base_unit, default_location_id, aisle_id)"
            " VALUES (2, 'Yaourt', 'piece', 2, ?)", (aisle("Crémerie"),))
        conn.execute("INSERT INTO product (id, name, base_unit) VALUES (3, 'Mystère', 'piece')")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (10, 1, 'Panzani')")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (20, 2, 'Nature x4')")
        conn.execute("INSERT INTO article (id, product_id, label) VALUES (30, 3, 'Truc')")
    return ShoppingService(StockManager(database), civil_today=lambda: TODAY)


def _scan(service, *articles):
    return [service.add_line(article_id=article_id, quantity=1, unit_price=None,
                             idempotency_key=None)["id"]
            for article_id in articles]


def _batches(service):
    return [dict(row) for row in service.manager.db.read().execute(
        "SELECT * FROM batch ORDER BY id")]


def _session(service, session_id):
    return repo.get_session(service.manager.db.read(), session_id)


def _list_item(service, product_id):
    with service.manager.db.write() as conn:
        item_id = repo.insert_list_item(conn, added_at="2026-12-05T09:00:00",
                                        product_id=product_id)
        repo.set_claim(conn, item_id=item_id, origin="manual", quantity=None,
                       detail=None, claimed_at="2026-12-05T09:00:00")
    return item_id


def _item(service, item_id):
    return repo.get_list_item(service.manager.db.read(), item_id)


# --- stocking ----------------------------------------------------------------

def test_every_line_with_a_default_location_is_stocked_the_rest_waits(service):
    session = service.start(store="Leclerc")
    pasta, yoghurt, mystery = _scan(service, PASTA, YOGHURT, MYSTERY)

    result = finish_shopping(service, today=TODAY)

    assert result["session_id"] == session["id"]
    assert [entry["line_id"] for entry in result["stored"]] == [pasta, yoghurt]
    assert result["to_store"] == [mystery]
    batches = _batches(service)
    assert len(batches) == 2
    assert {entry["batch_id"] for entry in result["stored"]} == {b["id"] for b in batches}
    assert {b["location_id"] for b in batches} == {1, 2}
    assert _session(service, session["id"])["state"] == "done"
    assert _session(service, session["id"])["closed_at"] is not None


def test_the_date_is_today_plus_the_shelf_life_and_marked_estimated(service):
    service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT)

    finish_shopping(service, today=TODAY)

    by_location = {b["location_id"]: b for b in _batches(service)}
    assert by_location[1]["best_before"] == "2026-12-10"
    assert by_location[1]["best_before_estimated"] == 1
    assert by_location[2]["best_before"] is None
    assert by_location[2]["best_before_estimated"] == 0


def test_a_shelf_life_of_zero_days_is_today_not_no_date(service):
    with service.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_shelf_life_days = 0 WHERE id = 1")
    service.start(store="Leclerc")
    _scan(service, PASTA)

    finish_shopping(service, today=TODAY)

    (batch,) = _batches(service)
    assert (batch["best_before"], batch["best_before_estimated"]) == ("2026-12-05", 1)


def test_an_estimated_date_does_not_feed_the_learned_shelf_life(service):
    service.start(store="Leclerc")
    _scan(service, PASTA)

    finish_shopping(service, today=TODAY)

    product = repo.get_product(service.manager.db.read(), 1)
    assert product["default_shelf_life_days"] == 5


# --- replay ------------------------------------------------------------------

def test_a_replay_with_the_same_key_returns_the_same_result_and_creates_nothing(service):
    service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT, MYSTERY)
    hand_ticked = _list_item(service, product_id=3)
    service.manager.check_list_item(hand_ticked)

    first = finish_shopping(service, today=TODAY, idempotency_key="finish-1")
    again = finish_shopping(service, today=TODAY, idempotency_key="finish-1")

    assert again == first
    assert first["unticked_removed"] == 1
    assert len(_batches(service)) == 2


def test_without_a_key_a_second_finish_is_refused(service):
    service.start(store="Leclerc")
    _scan(service, PASTA)
    finish_shopping(service, today=TODAY)

    with pytest.raises(ShoppingError):
        finish_shopping(service, today=TODAY)


def test_finishing_with_no_trip_at_all_is_refused_even_with_a_key(service):
    with pytest.raises(ShoppingError):
        finish_shopping(service, today=TODAY, idempotency_key="finish-1")


def test_a_failure_half_way_leaves_the_trip_open_and_nothing_stocked(
        service, monkeypatch):
    """One transaction: a refusal on the second line must not leave the first
    batch behind, nor the session in a state no screen shows."""
    session = service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT)
    real = service.manager._add_stock_within
    calls = itertools.count()

    def _second_fails(conn, **kwargs):
        if next(calls) == 1:
            raise RuntimeError("disk full")
        return real(conn, **kwargs)

    monkeypatch.setattr(service.manager, "_add_stock_within", _second_fails)

    with pytest.raises(RuntimeError):
        finish_shopping(service, today=TODAY)

    assert _batches(service) == []
    assert _session(service, session["id"])["state"] == "shopping"
    assert service.current()["session"]["id"] == session["id"]


# --- what is left to put away never blocks -----------------------------------

def test_a_new_trip_starts_right_after_a_finish_that_left_a_line_to_store(service):
    first = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    finish_shopping(service, today=TODAY)

    second = service.start(store="Lidl")

    assert second["id"] != first["id"]
    conn = service.manager.db.read()
    (line,) = repo.unstored_lines(conn)
    assert line["id"] == mystery
    assert line["product_name"] == "Mystère"
    assert line["default_location_id"] is None
    assert line["default_shelf_life_days"] is None
    closed_at = _session(service, first["id"])["closed_at"]

    result = service.store_line(mystery, location_id=1, best_before=None)

    assert result["already_stored"] is False
    assert repo.unstored_lines(service.manager.db.read()) == []
    # Storing a leftover does not re-close the trip it came from.
    assert _session(service, first["id"])["closed_at"] == closed_at
    assert service.current()["session"]["id"] == second["id"]


def test_the_open_trip_lines_are_not_waiting_to_be_put_away(service):
    service.start(store="Leclerc")
    _scan(service, MYSTERY)

    assert repo.unstored_lines(service.manager.db.read()) == []


def test_a_trip_checked_out_the_old_way_is_not_finished(service):
    """Finish acts on the open trip only. A trip `session/checkout` left
    behind closes through `session/close` or its last `store_line`; its
    lines are listed by `unstored_lines` meanwhile."""
    service.start(store="Leclerc")
    (line,) = _scan(service, PASTA)
    service.checkout()

    with pytest.raises(ShoppingError):
        finish_shopping(service, today=TODAY)
    assert [row["id"] for row in repo.unstored_lines(service.manager.db.read())] == [line]


def test_a_replay_never_finishes_a_trip_left_checked_out(service):
    """Trip A left `to_store`, trip B finished with key k: replaying k must
    answer for B and leave A alone."""
    left = service.start(store="Leclerc")
    (left_line,) = _scan(service, PASTA)
    service.checkout()
    finished = service.start(store="Lidl")
    _scan(service, YOGHURT)

    first = finish_shopping(service, today=TODAY, idempotency_key="k")
    again = finish_shopping(service, today=TODAY, idempotency_key="k")

    assert first["session_id"] == finished["id"]
    assert again == first
    assert _session(service, left["id"])["state"] == "to_store"
    assert len(_batches(service)) == 1
    assert [row["id"] for row in repo.unstored_lines(service.manager.db.read())] == [
        left_line]


# --- the list ------------------------------------------------------------------

def test_ticked_items_leave_the_list_scanned_or_not(service):
    scanned = _list_item(service, product_id=1)
    hand_ticked = _list_item(service, product_id=3)
    still_wanted = _list_item(service, product_id=2)
    service.manager.check_list_item(hand_ticked)
    service.start(store="Leclerc")
    _scan(service, PASTA)

    result = finish_shopping(service, today=TODAY)

    assert _item(service, scanned)["removed_at"] is not None
    assert _item(service, hand_ticked)["removed_at"] is not None
    assert _item(service, still_wanted)["removed_at"] is None
    assert result["unticked_removed"] == 1
    # The hand-ticked item created no stock: only the scanned pasta did.
    assert [b["article_id"] for b in _batches(service)] == [PASTA]


# --- the store route -----------------------------------------------------------

def test_finishing_learns_the_store_route(service):
    service.start(store="Leclerc")
    _scan(service, YOGHURT, PASTA)

    finish_shopping(service, today=TODAY)

    conn = service.manager.db.read()
    store_id = repo.find_store_by_name(conn, "Leclerc")["id"]
    route = {row["aisle_name"]: row for row in repo.store_route(conn, store_id)}
    assert route["Crémerie"]["observed_sessions"] == 1
    assert route["Crémerie"]["mean_rank"] == pytest.approx(0.0)
    assert route["Épicerie salée"]["mean_rank"] == pytest.approx(1.0)


def test_storing_the_last_line_of_a_checked_out_trip_learns_the_route(service):
    """store_line's own close goes through the same close: it used to set
    `done` directly and skip the route learning."""
    service.start(store="Leclerc")
    lines = _scan(service, YOGHURT, PASTA)
    service.checkout()

    for line_id in lines:
        service.store_line(line_id, location_id=1, best_before=None)

    conn = service.manager.db.read()
    store_id = repo.find_store_by_name(conn, "Leclerc")["id"]
    assert {row["aisle_name"] for row in repo.store_route(conn, store_id)
            if row["observed_sessions"]} >= {"Crémerie", "Épicerie salée"}


# --- surfaces ----------------------------------------------------------------

_IDS = itertools.count(1)


async def _ws(client, type_, **payload):
    await client.send_json({"id": next(_IDS), "type": type_, **payload})
    return await client.receive_json()


@pytest.fixture
async def trip(hass: HomeAssistant, setup_entry, hass_ws_client):
    """A trip with one stockable line (default location set) and one without."""
    entry = await setup_entry(with_article=True)
    manager = entry.runtime_data.manager

    def _seed():
        with manager.db.write() as conn:
            product_id = repo.insert_product(conn, name="Sans place", base_unit="g")
            article_id = repo.insert_article(conn, product_id=product_id)
            conn.execute("UPDATE product SET default_location_id = 1 WHERE id = 1")
        return article_id

    homeless = await hass.async_add_executor_job(_seed)
    client = await hass_ws_client(hass)
    await _ws(client, "home_stock/session/start", store="Leclerc")
    lines = []
    for article_id in (1, homeless):
        added = await _ws(client, "home_stock/session/add_line", article_id=article_id,
                          quantity=500, unit_price=None)
        lines.append(added["result"]["id"])
    return entry, client, lines


async def test_the_websocket_finishes_and_a_replay_answers_the_same(hass, trip):
    entry, client, (stocked, homeless) = trip

    first = await _ws(client, "home_stock/session/finish", idempotency_key="k-1")
    again = await _ws(client, "home_stock/session/finish", idempotency_key="k-1")

    assert first["success"] is True, first
    assert again["result"] == first["result"]
    assert [entry_["line_id"] for entry_ in first["result"]["stored"]] == [stocked]
    assert first["result"]["to_store"] == [homeless]
    count = entry.runtime_data.manager.db.read().execute(
        "SELECT COUNT(*) FROM batch").fetchone()[0]
    assert count == 1


async def test_the_websocket_lists_what_is_left_to_put_away(hass, trip):
    _entry, client, (_stocked, homeless) = trip
    await _ws(client, "home_stock/session/finish")

    unstored = await _ws(client, "home_stock/session/unstored")

    assert unstored["success"] is True
    assert [line["id"] for line in unstored["result"]["lines"]] == [homeless]
    assert unstored["result"]["lines"][0]["product_name"] == "Sans place"


async def test_the_service_finishes_and_answers_what_it_did(hass, trip):
    _entry, _client, (stocked, homeless) = trip

    result = await hass.services.async_call(
        "home_stock", "finish_shopping", {}, blocking=True, return_response=True)

    assert [entry_["line_id"] for entry_ in result["stored"]] == [stocked]
    assert result["to_store"] == [homeless]


async def test_the_put_away_sensor_counts_lines_left_after_finishing(hass, trip):
    entry, client, _lines = trip
    await _ws(client, "home_stock/session/finish")
    await entry.runtime_data.coordinator.async_refresh()

    assert hass.states.get("sensor.home_stock_to_store").state == "1"
