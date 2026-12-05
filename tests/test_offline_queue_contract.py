"""Contract test: every command the panel's offline queue can hold must
accept an `idempotency_key`.

`FileAttente.add` (frontend/src/file-attente.ts) stamps this key onto
EVERY action pushed through it, with no notion of "this command doesn't take
one" — see fix round 1's incident: three commands had strict schemas with no
such key, so the very first offline retry of one of them was refused,
dropped, and (before round 1) silently blocked everything queued behind it.
Two more (checkout, article/update) turned out to have the same gap in round
2. A hand-written list of "commands to check" is exactly what let two slip
through last time; this scans the actual TypeScript call sites instead, so a
new queued command with a strict schema fails THIS test the day it's added,
not a shopper mid-trip.
"""
from __future__ import annotations

import re
from pathlib import Path

from homeassistant.core import HomeAssistant

FRONTEND_SRC = Path(__file__).resolve().parent.parent / "frontend" / "src"

# Matches the literal `home_stock/...` type string passed to `.add(...)`
# (FileAttente's own method) or to a screen's wrapper around it: `ecrire(...)`
# in the older screens (ticket.ts, liste.ts…), `write(...)` in the newer ones
# (courses.ts, courses-panier.ts) and `send(...)` in the batch sheet
# (feuille-lot.ts) — the places a queued write's command type is ever spelled
# out. `type` used as a forwarded variable (the wrapper itself) has no string
# literal to match here, which is exactly why it's invisible to this scan and
# doesn't need to be: it carries whatever literal a CALL SITE of the wrapper
# passed, and every such call site is a real match. A new wrapper name must be
# added here; the pinned set below fails until it is.
#
# The opening quote is `['"`` ]` — single, double, or backtick — on purpose:
# nothing in the TypeScript config or lint rules pins one quote style, and a
# scanner that only understands single quotes is a guard that depends on a
# coding habit, not a guard. It doesn't bother matching the CLOSING quote:
# `home_stock/[a-z_/]+` already stops at the first character that isn't part
# of a command name, so there is nothing a closing-quote check would add.
_QUEUED_COMMAND_RE = re.compile(r"""\.(?:add|ecrire|write|send)\(\s*['"`](home_stock/[a-z_/]+)""")


def discover_queued_command_types(root: Path = FRONTEND_SRC) -> set[str]:
    types: set[str] = set()
    for path in root.rglob("*.ts"):
        types.update(_QUEUED_COMMAND_RE.findall(path.read_text(encoding="utf-8")))
    return types


# What the scan above is expected to find, today. Kept only as a sanity check
# on the scanner itself (test below) — the scan result, not this constant, is
# what drives which commands get exercised against the real schemas.
EXPECTED_QUEUED_COMMAND_TYPES = {
    "home_stock/session/add_line",
    "home_stock/session/update_line",
    "home_stock/session/remove_line",
    # Task 10: « Terminer les courses » finishes the trip it names, queued
    # like every other write (the till is no better covered than the aisle).
    # `session/checkout` left with the put-away screen: nothing queues it.
    "home_stock/session/finish",
    "home_stock/session/store_line",
    "home_stock/stock/add",
    "home_stock/article/update",
    # Task 17: the catalogue and settings screens write through the same
    # offline queue as every other screen (spec §14) — a product edit and an
    # aisle reorder are writes like any other, even though their usual
    # context (a desk, not a shop aisle) makes the queue's offline tolerance
    # rarely exercised in practice.
    "home_stock/product/update",
    "home_stock/aisles/reorder",
    # Final fix wave: the « Courses » screen is what opens and closes a
    # shopping session. Both writes go through the same offline queue as
    # every other — the car park of a shop has no more signal than its
    # aisles — so both schemas have to accept the key the queue stamps.
    "home_stock/session/start",
    "home_stock/session/close",
    # Lot 2, task 14: the "manger" screen declares what was eaten, thrown
    # away, or found expired. It's stood in the kitchen, not a shop aisle,
    # but the network there is no more reliable — this is the first command
    # this screen queues, and the exact gap that stalled a whole cart behind
    # one refused button in lot 1's round 1 (see this file's module
    # docstring) if its schema didn't accept the queue's idempotency key.
    "home_stock/stock/consume",
    # Lot 3, task 18: the recipe list marks an imported recipe as reviewed.
    # It is a write like any other and goes through the same queue — the
    # kitchen's network is no better than a shop aisle's.
    "home_stock/recipe/update",
    # Lot 3, task 20: the validation screen. Cooking then eating is the
    # heaviest write the panel makes, and it is made standing in a kitchen —
    # the queue must be able to hold it and replay it exactly once.
    "home_stock/meal/validate",
    # Lot 3, task 21: the planning posts, moves and cancels meals, and the
    # recipe screen settles an ingredient onto a product. Four more writes
    # made from a tablet on the kitchen wall.
    "home_stock/meal/plan",
    "home_stock/meal/move",
    "home_stock/meal/cancel",
    "home_stock/recipe/ingredient/match",
    # Lot 5, tâches 16 et 17 : l'écran « Piles » déclare une pile, l'écarte
    # avec son motif, et enregistre un remplacement ; l'écran « Équipements »
    # délie un consommable. Ces écritures se font une pile à la main dans un
    # couloir ou devant un placard — le Wi-Fi n'y est pas meilleur qu'en
    # rayon, et une écriture perdue là est une pile qu'on croit changée.
    #
    # Ajoutés ICI, avec les écrans qui les appellent, et pas à la tâche 12 qui
    # écrivait les commandes serveur : le test ci-dessous compare cet ensemble
    # à ce que le scanner TROUVE dans les sources TypeScript, donc l'inscrire
    # avant que le TypeScript n'existe rendait toute la suite rouge.
    "home_stock/battery/declare",
    "home_stock/battery/event",
    "home_stock/equipment/consumable/unlink",
    # Lot 4 : l'écran « Liste » se lit debout dans un rayon, l'écran
    # « Ticket » sur un parking, et le journal se corrige depuis la cuisine.
    # Aucun des trois n'a plus de réseau que les autres.
    #
    # Ajoutés ICI, avec les écrans qui les appellent, et pas à la tâche qui
    # écrivait les commandes serveur : le test ci-dessous compare cet
    # ensemble à ce que le scanner TROUVE dans les sources TypeScript, donc
    # l'inscrire avant que le TypeScript n'existe rendait toute la suite
    # rouge. Même précédent qu'au lot 5.
    "home_stock/list/add",
    "home_stock/list/check",
    "home_stock/list/uncheck",
    "home_stock/list/remove",
    "home_stock/receipt/submit",
    "home_stock/receipt/retry",
    "home_stock/receipt/line/match",
    "home_stock/receipt/apply",
    "home_stock/movement/correct",
    "home_stock/meal/correct",
    # Stock tab, batch sheet: fixing a date and moving a jar are made from
    # the kitchen tablet, through the sheet's own `send(...)` wrapper around
    # the queue. A strict schema here would stall the queue like any other.
    "home_stock/batch/set_best_before",
    "home_stock/batch/transfer",
}


def test_the_scanner_finds_exactly_the_commands_the_front_end_can_queue():
    """A refactor of how `add`/`ecrire`/`write`/`send` are called (a helper renamed, a
    call site restructured) could make the regex above silently match
    nothing, and the contract test below would then vacuously pass — zero
    commands checked, zero failures. This pins today's known-correct result
    so that kind of drift fails loudly instead of just checking less.
    """
    assert discover_queued_command_types() == EXPECTED_QUEUED_COMMAND_TYPES


def test_the_scanner_catches_a_queued_command_regardless_of_quote_style(tmp_path):
    """The blind spot that defeated this test once already: the regex used
    to require a single quote, so a queued command written with double
    quotes (or a template literal) was invisible to it — a strict-schema
    command shipped that way would pass both tests here while still being
    able to silence a whole trip in production. Proven against a scratch
    directory, not the real frontend source: changing `frontend/src/*.ts` to
    a different quote style just to exercise this would be editing
    production code to flatter a test.
    """
    (tmp_path / "exemple.ts").write_text(
        'this.file.add("home_stock/session/scratch_double", {});\n'
        "this.ecrire(`home_stock/session/scratch_backtick`, {});\n"
        "this.ecrire('home_stock/session/scratch_single', {});\n",
        encoding="utf-8",
    )

    assert discover_queued_command_types(tmp_path) == {
        "home_stock/session/scratch_double",
        "home_stock/session/scratch_backtick",
        "home_stock/session/scratch_single",
    }


async def _send(client, id_, type_, **payload):
    await client.send_json({"id": id_, "type": type_, **payload})
    return await client.receive_json()


async def test_every_queued_command_accepts_the_offline_queue_s_idempotency_key(
    hass: HomeAssistant, setup_entry, hass_ws_client
):
    discovered = discover_queued_command_types()
    tested: set[str] = set()
    ids = iter(range(1, 100))

    def _id() -> int:
        return next(ids)

    await setup_entry(with_article=True)
    client = await hass_ws_client(hass)

    # --- independent of any session -----------------------------------
    updated_article = await _send(
        client, _id(), "home_stock/article/update", article_id=1,
        fields={"net_quantity": 500}, idempotency_key="contract-article-update",
    )
    assert updated_article["success"] is True, updated_article.get("error")
    tested.add("home_stock/article/update")

    added_stock = await _send(
        client, _id(), "home_stock/stock/add", article_id=1, quantity=200,
        location_id=1, idempotency_key="contract-stock-add",
    )
    assert added_stock["success"] is True, added_stock.get("error")
    tested.add("home_stock/stock/add")
    batch_id = added_stock["result"]["batch_id"]

    # The batch sheet: fix a date, then move the batch (to the same place:
    # the point is the schema's acceptance of the key, not the move).
    dated = await _send(
        client, _id(), "home_stock/batch/set_best_before", batch_id=batch_id,
        best_before="2027-02-01", idempotency_key="contract-set-best-before",
    )
    assert dated["success"] is True, dated.get("error")
    tested.add("home_stock/batch/set_best_before")

    moved = await _send(
        client, _id(), "home_stock/batch/transfer", batch_id=batch_id,
        location_id=1, idempotency_key="contract-batch-transfer",
    )
    assert moved["success"] is True, moved.get("error")
    tested.add("home_stock/batch/transfer")

    # No batch_id: the "manger" screen always targets one, but the schema
    # doesn't require it (a caller can let FIFO pick) — the 200 g just
    # added above is what gets walked.
    consumed = await _send(
        client, _id(), "home_stock/stock/consume", product_id=1, quantity=50,
        reason="consumption", idempotency_key="contract-stock-consume",
    )
    assert consumed["success"] is True, consumed.get("error")
    tested.add("home_stock/stock/consume")

    updated_product = await _send(
        client, _id(), "home_stock/product/update", product_id=1,
        fields={"name": "Article prêt à ranger (modifié)"}, idempotency_key="contract-product-update",
    )
    assert updated_product["success"] is True, updated_product.get("error")
    tested.add("home_stock/product/update")

    # No aisle needs to exist for this contract: an empty list is a valid
    # (no-op) reorder, and the point here is only the schema's acceptance of
    # idempotency_key, already exercised against real reordering in
    # test_websocket_write.py::test_reordering_aisles_accepts_the_offline_
    # queues_idempotency_key.
    reordered_aisles = await _send(
        client, _id(), "home_stock/aisles/reorder", aisle_ids=[], idempotency_key="contract-aisles-reorder",
    )
    assert reordered_aisles["success"] is True, reordered_aisles.get("error")
    tested.add("home_stock/aisles/reorder")

    # --- lot 3: recipes ------------------------------------------------
    created_recipe = await _send(
        client, _id(), "home_stock/recipe/create", name="Recette du contrat",
        ingredients=[{"raw_text": "une gousse d'ail"}],
        idempotency_key="contract-recipe-create",
    )
    assert created_recipe["success"] is True, created_recipe.get("error")

    updated_recipe = await _send(
        client, _id(), "home_stock/recipe/update",
        recipe_id=created_recipe["result"]["recipe_id"],
        fields={"needs_review": 0}, idempotency_key="contract-recipe-update",
    )
    assert updated_recipe["success"] is True, updated_recipe.get("error")
    tested.add("home_stock/recipe/update")

    planned_meal = await _send(
        client, _id(), "home_stock/meal/plan", day="2026-08-21",
        slot_key="dinner", note="Repas du contrat",
        idempotency_key="contract-meal-plan",
    )
    assert planned_meal["success"] is True, planned_meal.get("error")
    tested.add("home_stock/meal/plan")

    moved_meal = await _send(
        client, _id(), "home_stock/meal/move",
        meal_id=planned_meal["result"]["meal_id"], day="2026-08-22",
        slot_key="lunch", idempotency_key="contract-meal-move",
    )
    assert moved_meal["success"] is True, moved_meal.get("error")
    tested.add("home_stock/meal/move")

    # The recipe created above carries one ingredient line; read its id back
    # rather than assuming it, so this contract does not depend on how many
    # rows earlier tests happened to insert.
    recipe_view = await _send(
        client, _id(), "home_stock/recipe/get",
        recipe_id=created_recipe["result"]["recipe_id"],
    )
    assert recipe_view["success"] is True, recipe_view.get("error")
    matched_ingredient = await _send(
        client, _id(), "home_stock/recipe/ingredient/match",
        ingredient_id=recipe_view["result"]["ingredients"][0]["id"],
        state="ignored", idempotency_key="contract-ingredient-match",
    )
    assert matched_ingredient["success"] is True, matched_ingredient.get("error")
    tested.add("home_stock/recipe/ingredient/match")

    # A note meal decrements nothing, which is exactly what this contract
    # needs: the point is the SCHEMA's acceptance of the queue's key, not the
    # arithmetic — that is proven in test_websocket_meals.py.
    validated_meal = await _send(
        client, _id(), "home_stock/meal/validate",
        meal_id=planned_meal["result"]["meal_id"], portions_eaten=0,
        idempotency_key="contract-meal-validate",
    )
    assert validated_meal["success"] is True, validated_meal.get("error")
    tested.add("home_stock/meal/validate")

    cancelled_meal = await _send(
        client, _id(), "home_stock/meal/cancel",
        meal_id=planned_meal["result"]["meal_id"],
        idempotency_key="contract-meal-cancel",
    )
    assert cancelled_meal["success"] is True, cancelled_meal.get("error")
    tested.add("home_stock/meal/cancel")

    # --- the shopping-session lifecycle, exactly as the panel drives it -
    started = await _send(client, _id(), "home_stock/session/start", store="Leclerc",
                          idempotency_key="contract-session-start")
    assert started["success"] is True, started.get("error")
    tested.add("home_stock/session/start")

    line_a = await _send(
        client, _id(), "home_stock/session/add_line", article_id=1, quantity=500,
        unit_price=0.002, idempotency_key="contract-add-line-a",
    )
    assert line_a["success"] is True, line_a.get("error")
    tested.add("home_stock/session/add_line")

    line_b = await _send(
        client, _id(), "home_stock/session/add_line", article_id=1, quantity=100,
        unit_price=None, idempotency_key="contract-add-line-b",
    )
    assert line_b["success"] is True, line_b.get("error")

    updated_line = await _send(
        client, _id(), "home_stock/session/update_line", line_id=line_a["result"]["id"],
        quantity=750, idempotency_key="contract-update-line",
    )
    assert updated_line["success"] is True, updated_line.get("error")
    tested.add("home_stock/session/update_line")

    # The cart's « Retirer », while still in the shop.
    removed_line = await _send(
        client, _id(), "home_stock/session/remove_line", line_id=line_b["result"]["id"],
        idempotency_key="contract-remove-line",
    )
    assert removed_line["success"] is True, removed_line.get("error")
    tested.add("home_stock/session/remove_line")

    # « Terminer les courses »: the trip is named, so a late replay answers
    # for it and never lands on a trip opened since.
    finished = await _send(
        client, _id(), "home_stock/session/finish", session_id=started["result"]["id"],
        idempotency_key="contract-session-finish",
    )
    assert finished["success"] is True, finished.get("error")
    tested.add("home_stock/session/finish")

    # A line the finish could not put away (or one already stored: the
    # command answers `already_stored`), from Stock's « À ranger » card.
    stored_line = await _send(
        client, _id(), "home_stock/session/store_line", line_id=line_a["result"]["id"],
        location_id=1, best_before="2027-01-01", idempotency_key="contract-store-line",
    )
    assert stored_line["success"] is True, stored_line.get("error")
    tested.add("home_stock/session/store_line")

    # `close` needs a session to close, and the one above is finished. So
    # the next trip is opened and then abandoned — which is precisely what
    # `close` is for, and the only way to reopen one afterwards.
    reopened = await _send(client, _id(), "home_stock/session/start", store="Lidl",
                           idempotency_key="contract-session-start-2")
    assert reopened["success"] is True, reopened.get("error")

    closed = await _send(client, _id(), "home_stock/session/close",
                         session_id=reopened["result"]["id"],
                         idempotency_key="contract-session-close")
    assert closed["success"] is True, closed.get("error")
    tested.add("home_stock/session/close")

    # --- lot 5 : les trois écritures des écrans Piles et Équipements -------
    declared = await _send(
        client, _id(), "home_stock/battery/declare", label="Pile de contrat",
        kind="rechargeable_cell", idempotency_key="contract-battery-declare",
    )
    assert declared["success"] is True, declared.get("error")
    tested.add("home_stock/battery/declare")

    recorded = await _send(
        client, _id(), "home_stock/battery/event",
        battery_id=declared["result"]["battery_id"], kind="charge",
        idempotency_key="contract-battery-event",
    )
    assert recorded["success"] is True, recorded.get("error")
    tested.add("home_stock/battery/event")

    # Un consommable à délier : il faut d'abord un équipement et un produit.
    equipment = await _send(client, _id(), "home_stock/equipment/create",
                            name="Équipement de contrat",
                            idempotency_key="contract-equipment-create")
    assert equipment["success"] is True, equipment.get("error")
    linked = await _send(
        client, _id(), "home_stock/equipment/consumable/link",
        equipment_id=equipment["result"]["equipment_id"], product_id=1, role="filter",
        idempotency_key="contract-consumable-link",
    )
    assert linked["success"] is True, linked.get("error")
    unlinked = await _send(
        client, _id(), "home_stock/equipment/consumable/unlink",
        consumable_id=linked["result"]["consumable_id"],
        idempotency_key="contract-consumable-unlink",
    )
    assert unlinked["success"] is True, unlinked.get("error")
    tested.add("home_stock/equipment/consumable/unlink")

    # --- lot 4 : la liste, le ticket et la correction ---------------------
    # Trois écrans, trois endroits sans réseau : un rayon de magasin, un
    # parking, une cuisine. Chacune de leurs écritures doit accepter la clé
    # que la file appose, sinon un refus de schéma bloque toute la file
    # derrière lui — le défaut qui a immobilisé un panier entier au lot 1.

    added_line = await _send(client, _id(), "home_stock/list/add",
                             free_text="Contrat", idempotency_key="contract-list-add")
    assert added_line["success"] is True, added_line.get("error")
    tested.add("home_stock/list/add")
    item_id = added_line["result"]["items"][0]["id"]

    for command, key in (("home_stock/list/check", "contract-list-check"),
                         ("home_stock/list/uncheck", "contract-list-uncheck"),
                         ("home_stock/list/remove", "contract-list-remove")):
        answer = await _send(client, _id(), command, item_id=item_id,
                             idempotency_key=key)
        assert answer["success"] is True, answer.get("error")
        tested.add(command)

    submitted = await _send(
        client, _id(), "home_stock/receipt/submit",
        media_content_id="media-source://media_source/local/home_stock/receipts/c.jpg",
        idempotency_key="contract-receipt-submit")
    assert submitted["success"] is True, submitted.get("error")
    tested.add("home_stock/receipt/submit")
    receipt_id = submitted["result"]["id"]

    retried = await _send(client, _id(), "home_stock/receipt/retry",
                          receipt_id=receipt_id, idempotency_key="contract-retry")
    assert retried["success"] is True, retried.get("error")
    tested.add("home_stock/receipt/retry")

    # Aucune ligne lue (le modèle n'est pas configuré dans ce test) : le
    # rapprochement vise donc une ligne inexistante, et c'est le SCHÉMA qu'on
    # vérifie ici, pas l'effet.
    matched = await _send(client, _id(), "home_stock/receipt/line/match",
                          line_id=1, shopping_line_id=None, state="ignored",
                          idempotency_key="contract-match")
    assert matched["success"] is False
    assert matched["error"]["code"] != "invalid_format", matched["error"]
    tested.add("home_stock/receipt/line/match")

    applied = await _send(client, _id(), "home_stock/receipt/apply",
                          receipt_id=receipt_id, idempotency_key="contract-apply")
    assert applied["success"] is False           # le ticket n'a pas pu être lu
    assert applied["error"]["code"] != "invalid_format", applied["error"]
    tested.add("home_stock/receipt/apply")

    # La dernière ligne écrite par ce test : contrepasser une SORTIE rend du
    # stock, ce qui ne peut jamais échouer — contrairement à l'annulation
    # d'un achat dont le stock est déjà parti.
    last_movement = await _send(client, _id(), "home_stock/movements/list")
    consumption = [row for row in last_movement["result"]["movements"]
                   if row["quantity"] < 0 and row["corrects_id"] is None][-1]
    corrected = await _send(client, _id(), "home_stock/movement/correct",
                            movement_id=consumption["id"],
                            idempotency_key="contract-correct")
    assert corrected["success"] is True, corrected.get("error")
    tested.add("home_stock/movement/correct")

    meal_corrected = await _send(client, _id(), "home_stock/meal/correct",
                                 meal_id=4242, idempotency_key="contract-meal")
    assert meal_corrected["success"] is False   # ce repas n'existe pas
    assert meal_corrected["error"]["code"] != "invalid_format", meal_corrected["error"]
    tested.add("home_stock/meal/correct")

    # Every command the front end can actually queue was exercised — not a
    # subset the test author remembered to write a case for.
    assert tested == discovered == EXPECTED_QUEUED_COMMAND_TYPES
