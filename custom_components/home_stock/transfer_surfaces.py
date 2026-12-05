"""Move a batch to another location: websocket command and service.

`home_stock/batch/transfer` and `home_stock.transfer_batch` — the stock
screen's « Déplacer ». Both are thin: the rule is
`StockManager.transfer_batch`. Both read the same fields, so they refuse and
accept exactly the same inputs, and an unknown batch or location is the same
translated refusal on both sides.

`idempotency_key` is stored on the transfer movement (namespaced
`transfer_batch:`): the panel's offline queue stamps a key on every action
and replays in order, and a replayed key answers the first move without
moving the batch again or writing a second journal row — even if a later
move has taken the batch elsewhere since.

Not admin-only, like `open_batch` and `set_best_before`: the wall tablet
moves a jar from the freezer to the fridge.

The service used to live in `services.py`; it moved here with its schema so
the two surfaces share one. Kept out of `websocket_api.py` and
`services.py`, which are already far past this project's line limit.
Registered once from `__init__.py`.
"""
from __future__ import annotations

from functools import partial
from typing import Final

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError

from .admin_only import register_command, register_service
from .const import DOMAIN
from .error_surface import send_domain_error
from .services import _run
from .validators import bounded_int, bounded_text

COMMAND: Final = "home_stock/batch/transfer"
SERVICE: Final = "transfer_batch"

_ID: Final = vol.All(bounded_int, vol.Range(min=1, msg="id must be at least 1"))
FIELDS: Final = {
    vol.Required("batch_id"): _ID,
    vol.Required("location_id"): _ID,
    vol.Optional("idempotency_key"): bounded_text,
}

_NOT_LOADED: Final = "Le garde-manger n'est pas configuré."


def _entry(hass: HomeAssistant):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


def _transfer(entry, data):
    return partial(entry.runtime_data.manager.transfer_batch,
                   data["batch_id"], data["location_id"],
                   idempotency_key=data.get("idempotency_key"))


@websocket_api.websocket_command({vol.Required("type"): COMMAND, **FIELDS})
@websocket_api.async_response
async def batch_transfer(hass, connection, msg) -> None:
    """Move one batch; answers the batch moved."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    try:
        await hass.async_add_executor_job(_transfer(entry, msg))
    except (LookupError, ValueError, OverflowError) as err:
        # NotFoundError is both: an unknown batch or location, translated.
        send_domain_error(connection, msg["id"], err)
        return
    await entry.runtime_data.coordinator.async_request_refresh()
    connection.send_result(msg["id"], {"batch_id": msg["batch_id"]})


async def _service(hass: HomeAssistant, call: ServiceCall) -> None:
    entry = _entry(hass)
    if entry is None:
        raise HomeAssistantError(_NOT_LOADED)
    # _run: the same translation of domain errors as every service.
    await _run(hass, _transfer(entry, call.data))
    await entry.runtime_data.coordinator.async_request_refresh()


def async_register_transfer_surfaces(hass: HomeAssistant) -> None:
    """Register the command and the service once; a reload of the entry must
    not register twice."""
    if hass.services.has_service(DOMAIN, SERVICE):
        return
    register_command(hass, batch_transfer)
    register_service(hass, SERVICE, partial(_service, hass),
                     schema=vol.Schema(FIELDS))
