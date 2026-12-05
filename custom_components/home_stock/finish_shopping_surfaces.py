"""Finish a trip and put away what it left: websocket commands and services.

- `home_stock/session/finish` / `home_stock.finish_shopping`: the rule is in
  `finish_shopping.py`. The trip is named (`session_id`, required): a replay
  answers for that trip and never lands on the one open by then.
- `home_stock/session/store_line` / `home_stock.store_shopping_line`: one
  line into stock (`ShoppingService.store_line`); `remember_location` also
  makes the location the product's default and `estimate_best_before`
  dates it like a finish: the put-away card's tap on the Stock tab.
- `home_stock/session/unstored`: a read for the put-away card.

Each pair reads the same fields, so they refuse and accept exactly the
same inputs. `idempotency_key` is accepted and ignored: both writes are
idempotent on their own (the named trip; `shopping_line:{id}`), and the
panel's offline queue stamps a key on every action.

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
from .error_surface import send_domain_error
from .finish_shopping import finish_shopping
from .services import _run
from .shopping import ShoppingError
from .storage import repositories as repo
from .validators import bounded_int, bounded_text, iso_date

FINISH_COMMAND: Final = "home_stock/session/finish"
STORE_LINE_COMMAND: Final = "home_stock/session/store_line"
UNSTORED_COMMAND: Final = "home_stock/session/unstored"
SERVICE: Final = "finish_shopping"
STORE_LINE_SERVICE: Final = "store_shopping_line"

_ID: Final = vol.All(bounded_int, vol.Range(min=1, msg="id must be at least 1"))
FIELDS: Final = {
    vol.Required("session_id"): _ID,
    vol.Optional("idempotency_key"): bounded_text,
}
STORE_LINE_FIELDS: Final = {
    vol.Required("line_id"): _ID,
    vol.Required("location_id"): _ID,
    vol.Optional("best_before"): iso_date,
    vol.Optional("remember_location", default=False): bool,
    # Date the batch like « Terminer » does (`shopping.estimated_best_before`),
    # marked estimated: the put-away card's tap on the Stock tab.
    vol.Optional("estimate_best_before", default=False): bool,
    vol.Optional("idempotency_key"): bounded_text,
}


def _one_date_source(data: dict[str, Any]) -> dict[str, Any]:
    """A date given, or a date estimated: never both. Part of the one schema
    both surfaces read, so both refuse alike."""
    if data.get("estimate_best_before") and data.get("best_before") is not None:
        raise vol.Invalid("best_before and estimate_best_before are exclusive")
    return data

_NOT_LOADED: Final = "Le garde-manger n'est pas configuré."


def _entry(hass: HomeAssistant):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


async def _finish(hass: HomeAssistant, entry, session_id: int) -> dict[str, Any]:
    """Run the rule, then refresh: the new batches, the put-away sensor and
    the emptied list must show now, not at the next poll."""
    runtime = entry.runtime_data
    shopping = runtime.shopping
    result = await hass.async_add_executor_job(partial(
        finish_shopping, shopping, session_id, today=shopping.civil_today()))
    await runtime.coordinator.async_request_refresh()
    return result


def _store_line(entry, data: dict[str, Any]):
    return partial(
        entry.runtime_data.shopping.store_line, data["line_id"],
        location_id=data["location_id"], best_before=data.get("best_before"),
        estimate_best_before=data["estimate_best_before"],
        remember_location=data["remember_location"])


@websocket_api.websocket_command({vol.Required("type"): FINISH_COMMAND, **FIELDS})
@websocket_api.async_response
async def session_finish(hass, connection, msg) -> None:
    """Stock every line of the trip, leave the homeless ones, close it."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    try:
        result = await _finish(hass, entry, msg["session_id"])
    except ShoppingError as err:
        # Same code as every other session refusal (websocket_api._shopping_error).
        connection.send_error(msg["id"], "shopping_refused", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(vol.All(
    vol.Schema({vol.Required("type"): STORE_LINE_COMMAND, **STORE_LINE_FIELDS}),
    _one_date_source))
@websocket_api.async_response
async def session_store_line(hass, connection, msg) -> None:
    """Put one bought line away, in any trip that has not stored it yet."""
    entry = _entry(hass)
    if entry is None:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    try:
        result = await hass.async_add_executor_job(_store_line(entry, msg))
    except ShoppingError as err:
        connection.send_error(msg["id"], "shopping_refused", str(err))
        return
    except (LookupError, ValueError, OverflowError) as err:
        # UnitError is a ValueError. Backstop: the schema bounds every id.
        send_domain_error(connection, msg["id"], err)
        return
    await entry.runtime_data.coordinator.async_request_refresh()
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
        return await _finish(hass, entry, call.data["session_id"])
    except ShoppingError as err:
        raise HomeAssistantError(str(err)) from err


async def _store_line_service(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    entry = _entry(hass)
    if entry is None:
        raise HomeAssistantError(_NOT_LOADED)
    try:
        # _run: the same French translation of domain errors as every service.
        result = await _run(hass, _store_line(entry, call.data))
    except ShoppingError as err:
        raise HomeAssistantError(str(err)) from err
    await entry.runtime_data.coordinator.async_request_refresh()
    return result


def async_register_finish_shopping_surfaces(hass: HomeAssistant) -> None:
    """Register the commands and the service once; a reload of the entry
    must not register twice."""
    if hass.services.has_service(DOMAIN, SERVICE):
        return
    register_command(hass, session_finish)
    register_command(hass, session_store_line)
    register_command(hass, session_unstored)
    # Both act AND answer what they did: OPTIONAL, as for set_best_before.
    register_service(
        hass, SERVICE, partial(_service, hass), schema=vol.Schema(FIELDS),
        supports_response=SupportsResponse.OPTIONAL)
    register_service(
        hass, STORE_LINE_SERVICE, partial(_store_line_service, hass),
        schema=vol.All(vol.Schema(STORE_LINE_FIELDS), _one_date_source),
        supports_response=SupportsResponse.OPTIONAL)
