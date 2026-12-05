"""What the panel's Stock tab reads before it groups: `home_stock/stock/view_settings`.

The tab's eat-soon card must say what the expiry sensors say. So the tab
does not guess either input on the device: it reads the entry's
`expiration_alert_days` option, with the same default the coordinator passes
to `summary(expiration_alert_days=...)`, and the household's civil date in
Home Assistant's time zone (`ShoppingService.civil_today`, the date every
put-away already uses). A kitchen tablet whose own clock or zone is off
would otherwise move a batch in or out of the card on its own.

A read with no service counterpart: nothing to keep in parity. Not
admin-only: the wall tablet opens the Stock tab. Kept out of
`websocket_api.py`, which is already far past this project's line limit.
Registered from `__init__.py`.
"""
from __future__ import annotations

from typing import Final

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant

from .admin_only import register_command
from .const import CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS, DOMAIN

COMMAND: Final = "home_stock/stock/view_settings"

_NOT_LOADED: Final = "Le garde-manger n'est pas configuré."


@websocket_api.websocket_command({vol.Required("type"): COMMAND})
@websocket_api.callback
def stock_view_settings(hass: HomeAssistant, connection, msg) -> None:
    """The expiry threshold and today's civil date, as the sensors see them."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        connection.send_error(msg["id"], "not_loaded", _NOT_LOADED)
        return
    entry = entries[0]
    connection.send_result(msg["id"], {
        "expiration_alert_days": entry.options.get(
            CONF_EXPIRATION_ALERT_DAYS, DEFAULT_EXPIRATION_ALERT_DAYS),
        "today": entry.runtime_data.shopping.civil_today().isoformat(),
    })


def async_register_stock_view_surfaces(hass: HomeAssistant) -> None:
    """Register the command. Registering it again on an entry reload only
    replaces the handler with itself, as for `async_register_websocket`."""
    register_command(hass, stock_view_settings)
