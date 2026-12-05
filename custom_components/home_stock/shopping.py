"""The shopping session: what is scanned in the aisle, and put away at home.

The session lives here, server-side, not in the phone. A screen that goes to
sleep, an app that is closed, a basement with no signal — none of them lose a
cart. The panel keeps only a replay queue of writes it could not send.
"""
from __future__ import annotations

import logging
import math
import sqlite3
import statistics
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from typing import Any

from .application import StockManager
from .storage import list_scans
from .storage import repositories as repo
from .storage.database import savepoint


_LOGGER = logging.getLogger(__name__)


class ShoppingError(Exception):
    """A shopping action that does not make sense in the current state."""


def _now() -> str:
    return datetime.now(UTC).replace(microsecond=0, tzinfo=None).isoformat()


def estimated_best_before(shelf_life_days: int | None, today: date) -> str | None:
    """The date a put-away guesses when nobody read the package: today plus
    the product's learned shelf life, or none when it has none. One rule for
    a finished trip (`finish_shopping`) and the Stock tab's put-away card
    (`store_line(estimate_best_before=True)`); the batch it dates is marked
    estimated, so it never feeds `_learn_shelf_life`."""
    if shelf_life_days is None:
        return None
    return (today + timedelta(days=int(shelf_life_days))).isoformat()


class ShoppingService:
    """Every write to a shopping session goes through here."""

    def __init__(self, manager: StockManager, *,
                 civil_today: Callable[[], date]) -> None:
        """`civil_today` gives the household's date (Home Assistant's time
        zone). Timestamps stay UTC; a price observation is dated by the day
        the person lived it, not the UTC day."""
        self.manager = manager
        self._civil_today = civil_today

    def civil_today(self) -> date:
        """The household's date, for anything dated by the day lived."""
        return self._civil_today()

    # --- session ------------------------------------------------------------

    def start(self, *, store: str | None = None,
              store_id: int | None = None) -> dict[str, Any]:
        """Open a trip. Refuses only while another one is still open.

        Lines a previous trip left unstored do NOT block a new one: they
        live outside any session (`repo.unstored_lines`, the put-away
        card) and `store_line` takes them whatever their trip's state.
        Refusing here would only move the block from « Terminer » to
        « Commencer ». The partial unique index on `state = 'shopping'`
        backs this refusal; the check here is what gives it a sentence.
        """
        with self.manager.db.write() as conn:
            if repo.current_session(conn) is not None:
                raise ShoppingError("Une session de courses est déjà ouverte.")
            # Le magasin est une LIGNE depuis le lot 4 (amendement A4).
            # `store_id` prime : le panneau envoie une pastille, pas une
            # chaîne. Un nom sans identifiant crée le magasin s'il n'existe
            # pas, par égalité EXACTE — deux orthographes restent deux
            # magasins tant que le propriétaire ne les a pas fusionnés.
            name = store.strip() if isinstance(store, str) else store
            if store_id is not None:
                row = repo.get_store(conn, store_id)
                if row is None:
                    raise ShoppingError("Ce magasin n'existe pas.")
                name = row["name"]
            elif name:
                store_id = repo.upsert_store(conn, name=name)
            else:
                name = None
            session_id = repo.open_session(conn, started_at=_now(), store=name,
                                           store_id=store_id)
            return repo.get_session(conn, session_id)

    def merge_stores(self, *, keep_id: int, merge_id: int) -> dict[str, Any]:
        """Réunir deux orthographes du même magasin.

        Refusé tant qu'une session est en cours dans l'un des deux : on ne
        déplace pas le sol sous une session de courses.
        """
        if keep_id == merge_id:
            raise ShoppingError("Ces deux magasins sont le même.")
        with self.manager.db.write() as conn:
            # A checked-out trip still closes later and learns its store's
            # route then: it counts as in progress here.
            current = repo.unclosed_session(conn)
            if current is not None and current["store_id"] in (keep_id, merge_id):
                raise ShoppingError(
                    "Une session de courses est en cours dans ce magasin : "
                    "clôturez-la avant de fusionner.")
            for store_id in (keep_id, merge_id):
                if repo.get_store(conn, store_id) is None:
                    raise ShoppingError("Ce magasin n'existe pas.")
            return repo.merge_stores(conn, keep_id=keep_id, merge_id=merge_id)

    def list_stores(self, *, active_only: bool = True) -> list[dict[str, Any]]:
        return repo.list_stores(self.manager.db.read(), active_only=active_only)

    def upsert_store(self, *, name: str, store_id: int | None = None,
                     position: int | None = None,
                     active: int | None = None) -> dict[str, Any]:
        with self.manager.db.write() as conn:
            written = repo.upsert_store(conn, name=name, store_id=store_id,
                                        position=position, active=active)
            return repo.get_store(conn, written)

    def current(self) -> dict[str, Any] | None:
        conn = self.manager.db.read()
        session = repo.current_session(conn)
        if session is None:
            return None
        return {
            "session": session,
            "lines": repo.list_lines(conn, session["id"]),
            "totals": repo.session_totals(conn, session["id"]),
            "stores": repo.list_stores(conn),
        }

    def checkout(self) -> dict[str, Any]:
        with self.manager.db.write() as conn:
            session = self._open_session(conn)
            repo.set_session_state(conn, session["id"], "to_store")
            return repo.get_session(conn, session["id"])

    def close(self, session_id: int) -> dict[str, Any]:
        """Close (abandon) trip `session_id`. Named, never guessed, like a
        finish: a replay after it closed answers for it, unchanged, and
        never closes the trip opened since."""
        with self.manager.db.write() as conn:
            session = repo.get_session(conn, session_id)
            if session is None:
                raise ShoppingError("Cette session de courses n'existe pas.")
            if session["state"] == "done":
                return session
            return self.close_within(conn, session)

    def close_within(self, conn, session: dict[str, Any]) -> dict[str, Any]:
        """The one way a trip becomes `done`, on a transaction the caller holds.

        A trip that has not left the shop yet (`closed_at` unset) leaves it
        here, and its store's route is learned. One that already left it —
        a finish that kept leftovers to put away — keeps its `closed_at` and
        is not learned from again: the route was learned at the finish.
        """
        if session["closed_at"] is None:
            self.leave_shop_within(conn, session, state="done")
        else:
            repo.set_session_state(conn, session["id"], "done")
        return repo.get_session(conn, session["id"])

    def leave_shop_within(self, conn, session: dict[str, Any], *,
                          state: str) -> None:
        """Stamp the moment the trip left the shop, and learn its route.

        `closed_at` says the trip left the shop; `recent_session_aisle_sequences`
        learns from every trip that has one, `to_store` included.
        """
        moment = _now()
        repo.set_session_state(conn, session["id"], state, closed_at=moment)
        # Learning happens HERE, when the trip leaves the shop, and not on
        # every scan: a route still being walked teaches nothing.
        # `_learn_store_route_within` rather than the public method —
        # `Database._lock` is not reentrant, and a second `db.write()`
        # would freeze the closing of a session in the middle of the shop.
        if session["store_id"] is not None:
            # Learning is secondary; closing is not. Under a savepoint, a
            # database refusal half-way through the aisle-by-aisle write
            # is rolled back whole and the close goes on. Anything else is
            # a bug and fails the close.
            try:
                with savepoint(conn, "learn_route"):
                    self.manager._learn_store_route_within(
                        conn, int(session["store_id"]), moment=moment)
            except sqlite3.Error:
                _LOGGER.warning(
                    "Store route not learned for store %s; the session is "
                    "closed and the previous route is kept",
                    session["store_id"], exc_info=True)

    def clear_ticked_within(self, conn, session_id: int, *,
                            hand_ticked: bool) -> None:
        """Ticked items leave the list at the end of a trip: those this trip
        scanned and, when `hand_ticked`, those ticked by hand."""
        repo.remove_checked_items(conn, session_id, at=_now(),
                                  hand_ticked=hand_ticked)

    # --- lines --------------------------------------------------------------

    def add_line(self, *, article_id: int, quantity: float, unit_price: float | None,
                 idempotency_key: str | None,
                 price_source: str | None = None) -> dict[str, Any]:
        with self.manager.db.write() as conn:
            if idempotency_key:
                # The panel's offline queue replays in order; a replayed scan
                # must return the line it already created, not a second packet.
                existing = repo.line_by_key(conn, idempotency_key)
                if existing is not None:
                    return existing

            session = self._open_session(conn)
            # Amendement A3 : d'où vient ce prix. Un appelant qui ne dit rien
            # décrit un prix tapé — c'est ce que faisait le lot 1, et c'est
            # le choix qui ne perd rien. Une ligne sans prix n'a pas de
            # source : il n'y a pas de valeur dont on puisse dire l'origine.
            source = (price_source or "manual") if unit_price is not None else None
            line_id = repo.add_line(
                conn, session_id=session["id"], article_id=article_id,
                quantity=quantity, unit_price=unit_price, scanned_at=_now(),
                idempotency_key=idempotency_key, price_source=source,
            )
            if unit_price is not None:
                # The observation happens in the aisle, so it is recorded in the
                # aisle — not later, when the pack is put away somewhere else.
                repo.insert_price(
                    conn, article_id=article_id,
                    observed_on=self._civil_today().isoformat(),
                    price_per_base_unit=unit_price, store=session["store"],
                    source=source,
                )
            line = self._line(conn, line_id)
            self._sync_list_tick(conn, product_id=line["product_id"],
                                 session_id=session["id"])
            # Always hand back the row as the database holds it, whether or
            # not a key was supplied: a caller must not have to guess the
            # shape of the answer from what it sent.
            return repo.get_line(conn, line_id)

    @staticmethod
    def _sync_list_tick(conn, *, product_id: int, session_id: int,
                        removing_line_id: int | None = None) -> None:
        """Keep the scan's tick true to the cart (§ 8), in the SAME transaction.

        On the PRODUCT, never the article: the list says "milk", the shelf
        offers a carton of some brand. The trip ticks an item once its lines
        of that product reach the item's quantity (both in the product's base
        unit, see `list_scans`); an item with no quantity, at the first line.
        Run on every change to the cart — scan, quantity corrected, line
        removed — so putting a pack back on the shelf unticks the item as
        soon as the cart falls short, whichever line it was. A hand tick
        (no `line_id`) is never touched.

        `removing_line_id` is the line about to be deleted: it no longer
        counts, and an item still held is re-pointed to a line that stays.

        Ticking is NEVER a condition of the cart: an empty list, a product
        not listed, a locked table — the cart line is written anyway.
        """
        try:
            with savepoint(conn, "sync_list_tick"):
                scanned, latest = list_scans.scanned_in_session(
                    conn, session_id=session_id, product_id=product_id,
                    excluding_line_id=removing_line_id)
                ticked = list_scans.scan_ticked_item(
                    conn, session_id=session_id, product_id=product_id)
                item = ticked or repo.open_item_for_product(conn, product_id)
                if item is None:
                    return
                needed = item["quantity"]
                held = latest is not None and (
                    needed is None or scanned >= needed
                    or math.isclose(scanned, needed))
                if ticked is None:
                    if held:
                        repo.check_list_item(conn, int(item["id"]), at=_now(),
                                             session_id=session_id, line_id=latest)
                elif not held:
                    repo.uncheck_list_item(conn, int(item["id"]))
                elif ticked["line_id"] == removing_line_id:
                    repo.check_list_item(conn, int(item["id"]),
                                         at=ticked["checked_at"],
                                         session_id=session_id, line_id=latest)
        except sqlite3.Error:
            _LOGGER.warning("Shopping list tick not updated for product %s; "
                            "the cart change is kept", product_id, exc_info=True)

    def update_line(self, line_id: int, *, quantity: float | None = None,
                    unit_price: float | None = None,
                    price_source: str | None = None) -> dict[str, Any]:
        with self.manager.db.write() as conn:
            line = self._line(conn, line_id)
            if line["stored_at"]:
                raise ShoppingError("Cette ligne est déjà rangée.")
            changed = unit_price is not None and unit_price != line["unit_price"]
            # Une valeur qui change ici est une saisie HUMAINE, quelle que
            # soit la source annoncée : on vient de la corriger devant
            # l'étiquette. Une valeur inchangée conserve la source déclarée.
            repo.update_line(conn, line_id, quantity=quantity, unit_price=unit_price,
                             price_source="manual" if changed else price_source)
            if quantity is not None:
                # A corrected quantity is a different cart: the tick follows.
                self._sync_list_tick(conn, product_id=line["product_id"],
                                     session_id=line["session_id"])
            if changed:
                # A price corrected at the till has to correct the observation
                # the scan seeded, and a price typed here for the first time
                # has to record one. Without this, a suggestion accepted at
                # 0,004 €/g in the aisle and corrected to 0,006 €/g at the
                # checkout left 0,004 recorded against that shop — at rank 1
                # of the suggestion cascade (spec 11), reseeding the wrong
                # figure on every later trip.
                #
                # A new observation rather than an UPDATE of the earlier row:
                # `price` is a log of what was seen, nothing links a row to
                # the line that wrote it, and both readings really were made.
                # latest_price_in_store orders by observed_on then id, so the
                # correction is what the cascade answers from now on.
                #
                # Guarded on an actual change of value: a replayed queue (the
                # panel stamps every action with a key and replays in order)
                # must not pile up identical rows.
                session = repo.get_session(conn, line["session_id"])
                repo.insert_price(
                    conn, article_id=line["article_id"],
                    observed_on=self._civil_today().isoformat(),
                    price_per_base_unit=unit_price,
                    store=session["store"] if session else None,
                    source="manual",
                )
            return self._line(conn, line_id)

    def remove_line(self, line_id: int) -> None:
        with self.manager.db.write() as conn:
            line = self._line(conn, line_id)
            if line["stored_at"]:
                # The batch exists and the journal has recorded the purchase.
                # Undoing that is an inventory correction, not a deletion.
                raise ShoppingError(
                    "Cette ligne est déjà rangée : corrigez le lot, pas la liste."
                )
            session = repo.get_session(conn, line["session_id"])
            ids = {"product_id": line["product_id"], "session_id": line["session_id"]}
            if session["state"] == "shopping":
                self._sync_list_tick(conn, **ids, removing_line_id=line_id)
            else:
                # Dismissed from the put-away card: bought, never stock (no
                # movement); the list keeps it bought (`detach_line`).
                list_scans.detach_line(conn, line_id=line_id, **ids)
            repo.remove_line(conn, line_id)
            if (session["state"] == "to_store"
                    and repo.session_totals(conn, session["id"])["pending"] == 0):
                self.close_within(conn, session)

    def store_line(self, line_id: int, *, location_id: int,
                   best_before: str | None,
                   best_before_estimated: bool = False,
                   estimate_best_before: bool = False,
                   remember_location: bool = False) -> dict[str, Any]:
        """Turn a bought line into a real batch. This is where stock is created.

        Any line not yet stored, whatever its trip's state: a finish leaves
        the lines it could not place in the put-away card, and they are
        put away from there. `remember_location` makes `location_id` the
        product's default location, in the same transaction: the next trip
        stocks it there on its own.

        `estimate_best_before` dates the batch by `estimated_best_before`
        (today plus the product's shelf life, marked estimated; no shelf
        life, no date). It excludes an explicit `best_before`.

        One transaction: the line is read, stocked and marked under the
        write lock, so two concurrent calls cannot both stock it. The
        batch is keyed `shopping_line:{line_id}`, the key the offline
        queue's replays and `finish_shopping` rely on.
        """
        if estimate_best_before and best_before is not None:
            raise ValueError("a best-before date and an estimate are exclusive")
        with self.manager.db.write() as conn:
            line = self._line(conn, line_id)
            if estimate_best_before:
                shelf_life = repo.get_product(conn, line["product_id"])["default_shelf_life_days"]
                best_before = estimated_best_before(shelf_life, self._civil_today())
                best_before_estimated = best_before is not None
            result = self.store_line_within(
                conn, line, location_id=location_id, best_before=best_before,
                best_before_estimated=best_before_estimated)
            if result["already_stored"]:
                # A late replay must not overwrite a default location the
                # person changed in between: only a real put-away teaches.
                return result
            if remember_location:
                repo.update_product_fields(
                    conn, line["product_id"], {"default_location_id": location_id})
            # A trip that left the shop with lines still to put away becomes
            # `done` when the last one is stored — through close_within, which
            # learns the route only if the trip has not already done so.
            session = repo.get_session(conn, line["session_id"])
            if (session["state"] == "to_store"
                    and repo.session_totals(conn, session["id"])["pending"] == 0):
                self.close_within(conn, session)
        return result

    def store_line_within(self, conn, line: dict[str, Any], *, location_id: int,
                          best_before: str | None,
                          best_before_estimated: bool = False) -> dict[str, Any]:
        """`store_line`'s body, on a transaction the caller holds.

        `line` is a row from `_line` (it carries `product_id`). Nothing here
        may open its own `db.write()`: `Database._lock` is not reentrant.
        """
        if best_before is None and best_before_estimated:
            raise ValueError("an estimated best-before date needs a date")
        line_id = int(line["id"])
        # A replay of a line already stored answers what was done, even if
        # its location has been deleted since: checked before the location.
        if line["stored_at"]:
            return {"line_id": line_id, "batch_id": line["batch_id"],
                    "already_stored": True}
        if conn.execute("SELECT 1 FROM location WHERE id = ?",
                        (location_id,)).fetchone() is None:
            raise ShoppingError("Cet emplacement n'existe pas.")
        # record_price_observation=False: the price was already recorded,
        # with its shop, at scan time in add_line() — put-away is not a
        # second observation.
        batch_id = self.manager.add_stock_within(
            conn, article_id=line["article_id"], quantity=line["quantity"],
            location_id=location_id, best_before=best_before,
            price_per_base_unit=line["unit_price"],
            idempotency_key=f"shopping_line:{line_id}",
            record_price_observation=False,
            best_before_estimated=best_before_estimated)
        repo.mark_line_stored(conn, line_id, batch_id=batch_id, stored_at=_now())
        self._learn_shelf_life(conn, line["product_id"])
        return {"line_id": line_id, "batch_id": batch_id, "already_stored": False}

    # --- helpers ------------------------------------------------------------

    def _open_session(self, conn) -> dict[str, Any]:
        session = repo.current_session(conn)
        if session is None or session["state"] != "shopping":
            raise ShoppingError("aucune session de courses ouverte : ouvrez-en une pour scanner.")
        return session

    def _line(self, conn, line_id: int) -> dict[str, Any]:
        row = conn.execute(
            """
            SELECT l.*, a.product_id FROM shopping_line l
            JOIN article a ON a.id = l.article_id WHERE l.id = ?
            """,
            (line_id,),
        ).fetchone()
        if row is None:
            raise ShoppingError(f"Ligne inconnue : {line_id}")
        return dict(row)

    def _learn_shelf_life(self, conn, product_id: int) -> None:
        """Update the one-tap default from what was actually posed.

        The median of the last three, not the last one: a date typed wrong
        should not drag the default with it.
        """
        observed = repo.recent_shelf_lives(conn, product_id, limit=3)
        if not observed:
            return
        repo.update_product_fields(
            conn, product_id, {"default_shelf_life_days": round(statistics.median(observed))}
        )
