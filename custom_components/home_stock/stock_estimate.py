"""Put one thing away with its date estimated: `stock/add` and `add_stock`.

The panel's item sheet puts a scanned item away directly when no trip is
open. Nobody read the package, so the date follows the rule « Terminer »
uses (`shopping.estimated_best_before`): today plus the product's learned
shelf life, marked estimated so it never feeds the learning, and no date at
all when the product has no shelf life.

A location picked by hand can become the product's default
(`REMEMBER_FIELD`), as the Stock tab's put-away card (`store_line`) does.

Both surfaces read `ESTIMATE_FIELD`, `REMEMBER_FIELD` and `one_date_source` from here, and the
session's `store_line` reads the same validator: a date given and a date
estimated are exclusive everywhere, refused alike by every surface.
"""
from __future__ import annotations

from datetime import date
from typing import Any, Final

import voluptuous as vol

from .application import StockManager, namespaced_key
from .domain.errors import NotFoundError
from .shopping import estimated_best_before
from .storage import repositories as repo

ESTIMATE_FIELD: Final = vol.Optional("estimate_best_before", default=False)
# Make this location the product's default, as the put-away card does.
REMEMBER_FIELD: Final = vol.Optional("remember_location", default=False)


def one_date_source(data: dict[str, Any]) -> dict[str, Any]:
    """A date given, or a date estimated: never both."""
    if data.get("estimate_best_before") and data.get("best_before") is not None:
        raise vol.Invalid("best_before and estimate_best_before are exclusive")
    return data


def add_stock(manager: StockManager, *, today: date,
              estimate_best_before: bool = False, remember_location: bool = False,
              **fields: Any) -> int:
    """`StockManager.add_stock`, dating the batch by its shelf life and
    remembering its location as the product's default, on request.

    `today` is the household's date of the put-away (of `occurred_at` when
    the put-away is backdated).

    One transaction: the shelf life is read, and the default location
    written, under the write lock that creates the batch. A replay of the
    same `idempotency_key` answers the batch the first call made
    (`add_stock_within` owns the key) and teaches nothing: as for
    `store_line`, only a real put-away may change the default, never the
    late replay of a choice the person has changed since.
    """
    if not estimate_best_before and not remember_location:
        return manager.add_stock(**fields)
    if estimate_best_before and fields.get("best_before") is not None:
        raise ValueError("a best-before date and an estimate are exclusive")
    with manager.db.write() as conn:
        article = repo.get_article(conn, fields["article_id"])
        if article is None:
            # The refusal `add_stock` itself gives, word for word.
            raise NotFoundError(f"unknown article {fields['article_id']}",
                                translation_key="article_not_found",
                                article_id=fields["article_id"])
        key = namespaced_key("add_stock", fields.get("idempotency_key"))
        replay = key is not None and repo.movement_exists(conn, key)
        if estimate_best_before:
            product = repo.get_product(conn, article["product_id"])
            guess = estimated_best_before(product["default_shelf_life_days"], today)
            fields = {**fields, "best_before": guess}
        batch_id = manager.add_stock_within(
            conn, **fields,
            best_before_estimated=estimate_best_before and fields["best_before"] is not None)
        if remember_location and not replay:
            repo.update_product_fields(
                conn, article["product_id"], {"default_location_id": fields["location_id"]})
        return batch_id
