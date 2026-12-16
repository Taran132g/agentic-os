#!/usr/bin/env python3
"""
Trader watch: poll the Telegram channels of the traders Taran follows, 24/7.

Runs ONLY on Oracle (the Pyrogram user session must live in exactly one place,
see setup_session.py). Every new post is:
  1. appended to data/trader_watch/posts.jsonl (+ chart photos saved to media/)
  2. classified (signals.py): only a new trade idea or a change to one of Taran's
     positions is saved as a signal and sent to the bot. Everything else stays silent.
     TRADER_FORWARD=1 brings back the old forward-every-post feed.

Polling (get_chat_history), not push: push updates for channels silently stop
arriving on fresh sessions (learned on the Dr. Profit listener, 2026-07-24).

Usage:
  python -m trader_watch.watcher            # run the poll loop (systemd)
  python -m trader_watch.watcher list-chats # print channels/groups you're in
"""

import asyncio
import json
import logging
import os
import sys
from datetime import timezone
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

SESSION_BASE = str(ROOT / "trader_session")
TRADERS_FILE = Path(__file__).resolve().parent / "traders.json"
DATA_DIR = ROOT / "data" / "trader_watch"
POSTS_FILE = DATA_DIR / "posts.jsonl"
MEDIA_DIR = DATA_DIR / "media"
STATE_FILE = DATA_DIR / "watch_state.json"

POLL_SECS = int(os.environ.get("TRADER_POLL_SECS", "60"))
# Pyrogram never recovers a dropped connection; after this many polls where
# half the channels fail, exit and let systemd (Restart=always) start a fresh session.
MAX_DEAD_POLLS = 3
BACKFILL = int(os.environ.get("TRADER_BACKFILL", "25"))   # posts stored on first sight
HISTORY_LIMIT = 50                                         # per-poll lookback
FORWARD = os.environ.get("TRADER_FORWARD", "0") == "1"
TG_TEXT_LIMIT = 4000
TG_CAPTION_LIMIT = 1000

log = logging.getLogger("trader_watch")


# ── pure helpers (unit-tested) ──────────────────────────────────────────────

def load_traders(path: Path = TRADERS_FILE) -> list[dict]:
    traders = json.loads(path.read_text())
    valid = [t for t in traders if t.get("name") and t.get("chat_id")]
    if not valid:
        raise ValueError(f"No traders with name+chat_id in {path}")
    return valid


def select_new(messages: list[dict], last_id: int | None, backfill: int) -> list[dict]:
    """Messages newer than last_id, oldest first. First sight → last `backfill` posts."""
    ordered = sorted(messages, key=lambda m: m["id"])
    if last_id is None:
        return ordered[-backfill:] if backfill > 0 else []
    return [m for m in ordered if m["id"] > last_id]


def split_text(text: str, limit: int = TG_TEXT_LIMIT) -> list[str]:
    if not text:
        return []
    return [text[i:i + limit] for i in range(0, len(text), limit)]


def format_forward(trader: str, post: dict) -> str:
    when = post["date"][11:16]
    body = post["text"] or "(chart / media, no text)"
    return f"📡 {trader} · {when} UTC\n\n{body}"


# ── storage ────────────────────────────────────────────────────────────────

def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_state(state: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1))
    tmp.replace(STATE_FILE)


def append_post(post: dict) -> None:
    with POSTS_FILE.open("a") as f:
        f.write(json.dumps(post, ensure_ascii=False) + "\n")


# ── telegram bot forward ───────────────────────────────────────────────────

def forward_to_bot(text: str, photo: Path | None) -> None:
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat = os.environ.get("TELEGRAM_CHAT_ID")
    if not (token and chat):
        log.warning("TELEGRAM_BOT_TOKEN/CHAT_ID missing, not forwarding")
        return
    api = f"https://api.telegram.org/bot{token}"
    try:
        with httpx.Client(timeout=30) as c:
            chunks = split_text(text)
            if photo and photo.exists():
                caption = chunks[0][:TG_CAPTION_LIMIT] if chunks else ""
                rest = text[len(caption):]
                with photo.open("rb") as fh:
                    c.post(f"{api}/sendPhoto", data={"chat_id": chat, "caption": caption},
                           files={"photo": fh}).raise_for_status()
                chunks = split_text(rest)
            for chunk in chunks:
                c.post(f"{api}/sendMessage", data={
                    "chat_id": chat, "text": chunk, "disable_web_page_preview": "true",
                }).raise_for_status()
    except httpx.HTTPError as e:
        log.error("forward failed: %s", e)


def notify(trader: str, record: dict, photo: Path | None) -> None:
    if FORWARD:
        forward_to_bot(format_forward(trader, record), photo)
        return
    from trader_watch import signals
    ctx = signals.context()
    verdict = signals.classify(record, ctx)
    if not verdict or verdict["kind"] == "none":
        return
    signal = signals.make_signal(record, verdict, ctx["weights"].get(trader))
    signals.save(signal)
    forward_to_bot(signals.telegram_text(signal), photo)
    log.info("signal %s: %s %s", signal["id"], signal["kind"], signal.get("asset"))


# ── pyrogram ───────────────────────────────────────────────────────────────

def _client():
    from pyrogram import Client, utils
    # Pyrogram 2.0.106 caps channel ids at -1002147483647; newer channels
    # (-1002447..., -1003...) fail with "Peer id invalid" without this.
    utils.MIN_CHANNEL_ID = -1009999999999
    return Client(SESSION_BASE, api_id=int(os.environ["TELEGRAM_API_ID"]),
                  api_hash=os.environ["TELEGRAM_API_HASH"], no_updates=True)


def _to_dict(msg, trader: str) -> dict:
    return {
        "trader": trader,
        "chat_id": msg.chat.id,
        "id": msg.id,
        "date": msg.date.astimezone(timezone.utc).isoformat(timespec="seconds"),
        "text": (msg.text or msg.caption or "").strip(),
        "has_photo": bool(msg.photo),
        "photo": None,
        "_msg": msg,
    }


async def _fetch(app, chat_id: int, trader: str) -> list[dict]:
    out = []
    async for msg in app.get_chat_history(chat_id, limit=HISTORY_LIMIT):
        if msg.service or msg.empty:
            continue
        out.append(_to_dict(msg, trader))
    return out


async def _save_photo(app, post: dict) -> Path | None:
    if not post["has_photo"]:
        return None
    dest = MEDIA_DIR / f"{post['chat_id']}_{post['id']}.jpg"
    try:
        await app.download_media(post["_msg"], file_name=str(dest))
        return dest
    except Exception as e:  # media download is best-effort; the text still lands
        log.warning("photo download failed %s/%s: %s", post["chat_id"], post["id"], e)
        return None


async def poll_once(app, traders: list[dict], state: dict) -> tuple[int, int]:
    handled = failed = 0
    for t in traders:
        key = str(t["chat_id"])
        try:
            msgs = await _fetch(app, int(t["chat_id"]), t["name"])
        except Exception as e:
            log.error("fetch failed for %s: %s", t["name"], e)
            failed += 1
            continue
        first_sight = key not in state
        for post in select_new(msgs, state.get(key), BACKFILL):
            photo = await _save_photo(app, post)
            record = {k: v for k, v in post.items() if k != "_msg"}
            record["photo"] = photo.name if photo else None
            append_post(record)
            if not first_sight:
                # classify runs `claude -p` (blocking, 10s+); keep it off the
                # event loop or Telegram drops the connection mid-burst
                await asyncio.to_thread(notify, t["name"], record, photo)
            state[key] = post["id"]
            handled += 1
        if first_sight and key not in state:
            state[key] = max((m["id"] for m in msgs), default=0)
        save_state(state)
    return handled, failed


async def run_loop() -> None:
    traders = load_traders()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MEDIA_DIR.mkdir(exist_ok=True)
    state = load_state()
    async with _client() as app:
        log.info("watching %d traders: %s", len(traders), ", ".join(t["name"] for t in traders))
        dead = 0
        while True:
            n, failed = await poll_once(app, traders, state)
            if n:
                log.info("stored %d new posts", n)
            dead = dead + 1 if failed * 2 >= len(traders) else 0
            if dead >= MAX_DEAD_POLLS:
                log.error("connection dead for %d polls, exiting for a restart", dead)
                sys.exit(1)
            await asyncio.sleep(POLL_SECS)


async def list_chats() -> None:
    from pyrogram.enums import ChatType
    async with _client() as app:
        async for d in app.get_dialogs():
            c = d.chat
            if c.type in (ChatType.CHANNEL, ChatType.SUPERGROUP, ChatType.GROUP):
                print(f"{c.id}\t{c.type.name.lower()}\t{c.title}")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines include the bot token
    if len(sys.argv) > 1 and sys.argv[1] == "list-chats":
        asyncio.run(list_chats())
    else:
        asyncio.run(run_loop())
