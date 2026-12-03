# 🎄 Christmas Karaoke

A tiny, single-host karaoke queue for a Christmas party. It keeps the running
order, puts the next singer in the spotlight, and occasionally lets the wheel
force a Christmas classic on an unsuspecting guest.

No build step, no login, no audio playback. One FastAPI process, SQLite, and a
vanilla HTML/CSS/JS page.

## Quick start

```bash
# install dependencies (FastAPI + uvicorn)
uv sync

# run it (reloads on code changes)
uv run main.py
```

Open <http://127.0.0.1:8000>. On macOS/Linux, `open http://127.0.0.1:8000` also
works for the first command.

To let a second screen or another machine on the same network reach it:

```bash
uv run uvicorn main:app --host 0.0.0.0 --port 8000
# then visit http://<your-laptop-ip>:8000 from the other device
```

There is no authentication. Only run it on a network you trust.

## Running the party

1. **Add singers** in the *Add a singer* form: name, song, artist, and optional
   notes (key, duet partner, backing track…). Entries append to the queue.
2. The first row is shown as the big **Next up** card. Drag queue rows by the
   ⠿ handle to change the order.
3. When the singer reaches the microphone, press **They're here 🎤**.
   - 95% of the time the card simply flips to **On stage**.
   - 5% of the time a wheel overlay appears, spins for ~4 seconds and lands on
     a Christmas classic. The song is swapped, confetti falls, and the MC can:
     - **Continue** — accept the wheel's verdict, or
     - **Mercy** — let them sing their original song after all.
   - Click anywhere on the overlay to skip the spin animation.
4. Press **Done ✓** after the performance. The entry moves to *History* and the
   next person in the queue automatically becomes *Next up*.
5. **↶ Undo** reverses the last action (add, arrive, done, remove, reorder, or
   a wheel swap). **Reset party** wipes the queue, history and wheel state
   after typing `RESET` to confirm.

The page polls the server every 2 seconds, so a second window or projector
display stays in sync for free.

The **How karaoke night works** box at the top spells out the process and shows
the live wheel chance and remaining classics. Festive snow, string lights and a
few shimmer effects set the mood; all of them switch off automatically for
visitors with `prefers-reduced-motion` enabled.

## The wheel

- Chance per arrival: **5%** by default. Override it with the `WHEEL_CHANCE`
  environment variable (a float between 0 and 1):
  ```bash
  WHEEL_CHANCE=1 uv run main.py    # always spin — good for a demo
  WHEEL_CHANCE=0 uv run main.py    # never spin
  ```
- 15 classics live in `songs.py`. A classic that has been used is not picked
  again until all 15 are exhausted; once exhausted the wheel silently stops
  firing and arrivals proceed normally.
- The wheel circle always shows all 15 slices and rotates so the pointer lands
  on the chosen slice.
- Labels run radially from the rim towards the hub; they are flipped on one half
  so every title stays upright. The wheel scales with the viewport
  (`min(88vw, 70vh, 600px)`), and the result card overlays its centre.
- The singer's original choice is never lost: it is kept in the database and
  shown in history as `🎄 <classic> — <artist> (instead of <original>)`. *Mercy*
  also returns the unused classic to the wheel pool.
- **Reset party** returns all 15 classics to the pool.

Add, remove or reorder songs by editing `songs.py` (`title` + `artist`); the
wheel is rebuilt from that list. Keep at least a handful of entries.

## Where everything is

| Path | What it does |
| --- | --- |
| `main.py` | FastAPI app, HTTP routes, static mount. Run this file. |
| `db.py` | SQLite schema, queue state, wheel roll, undo log. All DB logic lives here. |
| `songs.py` | The 15 Christmas classics and their artists. |
| `static/index.html` | Page structure: stage card, queue, add form, overlays. |
| `static/app.js` | Rendering, polling, drag & drop, wheel spin, confetti. |
| `static/style.css` | Dark festive theme, projector-sized typography. |
| `karaoke.db` | Created on first run. Queue, history and wheel state. Gitignored. |
| `pyproject.toml` | Project metadata and the two runtime dependencies. |

Runtime environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `WHEEL_CHANCE` | `0.05` | Probability (0–1) that an arrival triggers the wheel. |
| `KARAOKE_DB` | `./karaoke.db` | Path to the SQLite database file. |

## Data

SQLite database, created automatically on startup (WAL mode). Three tables:

- `entries` — name, song, artist, notes, status (`queued` / `onstage` / `done`),
  position, wheel swap, timestamps.
- `used_classics` — titles already forced by the wheel (no-repeat pool).
- `actions` — one row per mutation; powers **Undo**.

Because it is a plain file, backing up or moving the party state is just copying
`karaoke.db`. To start from scratch, use **Reset party** in the UI or delete
`karaoke.db` while the server is stopped.

## HTTP API

All endpoints speak JSON. Useful for scripting or debugging with `curl`.

| Method | Path | Body | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | — | The app page. |
| `GET` | `/api/state` | — | Current singer, next up, queue, history, wheel info, undo flag. |
| `POST` | `/api/queue` | `{name, song, artist, notes?}` | Add a singer. |
| `POST` | `/api/reorder` | `{ids: [1, 3, 2]}` | Set the queue order (must list every queued id once). |
| `POST` | `/api/current/arrive` | — | Put the next singer on stage and roll the wheel. Returns `wheel`, `wheel_song`, `wheel_index`. |
| `POST` | `/api/current/done` | — | Finish the current singer, promote the next. |
| `POST` | `/api/current/mercy` | — | Revert the current singer's wheel swap. |
| `DELETE` | `/api/queue/{id}` | — | Remove a queued entry. |
| `POST` | `/api/undo` | — | Undo the last mutation. |
| `POST` | `/api/reset` | — | Delete all entries, history and wheel state. |

Errors return `{"detail": "..."}` with a 4xx status.

## Troubleshooting

- **Port already in use** — run on another port:
  `uv run uvicorn main:app --port 8001`.
- **Another device can't connect** — start with `--host 0.0.0.0` and allow the
  port through the firewall; use the laptop's LAN IP, not `127.0.0.1`.
- **Reordering doesn't work on a phone/tablet** — drag & drop uses the HTML5
  drag API, which needs a mouse/trackpad. Reorder from the host laptop, or
  remove and re-add the entry to move it.
- **`database is locked`** — only one process should serve the same
  `karaoke.db`. Stop duplicate servers.
- **Wheel never appears** — check `WHEEL_CHANCE` (default 0.05) and whether all
  15 classics have already been used.

## What it intentionally does not do

- No accounts or access control (single-host, trusted network).
- No audio playback or YouTube integration — bring your own karaoke setup.
- No mobile-specific queue editing.
