"""m012: a batch says whether its best-before date is an estimate."""
import sqlite3

from custom_components.home_stock.storage.migrations import (
    CURRENT_VERSION,
    MIGRATIONS,
    apply_migrations,
)


def _stopped_at(tmp_path, version: int) -> sqlite3.Connection:
    conn = sqlite3.connect(str(tmp_path / "home_stock.db"))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    for migration in MIGRATIONS:
        if migration.VERSION > version:
            break
        conn.executescript(migration.SQL)
        hook = getattr(migration, "apply", None)
        if hook is not None:
            hook(conn)
    conn.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)")
    conn.execute("DELETE FROM schema_version")
    conn.execute("INSERT INTO schema_version (version) VALUES (?)", (version,))
    conn.commit()
    return conn


def test_an_m011_database_gains_the_column_with_existing_batches_at_zero(tmp_path):
    conn = _stopped_at(tmp_path, 11)
    conn.execute("INSERT INTO product (name, base_unit) VALUES ('Pâtes', 'g')")
    conn.execute("INSERT INTO location (name, kind) VALUES ('Cellier', 'pantry')")
    conn.execute("INSERT INTO article (product_id) VALUES (1)")
    conn.execute(
        "INSERT INTO batch (article_id, location_id, remaining, initial, best_before,"
        " entered_at) VALUES (1, 1, 5, 5, '2026-12-10', '2026-12-01T10:00:00')")
    conn.commit()

    assert apply_migrations(conn) == CURRENT_VERSION

    row = conn.execute("SELECT best_before_estimated FROM batch").fetchone()
    assert row["best_before_estimated"] == 0
