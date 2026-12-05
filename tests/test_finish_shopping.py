"""Finishing a trip: every scanned line goes into stock at once, never blocking.

The logic (`finish_shopping.finish_shopping`) is tested without Home
Assistant; the websocket command and the service at the end of the file.
"""
from __future__ import annotations

import itertools
from datetime import date, timedelta

import pytest
import voluptuous as vol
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

def _finish(service, session_id):
    return finish_shopping(service, session_id, today=TODAY)


def test_every_line_with_a_default_location_is_stocked_the_rest_waits(service):
    session = service.start(store="Leclerc")
    pasta, yoghurt, mystery = _scan(service, PASTA, YOGHURT, MYSTERY)

    result = _finish(service, session["id"])

    assert result["session_id"] == session["id"]
    assert [entry["line_id"] for entry in result["stored"]] == [pasta, yoghurt]
    assert result["to_store"] == [mystery]
    batches = _batches(service)
    assert len(batches) == 2
    assert {entry["batch_id"] for entry in result["stored"]} == {b["id"] for b in batches}
    assert {b["location_id"] for b in batches} == {1, 2}
    # A leftover keeps the trip `to_store` — out of the shop, out of the way.
    assert _session(service, session["id"])["state"] == "to_store"
    assert _session(service, session["id"])["closed_at"] is not None
    assert service.current() is None


def test_a_trip_with_nothing_left_to_put_away_is_done(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT)

    result = _finish(service, session["id"])

    assert result["to_store"] == []
    assert _session(service, session["id"])["state"] == "done"


def test_the_date_is_today_plus_the_shelf_life_and_marked_estimated(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT)

    _finish(service, session["id"])

    by_location = {b["location_id"]: b for b in _batches(service)}
    assert by_location[1]["best_before"] == "2026-12-10"
    assert by_location[1]["best_before_estimated"] == 1
    assert by_location[2]["best_before"] is None
    assert by_location[2]["best_before_estimated"] == 0


def test_a_shelf_life_of_zero_days_is_today_not_no_date(service):
    with service.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_shelf_life_days = 0 WHERE id = 1")
    session = service.start(store="Leclerc")
    _scan(service, PASTA)

    _finish(service, session["id"])

    (batch,) = _batches(service)
    assert (batch["best_before"], batch["best_before_estimated"]) == ("2026-12-05", 1)


def test_an_estimated_date_does_not_feed_the_learned_shelf_life(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA)

    _finish(service, session["id"])

    product = repo.get_product(service.manager.db.read(), 1)
    assert product["default_shelf_life_days"] == 5


def test_the_result_carries_the_trip_total_as_the_cart_showed_it(service):
    session = service.start(store="Leclerc")
    service.add_line(article_id=PASTA, quantity=500, unit_price=0.004, idempotency_key=None)
    service.add_line(article_id=YOGHURT, quantity=2, unit_price=1.5, idempotency_key=None)
    service.add_line(article_id=MYSTERY, quantity=1, unit_price=None, idempotency_key=None)

    result = _finish(service, session["id"])

    # The server's own total (unpriced lines count zero), never recomputed by
    # the panel: the receipt is compared with this figure.
    assert result["total"] == pytest.approx(5.0)
    assert result["session_id"] == session["id"]


# --- the named trip, and replays ---------------------------------------------

def test_a_replay_of_a_done_trip_returns_the_same_result_and_writes_nothing(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA, YOGHURT)
    hand_ticked = _list_item(service, product_id=3)
    service.manager.check_list_item(hand_ticked)

    first = _finish(service, session["id"])
    again = _finish(service, session["id"])

    assert again == first
    assert first["unticked_removed"] == 1
    assert len(_batches(service)) == 2


def test_a_replay_while_leftovers_wait_creates_nothing_more(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA, MYSTERY)

    first = _finish(service, session["id"])
    again = _finish(service, session["id"])

    assert again == first
    assert len(_batches(service)) == 1
    assert _session(service, session["id"])["state"] == "to_store"


def test_a_stale_finish_replayed_while_another_trip_is_open_leaves_it_alone(service):
    """Trip A finished; trip B open with a scan and a hand-ticked item. The
    queue replays finish(A): B must come out exactly as it went in."""
    a = service.start(store="Leclerc")
    _scan(service, PASTA, MYSTERY)
    first = _finish(service, a["id"])
    b = service.start(store="Lidl")
    (b_line,) = _scan(service, YOGHURT)
    hand_ticked = _list_item(service, product_id=3)
    service.manager.check_list_item(hand_ticked)

    again = _finish(service, a["id"])

    assert again == first
    assert _session(service, b["id"])["state"] == "shopping"
    assert service.current()["session"]["id"] == b["id"]
    assert len(_batches(service)) == 1
    line = repo.get_line(service.manager.db.read(), b_line)
    assert line["stored_at"] is None
    assert _item(service, hand_ticked)["removed_at"] is None


def test_an_unknown_trip_is_refused(service):
    with pytest.raises(ShoppingError):
        _finish(service, 4242)


def test_a_failure_half_way_leaves_the_trip_open_and_nothing_stocked(
        service, monkeypatch):
    """One transaction: a refusal on the second line must not leave the first
    batch behind, nor the trip in another state."""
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
        _finish(service, session["id"])

    assert _batches(service) == []
    assert _session(service, session["id"])["state"] == "shopping"
    assert service.current()["session"]["id"] == session["id"]


def test_a_trip_checked_out_the_old_way_is_finished_when_named(service):
    session = service.start(store="Leclerc")
    _scan(service, PASTA)
    service.checkout()

    result = _finish(service, session["id"])

    assert len(result["stored"]) == 1
    assert _session(service, session["id"])["state"] == "done"


# --- what is left to put away never blocks -----------------------------------

def test_a_new_trip_starts_right_after_a_finish_that_left_a_line_to_store(service):
    first = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, first["id"])

    second = service.start(store="Lidl")

    assert second["id"] != first["id"]
    (line,) = repo.unstored_lines(service.manager.db.read())
    assert line["id"] == mystery
    assert line["product_name"] == "Mystère"
    assert line["default_location_id"] is None
    assert line["default_shelf_life_days"] is None
    closed_at = _session(service, first["id"])["closed_at"]

    result = service.store_line(mystery, location_id=1, best_before=None)

    assert result["already_stored"] is False
    assert repo.unstored_lines(service.manager.db.read()) == []
    # The last leftover stored, the trip is done; it left the shop at the
    # finish, and keeps that moment.
    assert _session(service, first["id"])["state"] == "done"
    assert _session(service, first["id"])["closed_at"] == closed_at
    assert service.current()["session"]["id"] == second["id"]


def test_the_open_trip_lines_are_not_waiting_to_be_put_away(service):
    service.start(store="Leclerc")
    _scan(service, MYSTERY)

    assert repo.unstored_lines(service.manager.db.read()) == []


def test_lines_of_an_abandoned_trip_never_come_back(service):
    session = service.start(store="Leclerc")
    _scan(service, MYSTERY)
    service.close(session["id"])

    assert repo.unstored_lines(service.manager.db.read()) == []


def test_a_leftover_blocks_the_unit_conversion_of_its_product(service):
    """A line waiting « À ranger » is a quantity in the product's current
    unit: converting the unit underneath it would stock it wrong later."""
    session = service.start(store="Leclerc")
    _scan(service, MYSTERY)
    _finish(service, session["id"])

    pending = repo.count_pending_lines_for_product(service.manager.db.read(), 3)

    assert pending == 1


def test_putting_a_leftover_away_can_teach_the_product_its_location(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])

    service.store_line(mystery, location_id=2, best_before=None,
                       remember_location=True)

    assert repo.get_product(service.manager.db.read(), 3)["default_location_id"] == 2


def _shelf_lives(service, product_id):
    return repo.recent_shelf_lives(service.manager.db.read(), product_id)


def test_an_estimated_put_away_dates_it_like_finish_and_marks_it(service):
    with service.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_shelf_life_days = 7 WHERE id = 3")
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])
    learned_before = _shelf_lives(service, 3)

    service.store_line(mystery, location_id=2, best_before=None,
                       estimate_best_before=True, remember_location=True)

    (batch,) = _batches(service)
    assert (batch["best_before"], batch["best_before_estimated"]) == ("2026-12-12", 1)
    # The guess is not a sample: learning sees exactly what it saw before.
    assert _shelf_lives(service, 3) == learned_before == []
    assert repo.get_product(service.manager.db.read(), 3)["default_shelf_life_days"] == 7


def test_an_estimated_put_away_without_a_shelf_life_has_no_date(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])

    service.store_line(mystery, location_id=2, best_before=None, estimate_best_before=True)

    (batch,) = _batches(service)
    assert (batch["best_before"], batch["best_before_estimated"]) == (None, 0)


def test_a_date_and_an_estimate_together_are_refused(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])

    with pytest.raises(ValueError):
        service.store_line(mystery, location_id=2, best_before="2026-12-20",
                           estimate_best_before=True)

    assert _batches(service) == []


def test_putting_a_line_away_does_not_teach_a_location_unless_asked(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])

    service.store_line(mystery, location_id=2, best_before=None)

    assert repo.get_product(service.manager.db.read(), 3)["default_location_id"] is None


def test_an_unknown_location_is_refused_and_teaches_nothing(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])

    with pytest.raises(ShoppingError):
        service.store_line(mystery, location_id=99, best_before=None,
                           remember_location=True)

    assert repo.get_product(service.manager.db.read(), 3)["default_location_id"] is None


def test_a_replay_of_a_stored_line_answers_even_if_its_location_is_gone(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])
    with service.manager.db.write() as conn:
        conn.execute("INSERT INTO location (id, name, kind) VALUES (3, 'Cave', 'pantry')")
    first = service.store_line(mystery, location_id=3, best_before=None)
    with service.manager.db.write() as conn:
        conn.execute("UPDATE batch SET location_id = 1 WHERE id = ?", (first["batch_id"],))
        conn.execute("DELETE FROM location WHERE id = 3")

    again = service.store_line(mystery, location_id=3, best_before=None)

    assert again == {"line_id": mystery, "batch_id": first["batch_id"],
                     "already_stored": True}


def test_a_replayed_put_away_does_not_overwrite_a_location_changed_since(service):
    session = service.start(store="Leclerc")
    (mystery,) = _scan(service, MYSTERY)
    _finish(service, session["id"])
    service.store_line(mystery, location_id=2, best_before=None,
                       remember_location=True)
    with service.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_location_id = 1 WHERE id = 3")

    again = service.store_line(mystery, location_id=2, best_before=None,
                               remember_location=True)

    assert again["already_stored"] is True
    assert repo.get_product(service.manager.db.read(), 3)["default_location_id"] == 1


# --- the list ------------------------------------------------------------------

def test_ticked_items_leave_the_list_scanned_or_not(service):
    scanned = _list_item(service, product_id=1)
    hand_ticked = _list_item(service, product_id=3)
    still_wanted = _list_item(service, product_id=2)
    service.manager.check_list_item(hand_ticked)
    session = service.start(store="Leclerc")
    _scan(service, PASTA)

    result = _finish(service, session["id"])

    assert _item(service, scanned)["removed_at"] is not None
    assert _item(service, hand_ticked)["removed_at"] is not None
    assert _item(service, still_wanted)["removed_at"] is None
    assert result["unticked_removed"] == 1
    # The hand-ticked item created no stock: only the scanned pasta did.
    assert [b["article_id"] for b in _batches(service)] == [PASTA]


# --- the store route -----------------------------------------------------------

def _route(service):
    conn = service.manager.db.read()
    store_id = repo.find_store_by_name(conn, "Leclerc")["id"]
    return {row["aisle_name"]: dict(row) for row in repo.store_route(conn, store_id)}


def test_finishing_learns_the_store_route(service):
    session = service.start(store="Leclerc")
    _scan(service, YOGHURT, PASTA)

    _finish(service, session["id"])

    route = _route(service)
    assert route["Crémerie"]["observed_sessions"] == 1
    assert route["Crémerie"]["mean_rank"] == pytest.approx(0.0)
    assert route["Épicerie salée"]["mean_rank"] == pytest.approx(1.0)


def test_the_route_is_learned_once_even_when_leftovers_wait(service, monkeypatch):
    """Learned at the finish, from the trip still `to_store`; storing the
    last leftover closes the trip without learning a second time."""
    session = service.start(store="Leclerc")
    (_yoghurt, _pasta, mystery) = _scan(service, YOGHURT, PASTA, MYSTERY)
    real = service.manager._learn_store_route_within
    learned = []

    def _counted(conn, store_id, **kwargs):
        learned.append(store_id)
        return real(conn, store_id, **kwargs)

    monkeypatch.setattr(service.manager, "_learn_store_route_within", _counted)

    _finish(service, session["id"])
    after_finish = _route(service)
    service.store_line(mystery, location_id=1, best_before=None)

    assert len(learned) == 1
    assert after_finish["Crémerie"]["observed_sessions"] == 1
    assert _route(service) == after_finish
    assert _session(service, session["id"])["state"] == "done"


def test_storing_the_last_line_of_a_checked_out_trip_learns_the_route(service):
    """A trip left by the old `session/checkout` never left the shop through
    a finish: its own close learns the route."""
    service.start(store="Leclerc")
    lines = _scan(service, YOGHURT, PASTA)
    service.checkout()

    for line_id in lines:
        service.store_line(line_id, location_id=1, best_before=None)

    assert {name for name, row in _route(service).items()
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
        return article_id, product_id

    homeless, homeless_product = await hass.async_add_executor_job(_seed)
    client = await hass_ws_client(hass)
    started = await _ws(client, "home_stock/session/start", store="Leclerc")
    lines = []
    for article_id in (1, homeless):
        added = await _ws(client, "home_stock/session/add_line", article_id=article_id,
                          quantity=500, unit_price=None)
        lines.append(added["result"]["id"])
    return entry, client, started["result"]["id"], lines, homeless_product


async def test_the_websocket_finishes_and_a_replay_answers_the_same(hass, trip):
    entry, client, session_id, (stocked, homeless), _ = trip

    first = await _ws(client, "home_stock/session/finish", session_id=session_id,
                      idempotency_key="k-1")
    again = await _ws(client, "home_stock/session/finish", session_id=session_id,
                      idempotency_key="k-1")

    assert first["success"] is True, first
    assert again["result"] == first["result"]
    assert [entry_["line_id"] for entry_ in first["result"]["stored"]] == [stocked]
    assert first["result"]["to_store"] == [homeless]
    count = entry.runtime_data.manager.db.read().execute(
        "SELECT COUNT(*) FROM batch").fetchone()[0]
    assert count == 1


async def test_the_websocket_lists_what_is_left_to_put_away(hass, trip):
    _entry, client, session_id, (_stocked, homeless), _ = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)

    unstored = await _ws(client, "home_stock/session/unstored")

    assert unstored["success"] is True
    assert [line["id"] for line in unstored["result"]["lines"]] == [homeless]
    assert unstored["result"]["lines"][0]["product_name"] == "Sans place"


async def test_the_service_finishes_and_answers_what_it_did(hass, trip):
    _entry, _client, session_id, (stocked, homeless), _ = trip

    result = await hass.services.async_call(
        "home_stock", "finish_shopping", {"session_id": session_id},
        blocking=True, return_response=True)

    assert [entry_["line_id"] for entry_ in result["stored"]] == [stocked]
    assert result["to_store"] == [homeless]


async def test_the_put_away_sensor_counts_lines_left_after_finishing(hass, trip):
    entry, client, session_id, _lines, _ = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)
    await entry.runtime_data.coordinator.async_refresh()

    assert hass.states.get("sensor.home_stock_to_store").state == "1"


async def test_the_websocket_puts_a_leftover_away_and_remembers_its_place(hass, trip):
    entry, client, session_id, (_stocked, homeless), product_id = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)

    stored = await _ws(client, "home_stock/session/store_line", line_id=homeless,
                       location_id=1, remember_location=True)

    assert stored["success"] is True, stored
    product = repo.get_product(entry.runtime_data.manager.db.read(), product_id)
    assert product["default_location_id"] == 1
    session = repo.get_session(entry.runtime_data.manager.db.read(), session_id)
    assert session["state"] == "done"


async def test_the_service_puts_a_leftover_away_and_remembers_its_place(hass, trip):
    entry, client, session_id, (_stocked, homeless), product_id = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)

    result = await hass.services.async_call(
        "home_stock", "store_shopping_line",
        {"line_id": homeless, "location_id": 1, "remember_location": True},
        blocking=True, return_response=True)

    assert result["already_stored"] is False
    product = repo.get_product(entry.runtime_data.manager.db.read(), product_id)
    assert product["default_location_id"] == 1


async def test_the_websocket_estimates_a_leftover_date_on_request(hass, trip):
    entry, client, session_id, (_stocked, homeless), product_id = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)
    with entry.runtime_data.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_shelf_life_days = 4 WHERE id = ?",
                     (product_id,))

    stored = await _ws(client, "home_stock/session/store_line", line_id=homeless,
                       location_id=1, remember_location=True, estimate_best_before=True)

    assert stored["success"] is True, stored
    batch = entry.runtime_data.manager.db.read().execute(
        "SELECT best_before, best_before_estimated FROM batch WHERE id = ?",
        (stored["result"]["batch_id"],)).fetchone()
    today = entry.runtime_data.shopping.civil_today()
    assert batch["best_before"] == (today + timedelta(days=4)).isoformat()
    assert batch["best_before_estimated"] == 1


async def test_both_surfaces_refuse_a_date_with_an_estimate_on_a_real_line(hass, trip):
    entry, client, session_id, (_stocked, homeless), _ = trip
    await _ws(client, "home_stock/session/finish", session_id=session_id)
    payload = {"line_id": homeless, "location_id": 1, "best_before": "2026-12-20",
               "estimate_best_before": True}

    answer = await _ws(client, "home_stock/session/store_line", **payload)
    assert answer["success"] is False
    with pytest.raises(vol.Invalid):
        await hass.services.async_call("home_stock", "store_shopping_line", payload,
                                       blocking=True, return_response=True)

    count = entry.runtime_data.manager.db.read().execute(
        "SELECT COUNT(*) FROM batch WHERE best_before = '2026-12-20'").fetchone()[0]
    assert count == 0
