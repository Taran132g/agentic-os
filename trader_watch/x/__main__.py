"""
Trader calls -> tweets. Runs daily on Oracle (trader-tweets.timer); safe to rerun any time.

  python -m trader_watch.x              draft new tweets, send them to Telegram (or post, if enabled)
  python -m trader_watch.x --dry-run    print what would be drafted, change nothing

Tweets come from:
  closed calls     every graded call that closed in the last POST_WINDOW (paid or free channel)
  live calls       new signals from traders marked "public": true in traders.json
  scoreboard       Sundays: 30-day leaderboard
"""

import argparse
import logging
from datetime import datetime, timedelta, timezone

import httpx

from trader_watch.x import compose, drafts, poster, scorecard

POST_WINDOW = timedelta(days=3)      # older closes are stored as backlog, never posted late
LIVE_WINDOW = timedelta(hours=24)
BOARD_DAYS = 30
MAX_PER_RUN = 12

log = logging.getLogger("trader_watch.x")


def build(graded: list[dict], now: datetime) -> list[dict]:
    out = []
    for g in graded:
        if scorecard.is_closed(g):
            fresh = now - datetime.fromisoformat(g["exit_time"]) <= POST_WINDOW
            out.append(drafts.draft(f"closed:{g['id']}", "closed_call", compose.closed_call(g),
                                    status="new" if fresh else "backlog"))
        elif g.get("public") and now - datetime.fromisoformat(g["date"]) <= LIVE_WINDOW:
            out.append(drafts.draft(f"live:{g['id']}", "new_call", compose.new_call(g)))
    if now.weekday() == 6:
        rows = scorecard.board(graded, now, BOARD_DAYS)
        if rows:
            week = now.strftime("%G-W%V")
            out.append(drafts.draft(f"board:{week}", "scoreboard", compose.scoreboard(rows, BOARD_DAYS)))
    return out


def deliver(d: dict) -> None:
    """Post it when autopost is on; otherwise hand it to Taran as a ready-to-paste draft."""
    if poster.autopost_enabled():
        try:
            tweet_id = poster.post(d["text"], poster.credentials())
        except httpx.HTTPError as e:
            detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
            log.error("X post failed for %s: %s", d["id"], detail)
            return
        drafts.mark(d["id"], status="posted", tweet_id=tweet_id)
        log.info("posted %s -> %s", d["id"], tweet_id)
        return
    from trader_watch.watcher import forward_to_bot   # loads .env with the bot token
    forward_to_bot(f"📝 TWEET DRAFT · {compose.weighted_len(d['text'])}/280\n\n{d['text']}", None)
    drafts.mark(d["id"], status="sent")


def run(dry_run: bool) -> None:
    now = datetime.now(timezone.utc)
    graded = scorecard.grade(scorecard.load_calls(scorecard.load_traders()), now)
    candidates = build(graded, now)
    if dry_run:
        for d in candidates:
            print(f"--- {d['id']} [{d['status']}]\n{d['text']}\n")
        print(f"{len(graded)} calls graded, {sum(scorecard.is_closed(g) for g in graded)} closed, "
              f"{len(candidates)} tweets ({sum(d['status'] == 'new' for d in candidates)} postable)")
        return
    fresh = drafts.add(candidates)
    pending = sorted((d for d in drafts.load().values() if d["status"] == "new"), key=lambda d: d["created_at"])
    for d in pending[:MAX_PER_RUN]:      # the rest go out on the next run, oldest first
        deliver(d)
    log.info("%d graded, %d new drafts, %d delivered, %d still pending",
             len(graded), len(fresh), min(len(pending), MAX_PER_RUN), max(0, len(pending) - MAX_PER_RUN))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    p = argparse.ArgumentParser(prog="python -m trader_watch.x")
    p.add_argument("--dry-run", action="store_true")
    run(p.parse_args().dry_run)
