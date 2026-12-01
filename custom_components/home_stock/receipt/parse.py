"""A model's structured answer -> validated lines, one by one.

No network, no `hass`, no SQLite. `parse()` **never raises**: its only
caller is a receipt read, and an unreadable receipt is an inconvenience,
not a failure.

**The structured answer is validated anyway.** A schema constrains the
SHAPE, not the PLAUSIBILITY: nothing stops a model from returning a line
dearer than the whole receipt, or a date in 1970.

No absolute price ceiling: a receipt can be in any currency, and a number
that is absurd in one is ordinary in another (1 200 is a lunch in yen). The
checks that hold in every currency are the ones applied: no negative price,
no line dearer than the total printed under it, and the gap between the
lines and the total reported, never hidden.

**A faulty line is dropped ALONE**, unlike the Open Food Facts nutrition of
the first lot, where one out-of-range value refuses the whole product sheet.
The difference is deliberate: a product sheet is a coherent whole in which
one absurd value betrays the entire table; a receipt is a sequence of
independent lines, and losing the nineteen good ones because the twentieth
is unreadable helps nobody. The gap to the total makes the omission visible.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Mapping

from ..const import (
    MAX_RECEIPT_LINE_QUANTITY,
    MAX_RECEIPT_LINES,
    RECEIPT_BACKDATE_DAYS,
    RECEIPT_TOTAL_TOLERANCE,
)

# La forme demandée au modèle. Décrite ici et pas dans `task.py` : c'est le
# même fichier qui la demande et qui la vérifie, donc les deux ne peuvent
# pas diverger sans qu'un test le voie.
RECEIPT_STRUCTURE: dict[str, Any] = {
    "store": {"description": "The store name, as printed",
              "required": False, "selector": {"text": None}},
    "purchased_on": {"description": "The purchase date, as YYYY-MM-DD",
                     "required": False, "selector": {"text": None}},
    "total": {"description": "The total paid, in the receipt's currency",
              "required": False, "selector": {"number": None}},
    # Required: prices are refused unless it matches the configured currency.
    "currency": {"description": "The ISO 4217 code of the receipt's currency",
                 "required": True, "selector": {"text": None}},
    "lines": {
        "description": "One entry per item bought: label as printed, "
                       "quantity, unit price and total price",
        "required": False,
        "selector": {"object": None},
    },
}


@dataclass(frozen=True)
class ParsedLine:
    position: int
    label: str
    quantity: float | None
    unit_price: float | None
    total_price: float | None


@dataclass(frozen=True)
class ParsedReceipt:
    store: str | None = None
    purchased_on: str | None = None
    total: float | None = None
    currency: str | None = None
    lines: tuple[ParsedLine, ...] = ()
    dropped: tuple[str, ...] = ()
    total_gap: float | None = None
    warnings: tuple[str, ...] = ()


def _text(value: Any, *, limit: int = 200) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    return cleaned[:limit] or None


def _number(value: Any) -> float | None:
    """Un nombre fini, ou rien. `bool` est refusé : `True` vaut 1.0 en
    Python, et une quantité de `True` article n'a aucun sens."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _iso_day(value: Any) -> date | None:
    text = _text(value, limit=10)
    if text is None or len(text) != 10:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _parse_line(raw: Any, position: int, *, total: float | None,
                currency: str) -> tuple[ParsedLine | None, str | None]:
    if not isinstance(raw, Mapping):
        return None, f"ligne {position} : forme illisible"
    label = _text(raw.get("label"))
    if label is None:
        return None, f"ligne {position} : sans libellé"
    quantity = _number(raw.get("quantity"))
    if quantity is not None and not 0 < quantity <= MAX_RECEIPT_LINE_QUANTITY:
        # `0 <` strict : une ligne de zéro article n'a pas été achetée, c'est
        # une remise ou un point de fidélité déguisé.
        return None, f"« {label} » : quantité invraisemblable ({quantity})"
    prices = {}
    for field in ("unit_price", "total_price"):
        price = _number(raw.get(field))
        if price is not None and price < 0:
            return None, f"« {label} » : prix négatif ({price:g} {currency})"
        if (price is not None and total is not None
                and price > total * (1 + RECEIPT_TOTAL_TOLERANCE)):
            return None, (f"« {label} » : {price:g} {currency}, plus que le "
                          f"total du ticket ({total:g} {currency})")
        prices[field] = price
    if prices["unit_price"] is None and prices["total_price"] is None:
        # Un ticket sert à RELIRE DES PRIX. Une ligne qui n'en porte aucun
        # ne peut rien corriger, et la garder ferait croire à une lecture
        # utilisable — c'est l'écart au total qui doit la signaler.
        return None, f"« {label} » : aucun prix lu"
    return ParsedLine(
        position=position,
        label=label,
        quantity=quantity,
        unit_price=_number(raw.get("unit_price")),
        total_price=_number(raw.get("total_price")),
    ), None


def parse(payload: Any, *, session_started_on: str, today: str) -> ParsedReceipt:
    """Lire ce que le modèle a rendu, sans jamais lever."""
    if not isinstance(payload, Mapping):
        return ParsedReceipt()

    dropped: list[str] = []
    warnings: list[str] = []

    raw_lines = payload.get("lines")
    if not isinstance(raw_lines, (list, tuple)):
        raw_lines = []
    if len(raw_lines) > MAX_RECEIPT_LINES:
        warnings.append(
            f"Ticket tronqué : plus de {MAX_RECEIPT_LINES} lignes lues.")
        raw_lines = list(raw_lines)[:MAX_RECEIPT_LINES]

    currency = _text(payload.get("currency"), limit=8)
    # Shown next to amounts in messages; the ISO code as read, never a symbol
    # assumed from the household's own currency.
    unit = currency or "?"

    total = _number(payload.get("total"))
    if total is not None and total < 0:
        warnings.append(f"Total négatif ({total:g} {unit}), ignoré.")
        total = None

    lines: list[ParsedLine] = []
    for raw in raw_lines:
        line, refusal = _parse_line(raw, len(lines) + 1, total=total,
                                    currency=unit)
        if line is None:
            dropped.append(refusal or "ligne illisible")
            continue
        lines.append(line)

    purchased_on = _purchase_day(payload.get("purchased_on"),
                                 session_started_on=session_started_on,
                                 today=today, warnings=warnings)

    gap = _total_gap(total, lines)
    if gap is not None:
        warnings.append(
            f"La somme des lignes s'écarte du total de {abs(gap):g} {unit}.")

    return ParsedReceipt(
        store=_text(payload.get("store")),
        purchased_on=purchased_on,
        total=total,
        currency=currency,
        lines=tuple(lines),
        dropped=tuple(dropped),
        total_gap=gap,
        warnings=tuple(warnings),
    )


def _purchase_day(value: Any, *, session_started_on: str, today: str,
                  warnings: list[str]) -> str | None:
    """La date d'achat, si elle tombe dans la fenêtre plausible.

    Hors fenêtre, elle ne rend pas le ticket illisible : elle disparaît, et
    le panneau demande. Deux jours en arrière parce qu'on photographie
    parfois le ticket le lendemain matin — pas trois, parce qu'au-delà on
    ne parle plus du même voyage.
    """
    day = _iso_day(value)
    if day is None:
        return None
    started = _iso_day(session_started_on) or _iso_day(today)
    end = _iso_day(today)
    if started is None or end is None:
        return day.isoformat()
    if not (started - timedelta(days=RECEIPT_BACKDATE_DAYS)) <= day <= end:
        warnings.append(f"Date lue hors de la fenêtre plausible ({day.isoformat()}).")
        return None
    return day.isoformat()


def _total_gap(total: float | None, lines: list[ParsedLine]) -> float | None:
    """L'écart entre le total lu et la somme des lignes, au-delà de 2 %.

    Signalé, JAMAIS bloquant : c'est ce qui rend visible qu'une ligne a été
    écartée, et c'est plus utile qu'un refus qui ne dirait pas laquelle.
    """
    if total is None or not lines:
        return None
    summed = sum(line.total_price for line in lines
                 if line.total_price is not None)
    gap = total - summed
    if total <= 0 or abs(gap) <= total * RECEIPT_TOTAL_TOLERANCE:
        return None
    return round(gap, 4)
