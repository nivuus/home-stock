"""Aucune des deux surfaces n'a le droit d'être la plus faible.

La règle du lot 1, répétée au lot 2, tient sans exception : ce que le
websocket refuse, le service le refuse, et réciproquement. Un refus d'un seul
côté n'est pas une asymétrie mineure — c'est une porte dérobée dans la
validation, et elle s'ouvre toujours du côté qu'on n'a pas testé.

Écrit AVANT les services, comme `test_offline_queue_contract.py` l'a été pour
la file : c'est un contrat, pas une vérification a posteriori.
"""
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

# (commande websocket, service, charge, attendu)
CAS_LIMITES = [
    ("home_stock/list/add", "add_to_shopping_list",
     {"free_text": "Pain", "quantity": 0}, "refusé"),
    ("home_stock/list/add", "add_to_shopping_list",
     {"free_text": "Pain", "quantity": -1}, "refusé"),
    ("home_stock/list/add", "add_to_shopping_list",
     {"free_text": "Pain", "quantity": 100_001}, "refusé"),
    ("home_stock/list/add", "add_to_shopping_list",
     {"free_text": "x" * 300}, "refusé"),
    ("home_stock/list/add", "add_to_shopping_list", {}, "refusé"),
    ("home_stock/list/add", "add_to_shopping_list",
     {"free_text": "Pain", "quantity": 500}, "accepté"),
    ("home_stock/movement/correct", "correct_movement",
     {"movement_id": 4242}, "refusé"),
    ("home_stock/movement/correct", "correct_movement",
     {"movement_id": -3}, "refusé"),
    ("home_stock/meal/correct", "correct_meal", {"meal_id": -3}, "refusé"),
    ("home_stock/meal/correct", "correct_meal", {"meal_id": 4242}, "refusé"),
    ("home_stock/list/refresh", "refresh_shopping_list", {}, "accepté"),
    # Lot 7 : le contrôle de bascule. Les deux surfaces lisent le MÊME schéma.
    ("home_stock/migration/check", "check_grocy_migration",
     {"database_path": "../secrets.yaml"}, "refusé"),
    ("home_stock/migration/check", "check_grocy_migration",
     {"database_path": "/etc/passwd"}, "refusé"),
    ("home_stock/migration/check", "check_grocy_migration",
     {"acknowledged": ["all"]}, "refusé"),
    ("home_stock/migration/check", "check_grocy_migration",
     {"acknowledged": "grocy:stock:419"}, "refusé"),   # une chaîne, pas une liste
    ("home_stock/migration/check", "check_grocy_migration",
     {"archive": False}, "accepté"),
    # Suppression : un identifiant inconnu, négatif ou booléen est refusé des
    # deux côtés. Les cas bloqué/accepté dépendent de l'état : ils vivent dans
    # tests/test_delete_surfaces.py, un état neuf par surface.
    ("home_stock/product/delete", "delete_product", {"product_id": 4242}, "refusé"),
    ("home_stock/product/delete", "delete_product", {"product_id": -3}, "refusé"),
    ("home_stock/product/delete", "delete_product", {"product_id": True}, "refusé"),
    ("home_stock/article/delete", "delete_article", {"article_id": 4242}, "refusé"),
    ("home_stock/article/delete", "delete_article", {"article_id": 0}, "refusé"),
    ("home_stock/article/delete", "delete_article", {}, "refusé"),
    # Les deux gestes sur une ligne de recette : même validateur des deux côtés
    # (`recipe_lines.ingredient_quantity`), mêmes refus.
    ("home_stock/recipe/ingredient/update", "set_recipe_ingredient_quantity",
     {"ingredient_id": 4242, "quantity": 50}, "refusé"),
    ("home_stock/recipe/ingredient/update", "set_recipe_ingredient_quantity",
     {"ingredient_id": 1, "quantity": 0}, "refusé"),
    ("home_stock/recipe/ingredient/update", "set_recipe_ingredient_quantity",
     {"ingredient_id": 1, "quantity": 100_001}, "refusé"),
    ("home_stock/recipe/ingredient/update", "set_recipe_ingredient_quantity",
     {"ingredient_id": 1}, "refusé"),
    ("home_stock/recipe/ingredient/delete", "remove_recipe_ingredient",
     {"ingredient_id": 4242}, "refusé"),
    ("home_stock/recipe/ingredient/delete", "remove_recipe_ingredient",
     {"ingredient_id": True}, "refusé"),
    ("home_stock/recipe/ingredient/delete", "remove_recipe_ingredient", {}, "refusé"),
    # La date limite d'un lot : mêmes champs des deux côtés. Les cas acceptés
    # et le lot clôturé dépendent d'un lot en stock : ils vivent dans
    # tests/test_best_before_surfaces.py.
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": 4242, "best_before": "2027-01-01"}, "refusé"),
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": -3, "best_before": None}, "refusé"),
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": True, "best_before": None}, "refusé"),
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": 1}, "refusé"),   # un champ oublié n'efface pas la date
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": 1, "best_before": "21/08/2026"}, "refusé"),
    ("home_stock/batch/set_best_before", "set_best_before",
     {"batch_id": 1, "best_before": "2026-02-30"}, "refusé"),
    # Finir les courses : la session est NOMMÉE. Absente, inconnue, mal
    # formée : refus des deux côtés.
    ("home_stock/session/finish", "finish_shopping", {}, "refusé"),
    ("home_stock/session/finish", "finish_shopping",
     {"idempotency_key": "finish-1"}, "refusé"),
    ("home_stock/session/finish", "finish_shopping", {"session_id": 4242}, "refusé"),
    ("home_stock/session/finish", "finish_shopping", {"session_id": 0}, "refusé"),
    ("home_stock/session/finish", "finish_shopping", {"session_id": True}, "refusé"),
    ("home_stock/session/finish", "finish_shopping",
     {"session_id": 1, "idempotency_key": "x" * 300}, "refusé"),
    # Ranger une ligne : mêmes champs des deux côtés. Les cas acceptés
    # dépendent d'une ligne achetée : ils vivent dans tests/test_finish_shopping.py.
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 4242, "location_id": 1}, "refusé"),
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 1}, "refusé"),
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 0, "location_id": 1}, "refusé"),
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 1, "location_id": 1, "remember_location": "oui"}, "refusé"),
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 1, "location_id": 1, "best_before": "2026-02-30"}, "refusé"),
    # Estimate the date from the shelf life, or give one: never both.
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 1, "location_id": 1, "best_before": "2026-12-20",
      "estimate_best_before": True}, "refusé"),
    ("home_stock/session/store_line", "store_shopping_line",
     {"line_id": 1, "location_id": 1, "estimate_best_before": "oui"}, "refusé"),
    # Put one thing away outside a trip: estimate the date, or give one,
    # never both. The accepted cases depend on an article: they live in
    # tests/test_stock_add_estimate.py.
    ("home_stock/stock/add", "add_stock",
     {"article_id": 1, "quantity": 1, "location_id": 1, "best_before": "2026-12-20",
      "estimate_best_before": True}, "refusé"),
    ("home_stock/stock/add", "add_stock",
     {"article_id": 1, "quantity": 1, "location_id": 1,
      "estimate_best_before": "oui"}, "refusé"),
    ("home_stock/stock/add", "add_stock",
     {"article_id": 1, "quantity": 1, "location_id": 1,
      "remember_location": "oui"}, "refusé"),
    # Déplacer un lot : mêmes champs des deux côtés. L'emplacement inconnu et
    # le cas accepté dépendent d'un lot en stock : plus bas, sur un lot réel.
    ("home_stock/batch/transfer", "transfer_batch",
     {"batch_id": 4242, "location_id": 1}, "refusé"),
    ("home_stock/batch/transfer", "transfer_batch", {"batch_id": 1}, "refusé"),
    ("home_stock/batch/transfer", "transfer_batch",
     {"batch_id": True, "location_id": 1}, "refusé"),
    ("home_stock/batch/transfer", "transfer_batch",
     {"batch_id": 1, "location_id": -3}, "refusé"),
    ("home_stock/batch/transfer", "transfer_batch",
     {"batch_id": 1, "location_id": 1, "idempotency_key": "x" * 300}, "refusé"),
]


async def _websocket_verdict(hass, client, id_, command, payload):
    await client.send_json({"id": id_, "type": command, **payload})
    answer = await client.receive_json()
    return "accepté" if answer.get("success") else "refusé"


async def _service_verdict(hass, service, payload):
    from homeassistant.helpers.service import async_get_all_descriptions

    descriptions = await async_get_all_descriptions(hass)
    supports_response = descriptions["home_stock"][service].get("response") is not None
    try:
        await hass.services.async_call(
            "home_stock", service, dict(payload), blocking=True,
            return_response=supports_response)
    except (HomeAssistantError, vol_invalid()) as err:
        assert str(err)
        return "refusé"
    return "accepté"


def vol_invalid():
    import voluptuous as vol
    return vol.Invalid


@pytest.mark.parametrize("command, service, payload, expected", CAS_LIMITES)
async def test_neither_surface_is_weaker_than_the_other(
        hass: HomeAssistant, setup_entry, hass_ws_client,
        command, service, payload, expected):
    """Un refus d'un seul côté n'est pas une asymétrie mineure : c'est une
    porte dérobée dans la validation, et elle s'ouvre toujours du côté qu'on
    n'a pas testé."""
    await setup_entry(with_article=True)
    client = await hass_ws_client(hass)

    from_websocket = await _websocket_verdict(hass, client, 1, command, payload)
    from_service = await _service_verdict(hass, service, payload)

    assert from_websocket == from_service == expected, (
        f"{command} → {from_websocket}, home_stock.{service} → {from_service}")


async def test_the_two_surfaces_share_the_same_validators():
    """Les bornes du lot 4 vivent UNE FOIS, dans `validators.py`, et sont
    utilisées des deux côtés. Deux copies, ce sont deux vocabulaires dans
    six mois — et une seule des deux corrigée."""
    from custom_components.home_stock import services, validators, websocket_api

    for name in ("list_quantity", "every_days", "store_name", "price_source"):
        shared = getattr(validators, name)
        assert getattr(websocket_api, name, shared) is shared
        assert getattr(services, name, shared) is shared


async def test_services_yaml_documents_every_new_field(hass: HomeAssistant,
                                                       setup_entry):
    """Un champ accepté par le schéma et absent de `services.yaml` est un
    champ que l'interface ne montrera jamais."""
    from pathlib import Path

    import yaml

    from custom_components.home_stock import services as module

    await setup_entry(with_article=True)
    described = yaml.safe_load(
        (Path(module.__file__).parent / "services.yaml").read_text(encoding="utf-8"))

    for service, schema in (
            ("add_to_shopping_list", module.ADD_TO_LIST_SCHEMA),
            ("refresh_shopping_list", module.REFRESH_LIST_SCHEMA),
            ("query_shopping_list", module.QUERY_LIST_SCHEMA),
            ("read_receipt", module.READ_RECEIPT_SCHEMA),
            ("correct_movement", module.CORRECT_MOVEMENT_SCHEMA),
            ("correct_meal", module.CORRECT_MEAL_SCHEMA),
    ):
        assert service in described, service
        fields = set(described[service].get("fields") or {})
        expected = {str(key) for key in schema.schema}
        assert expected <= fields, f"{service}: {expected - fields}"


# --- lot 6 : la SEULE asymétrie assumée du lot -----------------------------
#
# `slot_key` existe sur le service `query_meals` et PAS sur la commande
# websocket `home_stock/meals/list`. Ce n'est pas un oubli : `meals/list` rend
# la plage complète et le panneau la découpe lui-même, tandis que le filtrage
# par créneau est une commodité pour le VOCAL, qui n'a pas de tableau où
# chercher. Ajouter le filtre au websocket serait ajouter du code que personne
# n'exerce — et du code jamais exercé est du code faux qui s'ignore.
#
# Ce que la parité continue d'exiger : le REFUS d'une valeur hors
# `MEAL_SLOT_KEYS` doit être identique partout où ce champ existe, donc entre
# `query_meals` et `home_stock/meal/plan`, qui le porte depuis le lot 3.

async def test_slot_key_asymmetry_is_a_documented_choice(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    """`meals/list` n'a pas de `slot_key`, et l'accepterait-il en silence que
    ce test tomberait — un champ ignoré est pire qu'un champ refusé."""
    await setup_entry(with_article=True)
    client = await hass_ws_client(hass)
    verdict = await _websocket_verdict(
        hass, client, 1, "home_stock/meals/list",
        {"start": "2026-08-21", "end": "2026-08-21", "slot_key": "dinner"})
    assert verdict == "refusé"

    # Et le service, lui, l'accepte : c'est l'asymétrie, écrite.
    assert await _service_verdict(
        hass, "query_meals",
        {"start": "2026-08-21", "end": "2026-08-21", "slot_key": "dinner"}
    ) == "accepté"


async def test_the_slot_vocabulary_is_the_same_on_both_surfaces(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    """`query_meals` et `home_stock/meal/plan` refusent le même mot."""
    await setup_entry(with_article=True)
    client = await hass_ws_client(hass)

    from_websocket = await _websocket_verdict(
        hass, client, 1, "home_stock/meal/plan",
        {"day": "2026-08-21", "slot_key": "gouter", "note": "x"})
    from_service = await _service_verdict(
        hass, "query_meals",
        {"start": "2026-08-21", "end": "2026-08-21", "slot_key": "gouter"})

    assert from_websocket == from_service == "refusé"


# --- déplacer un lot : sur un lot réel --------------------------------------

async def _batch_in_stock(hass, entry) -> int:
    manager = entry.runtime_data.manager

    def work() -> int:
        with manager.db.write() as conn:
            conn.execute("INSERT INTO location (id, name, kind)"
                         " VALUES (77, 'Congélateur', 'freezer')")
        return manager.add_stock(article_id=1, quantity=500.0, location_id=1)

    return await hass.async_add_executor_job(work)


def _location_of(entry, batch_id) -> int:
    return entry.runtime_data.manager.db.read().execute(
        "SELECT location_id FROM batch WHERE id = ?", (batch_id,)).fetchone()[0]


async def test_an_unknown_location_is_the_same_refusal_on_both_surfaces(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    """The batch exists: what is refused is the location, with one key."""
    entry = await setup_entry(with_article=True)
    batch_id = await _batch_in_stock(hass, entry)
    client = await hass_ws_client(hass)

    await client.send_json({"id": 1, "type": "home_stock/batch/transfer",
                            "batch_id": batch_id, "location_id": 4242})
    answer = await client.receive_json()
    with pytest.raises(HomeAssistantError) as caught:
        await hass.services.async_call(
            "home_stock", "transfer_batch",
            {"batch_id": batch_id, "location_id": 4242}, blocking=True)

    assert answer["success"] is False
    assert answer["error"]["code"] == "not_found"
    assert answer["error"]["translation_key"] == "location_not_found"
    assert caught.value.translation_key == "location_not_found"
    assert _location_of(entry, batch_id) == 1


async def test_both_surfaces_move_a_batch(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    entry = await setup_entry(with_article=True)
    batch_id = await _batch_in_stock(hass, entry)
    client = await hass_ws_client(hass)

    await client.send_json({"id": 1, "type": "home_stock/batch/transfer",
                            "batch_id": batch_id, "location_id": 77,
                            "idempotency_key": "move-1"})
    answer = await client.receive_json()

    assert answer["success"] is True, answer
    assert answer["result"] == {"batch_id": batch_id}
    assert _location_of(entry, batch_id) == 77

    await hass.services.async_call(
        "home_stock", "transfer_batch",
        {"batch_id": batch_id, "location_id": 1, "idempotency_key": "move-2"},
        blocking=True)
    assert _location_of(entry, batch_id) == 1
