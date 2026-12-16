#!/usr/bin/env python3
"""
One-off deep history pull for the trader council (runs on Oracle).

Stop trader-watch first: both use the same Pyrogram session file.
Writes text-only posts (no media, avoids FLOOD_WAIT) to data/trader_watch/history.jsonl.

  python -m trader_watch.backfill [days] [--start-bot @username]
"""

import asyncio
import json
import sys
from datetime import datetime, timedelta, timezone

from trader_watch.watcher import DATA_DIR, _client, load_traders

HISTORY_FILE = DATA_DIR / "history.jsonl"
DEFAULT_DAYS = 120


async def pull(days: int, start_bot: str | None) -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    traders = load_traders()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    async with _client() as app:
        if start_bot:
            await app.send_message(start_bot, "/start")
            print(f"sent /start to {start_bot}")
        with HISTORY_FILE.open("w") as out:
            for t in traders:
                n = 0
                async for m in app.get_chat_history(int(t["chat_id"])):
                    if m.date.astimezone(timezone.utc) < cutoff:
                        break
                    text = (m.text or m.caption or "").strip()
                    if m.service or not text:
                        continue
                    out.write(json.dumps({
                        "trader": t["name"], "chat_id": m.chat.id, "id": m.id,
                        "date": m.date.astimezone(timezone.utc).isoformat(timespec="seconds"),
                        "text": text,
                        "reply_to": m.reply_to_message_id,
                    }, ensure_ascii=False) + "\n")
                    n += 1
                print(f"{t['name']}: {n} posts")


if __name__ == "__main__":
    args = sys.argv[1:]
    bot = args[args.index("--start-bot") + 1] if "--start-bot" in args else None
    days = next((int(a) for a in args if a.isdigit()), DEFAULT_DAYS)
    asyncio.run(pull(days, bot))
