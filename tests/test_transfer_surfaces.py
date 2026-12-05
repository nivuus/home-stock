"""Moving a batch: a replayed key answers the first move and moves nothing."""
from homeassistant.core import HomeAssistant


async def _seed(hass, entry) -> int:
    manager = entry.runtime_data.manager

    def work() -> int:
        with manager.db.write() as conn:
            conn.execute("INSERT INTO location (id, name, kind)"
                         " VALUES (77, 'Congélateur', 'freezer')")
        return manager.add_stock(article_id=1, quantity=500.0, location_id=1)

    return await hass.async_add_executor_job(work)


def _state(entry, batch_id) -> tuple[int, int]:
    conn = entry.runtime_data.manager.db.read()
    location = conn.execute("SELECT location_id FROM batch WHERE id = ?",
                            (batch_id,)).fetchone()[0]
    movements = conn.execute("SELECT COUNT(*) FROM movement").fetchone()[0]
    return location, movements


async def test_a_replayed_move_does_not_move_the_batch_again(
        hass: HomeAssistant, setup_entry, hass_ws_client):
    entry = await setup_entry(with_article=True)
    batch_id = await _seed(hass, entry)
    client = await hass_ws_client(hass)

    async def move(id_, location_id, key):
        await client.send_json({"id": id_, "type": "home_stock/batch/transfer",
                                "batch_id": batch_id, "location_id": location_id,
                                "idempotency_key": key})
        answer = await client.receive_json()
        assert answer["success"] is True, answer
        return answer["result"]

    await move(1, 77, "k1")                       # A → B
    await move(2, 1, "k2")                        # B → A
    before = _state(entry, batch_id)
    replay = await move(3, 77, "k1")              # the queue replays k1

    assert replay == {"batch_id": batch_id}
    assert _state(entry, batch_id) == before
    assert before[0] == 1


async def test_the_service_replays_the_same_key_without_a_second_row(
        hass: HomeAssistant, setup_entry):
    entry = await setup_entry(with_article=True)
    batch_id = await _seed(hass, entry)
    data = {"batch_id": batch_id, "location_id": 77, "idempotency_key": "s1"}

    await hass.services.async_call("home_stock", "transfer_batch", data, blocking=True)
    once = _state(entry, batch_id)
    await hass.services.async_call("home_stock", "transfer_batch", data, blocking=True)

    assert _state(entry, batch_id) == once == (77, once[1])
