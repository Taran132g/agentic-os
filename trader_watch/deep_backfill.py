#!/usr/bin/env python3
"""
Full-history pull for the multi-year trader backtest (runs on Oracle).

Unlike backfill.py (120d, overwrites history.jsonl), this walks each channel back
to its first post and writes data/trader_watch/history_full.jsonl. Text and
captions only; photo posts are flagged so chart-only callers can be spotted.

Stop trader-watch first: both use the same Pyrogram session file.

  python -m trader_watch.deep_backfill [--years N] [--exclude "Matter's Arena"]
  python -m trader_watch.deep_backfill --chat "<chat_id>=Dr. Profit (VIP)" --out history_drp_old.jsonl
"""

import asyncio
import json
import sys
from datetime import datetime, timedelta, timezone

from trader_watch.watcher import DATA_DIR, _client, load_traders

OUT_FILE = DATA_DIR / "history_full.jsonl"
DEFAULT_YEARS = 6


async def pull(years: int, exclude: set[str], chats: list[dict], out_file=OUT_FILE) -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(days=365 * years)
    traders = chats or [t for t in load_traders() if t["name"] not in exclude]
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = out_file.with_suffix(".tmp")
    async with _client() as app:
        with tmp.open("w") as out:
            for t in traders:
                n, oldest = 0, None
                async for m in app.get_chat_history(int(t["chat_id"])):
                    when = m.date.astimezone(timezone.utc)
                    if when < cutoff:
                        break
                    text = (m.text or m.caption or "").strip()
                    if m.service or not (text or m.photo):
                        continue
                    out.write(json.dumps({
                        "trader": t["name"], "chat_id": m.chat.id, "id": m.id,
                        "date": when.isoformat(timespec="seconds"), "text": text,
                        "has_photo": bool(m.photo), "reply_to": m.reply_to_message_id,
                    }, ensure_ascii=False) + "\n")
                    n, oldest = n + 1, when
                print(f"{t['name']}: {n} posts, oldest {oldest}", flush=True)
    tmp.replace(out_file)


if __name__ == "__main__":
    args = sys.argv[1:]
    yrs = int(args[args.index("--years") + 1]) if "--years" in args else DEFAULT_YEARS
    excl = {args[i + 1] for i, a in enumerate(args) if a == "--exclude"}
    # --chat "<id>=<trader name>" pulls channels outside traders.json (e.g. a trader's old channel)
    extra = [dict(zip(("chat_id", "name"), args[i + 1].split("=", 1))) for i, a in enumerate(args) if a == "--chat"]
    out = DATA_DIR / args[args.index("--out") + 1] if "--out" in args else OUT_FILE
    asyncio.run(pull(yrs, excl, extra, out))
