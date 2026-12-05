"""Finish a trip, and list what is left to put away: websocket and service.

`home_stock/session/finish` and `home_stock.finish_shopping` run the same
rule (`finish_shopping.py`) from the same fields, so they refuse and accept
exactly the same inputs. `home_stock/session/unstored` is a read for the
« À ranger » card.

`idempotency_key` is honoured on both: the panel's offline queue replays a
finish it could not confirm, and a replay must answer what the first call
did instead of a refusal.

Kept out of `websocket_api.py` and `services.py`, which are already far past
this project's line limit. Registered once from `__init__.py`.
"""
from __future__ import annotations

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
from .const import DOMAIN
from .finish_shopping import finish_shopping
from .shopping import ShoppingError
from .storage import repositories as repo
from .validators import bounded_text

FINISH_COMMAND: Final = "home_stock/session/finish"
UNSTORED_COMMAND: Final = "home_stock/session/unstored"
SERVICE: Final = "finish_shopping"

FIELDS: Final = {vol.Optional("idempotency_key"): bounded_text}

_NOT_LOADED: Final = "Le garde-manger n'est pas configuré."


def _entry(hass: HomeAssistant):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


async def _finish(hass: HomeAssistant, entry, key: str | None) -> dict[str, Any]:
    """Run the rule, then refresh: the new batches, the put-away sensor and
    the emptied list must show now, not at the next poll."""
    runtime = entry.runtime_data
    shopping = runtime.shopping
    result = await hass.async_add_executor_job(partial(
        finish_shopping, shopping, today=shopping.civil_today(),
        idempotency_key=key))
    await runtime.coordinator.async_request_refresh()
    return result


@websocket_api.websocket_command({vol.Required("type"): FINISH_COMMAND, **FIELDS})
@websocket_api.async_response
async def session_finish(hass, connection, msg) -> None:
    """Stock every line of the trip, leave the homeless ones, close it."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    try:
        result = await _finish(hass, entry, msg.get("idempotency_key"))
    except ShoppingError as err:
        # Same code as every other session refusal (websocket_api._shopping_error).
        connection.send_error(msg["id"], "shopping_refused", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): UNSTORED_COMMAND})
@websocket_api.async_response
async def session_unstored(hass, connection, msg) -> None:
    """Every bought line no trip could put away yet."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    conn = entry.runtime_data.manager.db.read()
    lines = await hass.async_add_executor_job(repo.unstored_lines, conn)
    connection.send_result(msg["id"], {"lines": lines})


async def _service(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    entry = _entry(hass)
    if entry is None:
        raise HomeAssistantError(_NOT_LOADED)
    try:
        return await _finish(hass, entry, call.data.get("idempotency_key"))
    except ShoppingError as err:
        raise HomeAssistantError(str(err)) from err


def async_register_finish_shopping_surfaces(hass: HomeAssistant) -> None:
    """Register the commands and the service once; a reload of the entry
    must not register twice."""
    if hass.services.has_service(DOMAIN, SERVICE):
        return
    register_command(hass, session_finish)
    register_command(hass, session_unstored)
    register_service(
        hass, SERVICE, partial(_service, hass), schema=vol.Schema(FIELDS),
        # It acts AND answers what it did: OPTIONAL, as for set_best_before.
        supports_response=SupportsResponse.OPTIONAL,
    )
