"""What the Stock tab reads before grouping: `home_stock/stock/view_settings`.

The tab's « À consommer vite » card must say what the expiry sensors say, so
it reads the same threshold (the entry's `expiration_alert_days` option) and
the same civil date (the household's, in Home Assistant's time zone) from the
server instead of guessing them on the device. Also: `batches/list` carries
`best_before_estimated`, the flag behind the « ~ » pill.
"""
from __future__ import annotations

from freezegun import freeze_time
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.home_stock.const import (
    CONF_EXPIRATION_ALERT_DAYS,
    DEFAULT_EXPIRATION_ALERT_DAYS,
    DOMAIN,
)

COMMAND = "home_stock/stock/view_settings"
# 00:30 on the 15th in Tokyo; still the 14th in UTC.
MIDNIGHT_AHEAD = "2026-11-14T15:30:00+00:00"


async def _entry_with_options(hass: HomeAssistant, options: dict) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, data={}, options=options)
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _ask(client) -> dict:
    await client.send_json_auto_id({"type": COMMAND})
    return await client.receive_json()


async def test_the_threshold_is_the_entry_option(hass: HomeAssistant, hass_ws_client):
    # A value the default could not produce by accident.
    assert DEFAULT_EXPIRATION_ALERT_DAYS != 9
    await _entry_with_options(hass, {CONF_EXPIRATION_ALERT_DAYS: 9})
    message = await _ask(await hass_ws_client(hass))
    assert message["success"] is True
    assert message["result"]["expiration_alert_days"] == 9


async def test_the_threshold_defaults_like_the_sensors(hass: HomeAssistant, setup_entry,
                                                       hass_ws_client):
    await setup_entry()
    message = await _ask(await hass_ws_client(hass))
    assert message["result"]["expiration_alert_days"] == DEFAULT_EXPIRATION_ALERT_DAYS


async def test_today_is_the_household_civil_date(hass: HomeAssistant, setup_entry,
                                                 hass_ws_client):
    await hass.config.async_set_time_zone("Asia/Tokyo")
    await setup_entry()
    client = await hass_ws_client(hass)
    with freeze_time(MIDNIGHT_AHEAD):
        message = await _ask(client)
    # Already the 15th in Tokyo, while UTC still says the 14th.
    assert message["result"]["today"] == "2026-11-15"


async def test_the_wall_tablet_may_read_it(hass: HomeAssistant, setup_entry, hass_ws_client,
                                           hass_read_only_access_token):
    await setup_entry()
    client = await hass_ws_client(hass, hass_read_only_access_token)
    message = await _ask(client)
    assert message["success"] is True
    assert set(message["result"]) == {"expiration_alert_days", "today"}


async def test_not_loaded_is_a_refusal_not_a_crash(hass: HomeAssistant, setup_entry,
                                                   hass_ws_client):
    entry = await setup_entry()
    client = await hass_ws_client(hass)
    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    message = await _ask(client)
    assert message["success"] is False
    assert message["error"]["code"] == "not_loaded"


async def test_batches_list_carries_the_estimated_flag(hass: HomeAssistant, setup_entry,
                                                       hass_ws_client):
    entry = await setup_entry(with_article=True)
    manager = entry.runtime_data.manager

    def seed() -> None:
        manager.add_stock(article_id=1, quantity=500.0, location_id=1,
                          best_before="2026-12-10", best_before_estimated=True)
        manager.add_stock(article_id=1, quantity=500.0, location_id=1,
                          best_before="2026-12-11")

    await hass.async_add_executor_job(seed)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "home_stock/batches/list"})
    message = await client.receive_json()
    flags = {b["best_before"]: b["best_before_estimated"]
             for b in message["result"]["batches"]}
    assert flags == {"2026-12-10": 1, "2026-12-11": 0}
