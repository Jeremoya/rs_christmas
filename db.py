"""SQLite persistence and queue logic for the karaoke app.

All mutations go through this module. Every mutation is recorded in the
``actions`` table so the last one can be undone from the UI.
"""

from __future__ import annotations

import json
import os
import random
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from songs import CLASSICS

DB_PATH = Path(
    os.environ.get("KARAOKE_DB", Path(__file__).resolve().parent / "karaoke.db")
)
WHEEL_CHANCE = float(os.environ.get("WHEEL_CHANCE", "0.05"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    song TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'onstage', 'done')),
    position REAL NOT NULL,
    wheel_used INTEGER NOT NULL DEFAULT 0,
    wheel_song TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
);
CREATE TABLE IF NOT EXISTS used_classics (song TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    entry_id INTEGER,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""

_COLUMNS = [
    "id",
    "name",
    "song",
    "artist",
    "notes",
    "status",
    "position",
    "wheel_used",
    "wheel_song",
    "created_at",
    "started_at",
    "finished_at",
]

_ARTISTS = {c["title"]: c["artist"] for c in CLASSICS}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


@contextmanager
def connection():
    conn = _connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with connection() as conn:
        conn.executescript(SCHEMA)
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(entries)")}
        if "artist" not in columns:
            conn.execute(
                "ALTER TABLE entries ADD COLUMN artist TEXT NOT NULL DEFAULT ''"
            )


def _entry(row: sqlite3.Row) -> dict:
    entry = dict(row)
    entry["wheel_used"] = bool(entry["wheel_used"])
    entry["display_song"] = entry["wheel_song"] or entry["song"]
    artist = entry["artist"]
    if entry["wheel_used"]:
        artist = _ARTISTS.get(entry["wheel_song"] or "") or artist
    entry["display_artist"] = artist
    return entry


def _log(conn: sqlite3.Connection, type_: str, entry_id: int | None, payload: dict) -> None:
    conn.execute(
        "INSERT INTO actions (type, entry_id, payload, created_at) VALUES (?, ?, ?, ?)",
        (type_, entry_id, json.dumps(payload), _now()),
    )


def _restore(conn: sqlite3.Connection, prev: dict, insert: bool = False) -> None:
    if insert:
        placeholders = ", ".join("?" for _ in _COLUMNS)
        conn.execute(
            f"INSERT OR REPLACE INTO entries ({', '.join(_COLUMNS)}) VALUES ({placeholders})",
            [prev[c] for c in _COLUMNS],
        )
        return
    assignments = ", ".join(f"{c} = ?" for c in _COLUMNS if c != "id")
    values = [prev[c] for c in _COLUMNS if c != "id"]
    conn.execute(
        f"UPDATE entries SET {assignments} WHERE id = ?", [*values, prev["id"]]
    )


def get_state(conn: sqlite3.Connection) -> dict:
    entries = [_entry(row) for row in conn.execute("SELECT * FROM entries")]
    queued = sorted(
        (e for e in entries if e["status"] == "queued"),
        key=lambda e: (e["position"], e["id"]),
    )
    onstage = [e for e in entries if e["status"] == "onstage"]
    history = sorted(
        (e for e in entries if e["status"] == "done"),
        key=lambda e: (e["finished_at"] or "", e["id"]),
        reverse=True,
    )
    used = {row["song"] for row in conn.execute("SELECT song FROM used_classics")}
    can_undo = conn.execute("SELECT COUNT(*) FROM actions").fetchone()[0] > 0
    return {
        "current": onstage[0] if onstage else None,
        "next": queued[0] if queued else None,
        "queue": queued,
        "history": history,
        "classics": CLASSICS,
        "wheel": {
            "chance": WHEEL_CHANCE,
            "remaining": len(CLASSICS) - len(used),
            "total": len(CLASSICS),
        },
        "can_undo": can_undo,
    }


def add_entry(name: str, song: str, artist: str, notes: str = "") -> dict:
    name, song, artist, notes = (
        name.strip(),
        song.strip(),
        artist.strip(),
        notes.strip(),
    )
    if not name:
        raise ValueError("A name is required.")
    if not song:
        raise ValueError("A song is required.")
    if not artist:
        raise ValueError("An artist is required.")
    with connection() as conn:
        position = conn.execute(
            "SELECT COALESCE(MAX(position), 0) + 1 FROM entries WHERE status = 'queued'"
        ).fetchone()[0]
        cursor = conn.execute(
            """INSERT INTO entries (name, song, artist, notes, status, position, created_at)
               VALUES (?, ?, ?, ?, 'queued', ?, ?)""",
            (name, song, artist, notes, position, _now()),
        )
        entry_id = cursor.lastrowid
        _log(conn, "add", entry_id, {})
        row = conn.execute("SELECT * FROM entries WHERE id = ?", (entry_id,)).fetchone()
        return _entry(row)


def arrive() -> dict:
    """Move the next singer on stage, rolling the wheel first."""
    with connection() as conn:
        if conn.execute("SELECT 1 FROM entries WHERE status = 'onstage'").fetchone():
            return {"status": "already_onstage"}
        row = conn.execute(
            "SELECT * FROM entries WHERE status = 'queued' ORDER BY position, id LIMIT 1"
        ).fetchone()
        if row is None:
            return {"status": "empty"}

        prev = dict(row)
        wheel_song: str | None = None
        if random.random() < WHEEL_CHANCE:
            used = {r["song"] for r in conn.execute("SELECT song FROM used_classics")}
            pool = [c for c in CLASSICS if c["title"] not in used]
            if pool:
                wheel_song = random.choice(pool)["title"]
                conn.execute(
                    "INSERT OR IGNORE INTO used_classics (song) VALUES (?)", (wheel_song,)
                )

        conn.execute(
            """UPDATE entries
               SET status = 'onstage', started_at = ?, wheel_used = ?, wheel_song = ?
               WHERE id = ?""",
            (_now(), 1 if wheel_song else 0, wheel_song, row["id"]),
        )
        _log(conn, "arrive", row["id"], {"prev": prev, "used_added": wheel_song})
        entry = _entry(
            conn.execute("SELECT * FROM entries WHERE id = ?", (row["id"],)).fetchone()
        )
        index = next(
            (i for i, c in enumerate(CLASSICS) if c["title"] == wheel_song), None
        )
        return {
            "status": "onstage",
            "entry": entry,
            "wheel": wheel_song is not None,
            "wheel_song": wheel_song,
            "wheel_index": index,
        }


def done() -> dict | None:
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM entries WHERE status = 'onstage' ORDER BY position, id LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        prev = dict(row)
        conn.execute(
            "UPDATE entries SET status = 'done', finished_at = ? WHERE id = ?",
            (_now(), row["id"]),
        )
        _log(conn, "done", row["id"], {"prev": prev})
        return _entry(row)


def mercy() -> dict | None:
    """Undo a wheel swap for the singer currently on stage."""
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM entries WHERE status = 'onstage' LIMIT 1"
        ).fetchone()
        if row is None or not row["wheel_used"]:
            return None
        prev = dict(row)
        removed = row["wheel_song"]
        conn.execute(
            "UPDATE entries SET wheel_used = 0, wheel_song = NULL WHERE id = ?",
            (row["id"],),
        )
        if removed:
            conn.execute("DELETE FROM used_classics WHERE song = ?", (removed,))
        _log(conn, "mercy", row["id"], {"prev": prev, "used_removed": removed})
        return _entry(
            conn.execute("SELECT * FROM entries WHERE id = ?", (row["id"],)).fetchone()
        )


def remove_entry(entry_id: int) -> bool:
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM entries WHERE id = ? AND status = 'queued'", (entry_id,)
        ).fetchone()
        if row is None:
            return False
        prev = dict(row)
        conn.execute("DELETE FROM entries WHERE id = ?", (entry_id,))
        _log(conn, "remove", entry_id, {"prev": prev})
        return True


def reorder(ids: list[int]) -> None:
    with connection() as conn:
        queued = {
            row["id"]: row
            for row in conn.execute("SELECT * FROM entries WHERE status = 'queued'")
        }
        if sorted(ids) != sorted(queued):
            raise ValueError("Reorder must include every queued entry exactly once.")
        positions = {str(i): queued[i]["position"] for i in queued}
        for position, entry_id in enumerate(ids):
            conn.execute(
                "UPDATE entries SET position = ? WHERE id = ?", (position, entry_id)
            )
        _log(conn, "reorder", None, {"positions": positions})


def undo() -> dict:
    with connection() as conn:
        action = conn.execute(
            "SELECT * FROM actions ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if action is None:
            return {"status": "nothing"}
        payload = json.loads(action["payload"])
        type_, entry_id = action["type"], action["entry_id"]

        if type_ == "add":
            conn.execute("DELETE FROM entries WHERE id = ?", (entry_id,))
        elif type_ == "arrive":
            _restore(conn, payload["prev"])
            if payload.get("used_added"):
                conn.execute(
                    "DELETE FROM used_classics WHERE song = ?", (payload["used_added"],)
                )
        elif type_ in ("done", "mercy"):
            _restore(conn, payload["prev"])
            if payload.get("used_removed"):
                conn.execute(
                    "INSERT OR IGNORE INTO used_classics (song) VALUES (?)",
                    (payload["used_removed"],),
                )
        elif type_ == "remove":
            _restore(conn, payload["prev"], insert=True)
        elif type_ == "reorder":
            for entry_id_str, position in payload["positions"].items():
                conn.execute(
                    "UPDATE entries SET position = ? WHERE id = ?",
                    (position, int(entry_id_str)),
                )

        conn.execute("DELETE FROM actions WHERE id = ?", (action["id"],))
        return {"status": "undone", "type": type_}


def reset() -> None:
    with connection() as conn:
        conn.execute("DELETE FROM entries")
        conn.execute("DELETE FROM used_classics")
        conn.execute("DELETE FROM actions")
