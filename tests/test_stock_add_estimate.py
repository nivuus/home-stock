"""Putting one thing away outside a trip, with its date estimated.

The panel's item sheet puts a scanned item away directly when no trip is
open. Nobody reads the package then, so `stock/add` and the `add_stock`
service accept `estimate_best_before`: the date is today plus the product's
learned shelf life, marked estimated, the rule « Terminer » uses
(`shopping.estimated_best_before`). Both surfaces read one schema.
"""
from __future__ import annotations

import itertools
from datetime import timedelta

import pytest
import voluptuous as vol
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.home_stock.storage import repositories as repo

_IDS = itertools.count(1)


async def _ws(client, type_, **payload):
    await client.send_json({"id": next(_IDS), "type": type_, **payload})
    return await client.receive_json()


@pytest.fixture
async def ready(hass: HomeAssistant, setup_entry, hass_ws_client):
    """Article 1 (product 1, location 1) with a learned shelf life of 6 days."""
    entry = await setup_entry(with_article=True)
    manager = entry.runtime_data.manager

    def _seed():
        with manager.db.write() as conn:
            conn.execute("UPDATE product SET default_shelf_life_days = 6 WHERE id = 1")

    await hass.async_add_executor_job(_seed)
    return entry, await hass_ws_client(hass)


def _batch(entry, batch_id):
    return entry.runtime_data.manager.db.read().execute(
        "SELECT best_before, best_before_estimated FROM batch WHERE id = ?",
        (batch_id,)).fetchone()


async def test_the_websocket_estimates_the_date_and_marks_it(hass, ready):
    entry, client = ready
    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=1, estimate_best_before=True)

    assert answer["success"] is True, answer
    batch = _batch(entry, answer["result"]["batch_id"])
    today = entry.runtime_data.shopping.civil_today()
    assert batch["best_before"] == (today + timedelta(days=6)).isoformat()
    assert batch["best_before_estimated"] == 1


async def test_a_backdated_put_away_is_estimated_from_its_own_civil_day(hass, ready):
    """`occurred_at` says when it was really put away: the shelf life counts
    from that day as the household lived it, not from today nor from the
    UTC date (late evening west of Greenwich is already tomorrow in UTC)."""
    entry, client = ready
    lived = (dt_util.now() - timedelta(days=3)).replace(hour=23, minute=30, second=0, microsecond=0)
    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=1, estimate_best_before=True, occurred_at=lived.isoformat())

    assert answer["success"] is True, answer
    batch = _batch(entry, answer["result"]["batch_id"])
    assert batch["best_before"] == (lived.date() + timedelta(days=6)).isoformat()


async def test_the_service_estimates_the_date_and_marks_it(hass, ready):
    entry, _client = ready
    await hass.services.async_call(
        "home_stock", "add_stock",
        {"article_id": 1, "quantity": 500, "location_id": 1,
         "estimate_best_before": True}, blocking=True)

    row = entry.runtime_data.manager.db.read().execute(
        "SELECT best_before, best_before_estimated FROM batch").fetchone()
    today = entry.runtime_data.shopping.civil_today()
    assert (row["best_before"], row["best_before_estimated"]) == (
        (today + timedelta(days=6)).isoformat(), 1)


async def test_no_shelf_life_means_no_date(hass, ready):
    entry, client = ready
    with entry.runtime_data.manager.db.write() as conn:
        conn.execute("UPDATE product SET default_shelf_life_days = NULL WHERE id = 1")

    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=1, estimate_best_before=True)

    assert answer["success"] is True, answer
    batch = _batch(entry, answer["result"]["batch_id"])
    assert (batch["best_before"], batch["best_before_estimated"]) == (None, 0)


async def test_both_surfaces_refuse_a_date_with_an_estimate(hass, ready):
    entry, client = ready
    payload = {"article_id": 1, "quantity": 500, "location_id": 1,
               "best_before": "2026-12-20", "estimate_best_before": True}

    answer = await _ws(client, "home_stock/stock/add", **payload)
    assert answer["success"] is False
    with pytest.raises(vol.Invalid):
        await hass.services.async_call("home_stock", "add_stock", payload, blocking=True)

    count = entry.runtime_data.manager.db.read().execute(
        "SELECT COUNT(*) FROM batch").fetchone()[0]
    assert count == 0


async def test_an_estimated_date_teaches_no_shelf_life(hass, ready):
    entry, client = ready
    for _ in range(3):
        answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                           location_id=1, estimate_best_before=True)
        assert answer["success"] is True, answer

    conn = entry.runtime_data.manager.db.read()
    assert repo.recent_shelf_lives(conn, 1) == []
    assert repo.get_product(conn, 1)["default_shelf_life_days"] == 6


async def test_without_the_flag_nothing_changes(hass, ready):
    entry, client = ready
    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=1, best_before="2026-12-20")

    batch = _batch(entry, answer["result"]["batch_id"])
    assert (batch["best_before"], batch["best_before_estimated"]) == ("2026-12-20", 0)


async def test_a_replay_with_the_same_key_makes_one_batch(hass, ready):
    entry, client = ready
    payload = {"article_id": 1, "quantity": 500, "location_id": 1,
               "estimate_best_before": True, "idempotency_key": "fiche-put-away-1"}
    first = await _ws(client, "home_stock/stock/add", **payload)
    again = await _ws(client, "home_stock/stock/add", **payload)

    assert first["result"]["batch_id"] == again["result"]["batch_id"]
    count = entry.runtime_data.manager.db.read().execute(
        "SELECT COUNT(*) FROM batch").fetchone()[0]
    assert count == 1


def _second_location(entry) -> int:
    with entry.runtime_data.manager.db.write() as conn:
        return repo.insert_location(conn, name="Cellier", kind="pantry")


def _default_location(entry):
    return repo.get_product(entry.runtime_data.manager.db.read(), 1)["default_location_id"]


async def test_a_picked_location_becomes_the_default_on_both_surfaces(hass, ready):
    """The item sheet's location pills remember the choice, as Stock's
    « À ranger » card does (`store_line`'s `remember_location`)."""
    entry, client = ready
    cellar = _second_location(entry)
    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=cellar, estimate_best_before=True, remember_location=True)
    assert answer["success"] is True, answer
    assert _default_location(entry) == cellar

    await hass.services.async_call(
        "home_stock", "add_stock",
        {"article_id": 1, "quantity": 500, "location_id": 1, "remember_location": True},
        blocking=True)
    assert _default_location(entry) == 1


async def test_without_remember_the_default_location_stays(hass, ready):
    entry, client = ready
    before = _default_location(entry)
    answer = await _ws(client, "home_stock/stock/add", article_id=1, quantity=500,
                       location_id=_second_location(entry))
    assert answer["success"] is True, answer
    assert _default_location(entry) == before


async def test_a_late_replay_does_not_overwrite_a_default_changed_since(hass, ready):
    """Only a real put-away teaches, as for `store_line`: the replay of a
    queued write must not undo a choice the person made in between."""
    entry, client = ready
    cellar = _second_location(entry)
    payload = {"article_id": 1, "quantity": 500, "location_id": cellar,
               "remember_location": True, "idempotency_key": "fiche-put-away:1"}
    assert (await _ws(client, "home_stock/stock/add", **payload))["success"] is True
    with entry.runtime_data.manager.db.write() as conn:
        repo.update_product_fields(conn, 1, {"default_location_id": 1})

    assert (await _ws(client, "home_stock/stock/add", **payload))["success"] is True
    assert _default_location(entry) == 1
