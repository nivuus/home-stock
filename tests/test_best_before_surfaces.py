"""Changing a batch's best-before date from the websocket and the service.

The rule is tested in tests/test_best_before.py; this file holds what only
the surfaces can break: registration, the same answers on both sides, the
refresh that drops the batch from the entities, and who may call.
"""
from __future__ import annotations

import itertools
from datetime import date, timedelta
from functools import partial

import pytest
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from custom_components.home_stock.best_before import set_best_before

_IDS = itertools.count(1)


def _in(days: int) -> str:
    # Relative to the real clock: the surfaces read today's civil date.
    return (date.today() + timedelta(days=days)).isoformat()


@pytest.fixture
async def seeded(hass: HomeAssistant, setup_entry):
    """Two open batches expiring tomorrow (subject, bystander) and one closed."""
    entry = await setup_entry(with_article=True)
    manager = entry.runtime_data.manager

    def work():
        ids = {key: manager.add_stock(article_id=1, quantity=500.0, location_id=1,
                                      best_before=_in(1))
               for key in ("subject", "bystander", "closed")}
        manager.consume_batch(ids["closed"], quantity=500.0)
        return ids

    ids = await hass.async_add_executor_job(work)
    await entry.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    return entry, ids


async def _ws(client, **payload):
    await client.send_json({"id": next(_IDS), "type": "home_stock/batch/set_best_before",
                            **payload})
    return await client.receive_json()


async def _call(hass, data, *, user=None):
    return await hass.services.async_call(
        "home_stock", "set_best_before", data, blocking=True, return_response=True,
        context=Context(user_id=user.id) if user else None)


def _best_before(entry, batch_id):
    return entry.runtime_data.manager.db.read().execute(
        "SELECT best_before FROM batch WHERE id = ?", (batch_id,)).fetchone()["best_before"]


async def _todo_ids(hass) -> list[str]:
    items = await hass.services.async_call(
        "todo", "get_items", {"entity_id": "todo.home_stock_expirations"},
        blocking=True, return_response=True)
    return [item["uid"] for item in items["todo.home_stock_expirations"]["items"]]


async def test_both_surfaces_are_registered(hass: HomeAssistant, setup_entry):
    await setup_entry()
    assert hass.services.has_service("home_stock", "set_best_before")
    from homeassistant.components.websocket_api import DOMAIN as WS
    assert "home_stock/batch/set_best_before" in hass.data[WS]


async def test_the_websocket_pushes_a_date_and_the_entities_drop_the_batch(
        hass: HomeAssistant, seeded, hass_ws_client):
    entry, ids = seeded
    assert hass.states.get("binary_sensor.home_stock_expirations").state == "on"
    client = await hass_ws_client(hass)

    answer = await _ws(client, batch_id=ids["subject"], best_before=_in(365))
    await hass.async_block_till_done()

    assert answer["success"], answer
    assert answer["result"] == {"batch_id": ids["subject"],
                                "previous_best_before": _in(1), "best_before": _in(365)}
    assert _best_before(entry, ids["subject"]) == _in(365)
    assert _best_before(entry, ids["bystander"]) == _in(1)
    # The refresh happened: no waiting for the next poll.
    attributes = hass.states.get("binary_sensor.home_stock_expirations").attributes
    assert [b["batch_id"] for b in attributes["batches"]] == [ids["bystander"]]
    assert await _todo_ids(hass) == [str(ids["bystander"])]


async def test_the_service_clears_a_date_and_the_alert_goes_off(
        hass: HomeAssistant, seeded):
    entry, ids = seeded
    # The bystander's date goes first, through the rule and without a refresh:
    # two service calls in a row would meet the coordinator's refresh
    # debouncer, which is not what this test is about.
    await hass.async_add_executor_job(partial(
        set_best_before, entry.runtime_data.manager.db, ids["bystander"], None,
        today=_in(0), expiration_alert_days=3))
    assert hass.states.get("binary_sensor.home_stock_expirations").state == "on"

    answer = await _call(hass, {"batch_id": ids["subject"], "best_before": None})
    await hass.async_block_till_done()

    assert answer == {"batch_id": ids["subject"], "previous_best_before": _in(1),
                      "best_before": None}
    assert _best_before(entry, ids["subject"]) is None
    assert hass.states.get("binary_sensor.home_stock_expirations").state == "off"
    assert await _todo_ids(hass) == []


async def test_a_closed_batch_is_refused_on_both_surfaces(
        hass: HomeAssistant, seeded, hass_ws_client):
    entry, ids = seeded
    client = await hass_ws_client(hass)

    answer = await _ws(client, batch_id=ids["closed"], best_before=None)
    assert not answer["success"]
    assert answer["error"]["code"] == "not_found"
    assert answer["error"]["translation_key"] == "batch_not_open"

    with pytest.raises(HomeAssistantError) as caught:
        await _call(hass, {"batch_id": ids["closed"], "best_before": None})
    assert caught.value.translation_key == "batch_not_open"
    assert _best_before(entry, ids["closed"]) == _in(1)


async def test_a_standard_user_may_change_a_date(
        hass: HomeAssistant, seeded, hass_read_only_user):
    """Like open_batch and transfer_batch: not an admin-only gesture."""
    entry, ids = seeded
    await _call(hass, {"batch_id": ids["subject"], "best_before": _in(30)},
                user=hass_read_only_user)
    assert _best_before(entry, ids["subject"]) == _in(30)


async def test_the_service_is_documented(hass: HomeAssistant, setup_entry):
    """A field in the schema and missing from services.yaml is one the
    interface never shows."""
    from pathlib import Path

    import yaml

    from custom_components.home_stock import best_before_surfaces as module

    described = yaml.safe_load(
        (Path(module.__file__).parent / "services.yaml").read_text(encoding="utf-8"))
    assert set(described["set_best_before"]["fields"]) == {str(k) for k in module.FIELDS}


async def test_a_correction_inside_the_window_does_not_announce_again(
        hass: HomeAssistant, seeded, hass_ws_client):
    """The refresh after the write triggers a claim: a batch already announced
    as approaching, still approaching, must not fire the event a second time."""
    _, ids = seeded
    fired = hass.states.get("event.home_stock_expiration").state
    client = await hass_ws_client(hass)

    answer = await _ws(client, batch_id=ids["subject"], best_before=_in(2))
    await hass.async_block_till_done()

    assert answer["success"], answer
    assert hass.states.get("event.home_stock_expiration").state == fired


async def test_the_offline_queue_key_is_accepted_on_both_surfaces(
        hass: HomeAssistant, seeded, hass_ws_client):
    """The panel's offline queue stamps an idempotency_key on every write: a
    schema without it would refuse every date the batch sheet sends. Setting
    a date is idempotent by value, so the key is accepted and ignored."""
    entry, ids = seeded
    client = await hass_ws_client(hass)

    answer = await _ws(client, batch_id=ids["subject"], best_before=_in(30),
                       idempotency_key="sheet-date-1")
    assert answer["success"], answer
    assert _best_before(entry, ids["subject"]) == _in(30)

    await _call(hass, {"batch_id": ids["bystander"], "best_before": _in(40),
                       "idempotency_key": "sheet-date-2"})
    assert _best_before(entry, ids["bystander"]) == _in(40)
