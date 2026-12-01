"""One event entity for expiry announcements.

Grouped: one event per stage per refresh, carrying the list of batches. Firing
once per batch would put several state writes in the same second — and would
make a voice assistant say three sentences where one ("three things are going
off") is what a person wants.
"""
from __future__ import annotations

import asyncio
from datetime import datetime
from functools import partial

from homeassistant.components.event import ENTITY_ID_FORMAT, EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HomeStockConfigEntry
from .application import EXPIRY_STAGES
from .const import CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS
from .coordinator import HomeStockCoordinator, async_resolve_time_zone
from .entity import HomeStockEntity


class ExpirationEventEntity(HomeStockEntity, EventEntity):
    _attr_event_types = list(EXPIRY_STAGES)

    def __init__(self, coordinator: HomeStockCoordinator) -> None:
        super().__init__(coordinator, "expiration", ENTITY_ID_FORMAT)
        # Announcements started by a coordinator update, still running. The
        # entry closes the database right after its platforms are unloaded, so
        # removal must wait for these: one left behind would claim from a
        # closed database.
        self._announcing: set[asyncio.Task[None]] = set()
        self._removing = False

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        # The coordinator's first refresh happens before the platforms are set
        # up: claiming there would mark a fresh install's whole backlog as
        # announced with nobody listening. The entity claims, once it exists.
        await self._announce()

    @callback
    def _handle_coordinator_update(self) -> None:
        task = self.hass.async_create_task(self._announce())
        self._announcing.add(task)
        task.add_done_callback(self._announcing.discard)

    async def async_will_remove_from_hass(self) -> None:
        await super().async_will_remove_from_hass()
        self._removing = True
        if self._announcing:
            await asyncio.wait(set(self._announcing))

    async def _announce(self) -> None:
        days = self.coordinator.config_entry.options.get(
            CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS)
        # The household's civil date, in Home Assistant's configured zone.
        tz = await async_resolve_time_zone(self.hass)
        if self._removing:
            # The entity can no longer write its state: a claim now would mark
            # batches announced that nobody heard. Leave them unclaimed; the
            # next load announces them.
            return
        claimed = await self.hass.async_add_executor_job(partial(
            self.coordinator.manager.claim_expiry_announcements,
            expiration_alert_days=days, today=datetime.now(tz).date().isoformat()))
        for stage, batches in claimed:
            self._trigger_event(stage, {"count": len(batches), "batches": batches})
            self.async_write_ha_state()


async def async_setup_entry(hass: HomeAssistant, entry: HomeStockConfigEntry,
                            async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([ExpirationEventEntity(entry.runtime_data.coordinator)])
