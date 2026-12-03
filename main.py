"""FastAPI app for the Christmas karaoke queue.

Run with: uv run uvicorn main:app --reload
"""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import db

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(title="Christmas Karaoke")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

db.init_db()


class EntryIn(BaseModel):
    name: str
    song: str
    artist: str
    notes: str = ""


class ReorderIn(BaseModel):
    ids: list[int]


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/state")
def get_state() -> dict:
    with db.connection() as conn:
        return db.get_state(conn)


@app.post("/api/queue")
def add_entry(payload: EntryIn) -> dict:
    try:
        return {"entry": db.add_entry(payload.name, payload.song, payload.artist, payload.notes)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/reorder")
def reorder(payload: ReorderIn) -> dict:
    try:
        db.reorder(payload.ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}


@app.post("/api/current/arrive")
def arrive() -> dict:
    result = db.arrive()
    if result["status"] == "empty":
        raise HTTPException(status_code=409, detail="Nobody is in the queue.")
    if result["status"] == "already_onstage":
        raise HTTPException(status_code=409, detail="Someone is already on stage.")
    return result


@app.post("/api/current/done")
def done() -> dict:
    entry = db.done()
    if entry is None:
        raise HTTPException(status_code=409, detail="Nobody is on stage.")
    return {"entry": entry}


@app.post("/api/current/mercy")
def mercy() -> dict:
    entry = db.mercy()
    if entry is None:
        raise HTTPException(status_code=409, detail="No wheel pick to undo.")
    return {"entry": entry}


@app.delete("/api/queue/{entry_id}")
def remove_entry(entry_id: int) -> dict:
    if not db.remove_entry(entry_id):
        raise HTTPException(status_code=404, detail="Entry not found in the queue.")
    return {"ok": True}


@app.post("/api/undo")
def undo() -> dict:
    return db.undo()


@app.post("/api/reset")
def reset() -> dict:
    db.reset()
    return {"ok": True}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
