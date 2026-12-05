"""Change or clear the best-before date of a batch still in stock.

`open_batch` can only bring a date FORWARD (a product that keeps N days once
opened); nothing could push one later or remove it. A date imported wrong — a
spice jar that should carry none, a bag of rice whose real date is a year
later — stayed wrong for good, and kept the batch in the expiry alert.

What is written, and what is not:

- The batch row's `best_before`, like `open_batch` does. No movement: the
  journal records quantities, and a date is not one. Writing a zero-quantity
  movement would need a reason code that means nothing to the totals, so the
  change follows `open_batch`'s precedent instead — the only other writer of
  this column, which journals nothing either. The caller gets the previous and
  the new date back, and the change is logged at INFO.
- The expiry announcement stage, restated against the new date (see
  `restated_stage`), in the same transaction.

Kept out of `application.py`, already far over this project's line limit.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any

from .application import EXPIRY_STAGES
from .domain.errors import NotFoundError
from .storage.database import Database

_LOGGER = logging.getLogger(__name__)


def warranted_stage(best_before: str | None, *, today: str,
                    expiration_alert_days: int) -> str | None:
    """The stage a date calls for on `today`: what `claim_expiry_announcements`
    would announce for it, or None when it would announce nothing."""
    if best_before is None:
        return None
    reference = date.fromisoformat(today)
    day = date.fromisoformat(best_before)
    if day > reference + timedelta(days=expiration_alert_days):
        return None
    return "expired" if day < reference else "approaching"


def restated_stage(announced: str | None, best_before: str | None, *,
                   today: str, expiration_alert_days: int) -> str | None:
    """The announced stage, lowered to what the new date still warrants.

    Lowered, never raised: a stage says what has ALREADY been announced, and
    a date being corrected announces nothing by itself. The next claim does
    that, at its usual time.

    - A cleared date, or one pushed out of the alert window, forgets the
      stage: the batch is announced again when it really comes close.
    - An expired batch pushed back inside the window keeps `approaching`
      only: it was announced at least that far, and repeating it now would
      announce what the person has just typed.
    - A date moved earlier, or within the same stage, keeps its stage: the
      claim moves it on when the time comes, exactly once.
    """
    if announced is None:
        return None
    warranted = warranted_stage(best_before, today=today,
                                expiration_alert_days=expiration_alert_days)
    if warranted is None:
        return None
    if EXPIRY_STAGES.index(announced) > EXPIRY_STAGES.index(warranted):
        return warranted
    return announced


def set_best_before(db: Database, batch_id: int, best_before: str | None, *,
                    today: str, expiration_alert_days: int) -> dict[str, Any]:
    """Set a batch's best-before date, or clear it with None.

    Any call makes the date a confirmed one: `best_before_estimated` goes back
    to 0, whether the date changed, was confirmed as shown, or was cleared.

    `best_before` is an ISO date already validated by the surface
    (`validators.iso_date`). `today` is the household's civil date: the
    stage it restates is compared against it, as the claim does.

    Raises NotFoundError for an unknown or closed batch: a closed batch is
    history, and its date is part of what happened.
    """
    with db.write() as conn:
        row = conn.execute(
            "SELECT best_before, best_before_estimated, expiry_announced_stage FROM batch"
            " WHERE id = ? AND closed_at IS NULL",
            (batch_id,),
        ).fetchone()
        if row is None:
            raise NotFoundError(f"unknown or closed batch {batch_id}",
                                translation_key="batch_not_open", batch_id=batch_id)
        previous = row["best_before"]
        answer = {"batch_id": batch_id, "previous_best_before": previous,
                  "best_before": best_before}
        if previous == best_before:
            if row["best_before_estimated"]:
                # Confirming the date shown: nothing else moves.
                conn.execute("UPDATE batch SET best_before_estimated = 0 WHERE id = ?",
                             (batch_id,))
            return answer
        stage = restated_stage(row["expiry_announced_stage"], best_before,
                               today=today, expiration_alert_days=expiration_alert_days)
        conn.execute(
            "UPDATE batch SET best_before = ?, best_before_estimated = 0,"
            " expiry_announced_stage = ? WHERE id = ?",
            (best_before, stage, batch_id),
        )
    _LOGGER.info("Batch %s best-before date changed from %s to %s",
                 batch_id, previous, best_before)
    return answer
