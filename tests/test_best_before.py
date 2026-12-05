"""Changing or clearing a batch's best-before date: the rule.

Every fixture holds two batches — the one being changed and a bystander — so
a query that forgets its WHERE clause touches the wrong batch and fails.
"""
from __future__ import annotations

from zoneinfo import ZoneInfo

import pytest

from custom_components.home_stock.best_before import (
    restated_stage,
    set_best_before,
    warranted_stage,
)
from custom_components.home_stock.domain.errors import NotFoundError

TODAY = "2026-08-20"
DAYS = 3


def _batch(db, batch_id):
    return db.read().execute(
        "SELECT best_before, expiry_announced_stage FROM batch WHERE id = ?",
        (batch_id,)).fetchone()


def _movements(db) -> int:
    return db.read().execute("SELECT COUNT(*) AS n FROM movement").fetchone()["n"]


@pytest.fixture
def two(manager, pasta):
    """The subject expires tomorrow; the bystander the day after."""
    subject = manager.add_stock(article_id=pasta["article_id"], quantity=500,
                                location_id=pasta["location_id"], best_before="2026-08-21")
    bystander = manager.add_stock(article_id=pasta["article_id"], quantity=500,
                                  location_id=pasta["location_id"], best_before="2026-08-22")
    return {"subject": subject, "bystander": bystander}


def _set(manager, batch_id, best_before):
    return set_best_before(manager.db, batch_id, best_before,
                           today=TODAY, expiration_alert_days=DAYS)


def _expiring(manager):
    return [entry["batch_id"] for entry in manager.summary(
        expiration_alert_days=DAYS, tz=ZoneInfo("UTC"), today=TODAY)["expiring"]]


def test_a_date_is_pushed_later_and_the_bystander_is_untouched(manager, two):
    answer = _set(manager, two["subject"], "2027-08-21")

    assert answer == {"batch_id": two["subject"], "previous_best_before": "2026-08-21",
                      "best_before": "2027-08-21"}
    assert _batch(manager.db, two["subject"])["best_before"] == "2027-08-21"
    assert _batch(manager.db, two["bystander"])["best_before"] == "2026-08-22"


def test_a_date_is_cleared(manager, two):
    answer = _set(manager, two["subject"], None)

    assert answer["best_before"] is None
    assert _batch(manager.db, two["subject"])["best_before"] is None


def test_nothing_is_journaled(manager, two):
    """A date is not a quantity: the append-only journal is left alone."""
    before = _movements(manager.db)
    _set(manager, two["subject"], "2027-08-21")
    _set(manager, two["subject"], None)
    assert _movements(manager.db) == before


def test_an_unknown_batch_is_refused(manager, two):
    with pytest.raises(NotFoundError) as caught:
        _set(manager, 4242, "2027-08-21")
    assert caught.value.translation_key == "batch_not_open"


def test_a_closed_batch_is_refused_and_keeps_its_date(manager, pasta, two):
    manager.consume_batch(two["subject"], quantity=500)

    with pytest.raises(NotFoundError) as caught:
        _set(manager, two["subject"], None)

    assert caught.value.translation_key == "batch_not_open"
    assert _batch(manager.db, two["subject"])["best_before"] == "2026-08-21"


def test_the_expiring_list_drops_a_batch_pushed_out_or_cleared(manager, two):
    assert _expiring(manager) == [two["subject"], two["bystander"]]

    _set(manager, two["subject"], "2027-08-21")
    _set(manager, two["bystander"], None)

    assert _expiring(manager) == []


def test_a_batch_pushed_later_is_announced_again_when_it_comes_close(manager, two):
    claimed = manager.claim_expiry_announcements(expiration_alert_days=DAYS, today=TODAY)
    assert [stage for stage, _ in claimed] == ["approaching"]

    _set(manager, two["subject"], "2026-12-01")

    assert _batch(manager.db, two["subject"])["expiry_announced_stage"] is None
    assert manager.claim_expiry_announcements(
        expiration_alert_days=DAYS, today=TODAY) == []
    again = manager.claim_expiry_announcements(
        expiration_alert_days=DAYS, today="2026-11-29")
    # The bystander, never moved, reaches `expired` by then: only the subject
    # is under test here.
    assert [(stage, b["best_before"]) for stage, batches in again for b in batches
            if b["batch_id"] == two["subject"]] == [("approaching", "2026-12-01")]


def test_a_cleared_batch_is_never_announced(manager, two):
    manager.claim_expiry_announcements(expiration_alert_days=DAYS, today=TODAY)
    _set(manager, two["subject"], None)

    assert _batch(manager.db, two["subject"])["expiry_announced_stage"] is None
    for today in (TODAY, "2027-01-01", "2030-01-01"):
        for _, batches in manager.claim_expiry_announcements(
                expiration_alert_days=DAYS, today=today):
            assert two["subject"] not in [b["batch_id"] for b in batches]


def test_a_correction_inside_the_window_is_not_announced_twice(manager, two):
    """The date moves within the same stage: what was announced still holds."""
    manager.claim_expiry_announcements(expiration_alert_days=DAYS, today=TODAY)
    _set(manager, two["subject"], "2026-08-23")

    assert _batch(manager.db, two["subject"])["expiry_announced_stage"] == "approaching"
    assert manager.claim_expiry_announcements(
        expiration_alert_days=DAYS, today=TODAY) == []


def test_the_same_date_writes_nothing(manager, two):
    manager.claim_expiry_announcements(expiration_alert_days=DAYS, today=TODAY)
    before = list(manager.db.read().iterdump())

    answer = _set(manager, two["subject"], "2026-08-21")

    assert answer["previous_best_before"] == answer["best_before"] == "2026-08-21"
    assert list(manager.db.read().iterdump()) == before


@pytest.mark.parametrize("best_before, expected", [
    (None, None),
    ("2026-08-24", None),          # past the window
    ("2026-08-23", "approaching"),  # the window's last day
    ("2026-08-20", "approaching"),  # today: still good
    ("2026-08-19", "expired"),
])
def test_the_warranted_stage(best_before, expected):
    assert warranted_stage(best_before, today=TODAY,
                           expiration_alert_days=DAYS) == expected


@pytest.mark.parametrize("announced, best_before, expected", [
    (None, "2026-08-19", None),               # never raised
    ("approaching", "2026-08-19", "approaching"),
    ("approaching", "2026-08-22", "approaching"),
    ("approaching", "2027-01-01", None),
    ("approaching", None, None),
    ("expired", "2026-08-18", "expired"),
    ("expired", "2026-08-22", "approaching"),  # lowered, not forgotten
    ("expired", "2027-01-01", None),
    ("expired", None, None),
])
def test_the_restated_stage_is_lowered_never_raised(announced, best_before, expected):
    assert restated_stage(announced, best_before, today=TODAY,
                          expiration_alert_days=DAYS) == expected


def _estimated(db, batch_id) -> int:
    return db.read().execute(
        "SELECT best_before_estimated FROM batch WHERE id = ?",
        (batch_id,)).fetchone()["best_before_estimated"]


def _estimated_batch(manager, pasta):
    return manager.add_stock(article_id=pasta["article_id"], quantity=500,
                             location_id=pasta["location_id"],
                             best_before="2026-12-10", best_before_estimated=True)


def test_a_batch_is_stored_with_its_estimated_flag(manager, pasta):
    estimated = _estimated_batch(manager, pasta)
    confirmed = manager.add_stock(article_id=pasta["article_id"], quantity=500,
                                  location_id=pasta["location_id"],
                                  best_before="2026-12-10")
    assert _estimated(manager.db, estimated) == 1
    assert _estimated(manager.db, confirmed) == 0


@pytest.mark.parametrize("new_date", ["2026-12-10", "2026-12-20", None])
def test_any_call_to_set_best_before_confirms_the_date(manager, pasta, new_date):
    batch = _estimated_batch(manager, pasta)
    bystander = _estimated_batch(manager, pasta)
    _set(manager, batch, new_date)
    assert _estimated(manager.db, batch) == 0
    assert _estimated(manager.db, bystander) == 1


def test_recent_shelf_lives_ignores_estimated_batches(manager, pasta):
    from custom_components.home_stock.storage import repositories as repo

    def enter(entered, best_before, estimated):
        manager.add_stock(
            article_id=pasta["article_id"], quantity=1,
            location_id=pasta["location_id"], occurred_at=entered,
            best_before=best_before, best_before_estimated=estimated)

    enter("2026-09-01T10:00:00+00:00", "2026-09-08", False)   # 7 days
    enter("2026-09-02T10:00:00+00:00", "2026-09-09", False)   # 7 days
    enter("2026-09-02T11:00:00+00:00", "2026-10-02", True)    # 30 days, a guess
    product_id = manager.db.read().execute(
        "SELECT product_id FROM article WHERE id = ?",
        (pasta["article_id"],)).fetchone()["product_id"]
    assert repo.recent_shelf_lives(manager.db.read(), product_id) == [7, 7]
