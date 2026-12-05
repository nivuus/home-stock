"""Change or clear a batch's best-before date: websocket command and service.

`home_stock/batch/set_best_before` and `home_stock.set_best_before`. Both are
thin: the rule lives in `best_before.py`. Both read the same fields, built
from `validators.py`, so they refuse and accept exactly the same inputs.

`best_before` is REQUIRED and may be null: null clears the date. An omitted
key is refused rather than read as "clear" — a script that forgot the field
must not silently wipe a date.

`idempotency_key` is accepted and ignored: setting a date is idempotent by
value, and the panel's offline queue stamps a key on every action.

Not admin-only, like `open_batch` and `transfer_batch`, the other gestures on
one batch: the wall tablet corrects a date as it opens a jar.

Kept out of `websocket_api.py` and `services.py`, which are already far past
this project's line limit. Registered once from `__init__.py`.
"""
from __future__ import annotations

from datetime import datetime
from functools import partial
from typing import Any, Final

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
)
from homeassistant.exceptions import HomeAssistantError

from .admin_only import register_command, register_service
from .best_before import set_best_before
from .const import CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS, DOMAIN
from .coordinator import async_resolve_time_zone
from .domain.errors import TranslatedError
from .error_surface import send_domain_error, service_error
from .validators import bounded_int, bounded_text, iso_date

COMMAND: Final = "home_stock/batch/set_best_before"
SERVICE: Final = "set_best_before"

_ID: Final = vol.All(bounded_int, vol.Range(min=1, msg="id must be at least 1"))
FIELDS: Final = {
    vol.Required("batch_id"): _ID,
    # iso_date lets None through: that is the "no date" this field allows.
    vol.Required("best_before"): iso_date,
    vol.Optional("idempotency_key"): bounded_text,
}

_NOT_LOADED: Final = "Le garde-manger n'est pas configuré."


def _entry(hass: HomeAssistant):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


async def _apply(hass: HomeAssistant, entry, batch_id: int,
                 best_before: str | None) -> dict[str, Any]:
    """Run the rule, then refresh: the expiry alert and the to-do list must
    drop a batch whose date moved away now, not at the next poll."""
    tz = await async_resolve_time_zone(hass)
    days = entry.options.get(CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS)
    runtime = entry.runtime_data
    result = await hass.async_add_executor_job(partial(
        set_best_before, runtime.manager.db, batch_id, best_before,
        today=datetime.now(tz).date().isoformat(), expiration_alert_days=days))
    await runtime.coordinator.async_request_refresh()
    return result


@websocket_api.websocket_command({vol.Required("type"): COMMAND, **FIELDS})
@websocket_api.async_response
async def batch_set_best_before(hass, connection, msg) -> None:
    """Set or clear the best-before date of a batch still in stock."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    try:
        result = await _apply(hass, entry, msg["batch_id"], msg["best_before"])
    except LookupError as err:
        send_domain_error(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], result)


async def _service(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    entry = _entry(hass)
    if entry is None:
        raise HomeAssistantError(_NOT_LOADED)
    try:
        return await _apply(hass, entry, call.data["batch_id"], call.data["best_before"])
    except TranslatedError as err:
        raise service_error(err) from err


def async_register_best_before_surfaces(hass: HomeAssistant) -> None:
    """Register the command and the service once; a reload of the entry must
    not register twice."""
    if hass.services.has_service(DOMAIN, SERVICE):
        return
    register_command(hass, batch_set_best_before)
    register_service(
        hass, SERVICE, partial(_service, hass), schema=vol.Schema(FIELDS),
        # It acts AND answers what it did: OPTIONAL, as for the deletes.
        supports_response=SupportsResponse.OPTIONAL,
    )
