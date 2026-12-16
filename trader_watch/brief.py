#!/usr/bin/env python3.11
"""
Daily trader brief (runs on the Mac, launchd 08:00).

  1. rsync the posts Oracle collected (posts.jsonl + chart photos)
  2. take every post since the last brief
  3. claude -p (Taran's subscription) updates a per-trader ledger
     (open positions, bias, key levels) and writes the brief against
     Taran's live Yubit book (~/pais-batcave/snapshot.json)
  4. send to the PAIS Telegram bot + write to the vault

State (ledger + last brief time) only advances after a successful send,
so a failed run is retried in full next time.

  python3.11 -m trader_watch.brief            # normal run
  python3.11 -m trader_watch.brief --dry-run  # print, don't send/save
"""

import json
import logging
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DATA_DIR = ROOT / "data" / "trader_watch"
POSTS_FILE = DATA_DIR / "posts.jsonl"
MEDIA_DIR = DATA_DIR / "media"
BRIEF_STATE = DATA_DIR / "brief_state.json"
# Live Yubit book, published by ~/pais-batcave (the only real trading floor;
# ~/agentic_os/trades.json is a frozen July tracker, don't use it).
SNAPSHOT_FILE = Path.home() / "pais-batcave" / "snapshot.json"
RECENT_CLOSED = 15
TRADERS_FILE = Path(__file__).resolve().parent / "traders.json"
COUNCIL_FILE = DATA_DIR / "council.json"   # written by trader_watch.council

ORACLE = "ubuntu@129.159.182.210"
SSH_KEY = Path.home() / ".ssh" / "oracle_pais.key"
ORACLE_DATA = "/home/ubuntu/agentic-os/data/trader_watch/"
VAULT_DIR = (Path.home() / "Library/Mobile Documents/iCloud~md~obsidian/Documents"
             / "Digital Brain/Money & Markets/Trader Briefs")

FIRST_RUN_LOOKBACK = timedelta(hours=72)
MAX_PHOTOS = 12              # charts handed to claude per brief
MAX_POST_CHARS = 2500
CLAUDE_MODEL = os.environ.get("TRADER_BRIEF_MODEL", "opus")
CLAUDE_TIMEOUT = 900
TG_LIMIT = 4000

log = logging.getLogger("trader_brief")


# ── pure helpers (unit-tested) ──────────────────────────────────────────────

def posts_since(lines: list[str], since: datetime) -> list[dict]:
    seen, out = set(), []
    for line in lines:
        try:
            p = json.loads(line)
        except json.JSONDecodeError:
            continue
        key = (p.get("chat_id"), p.get("id"))
        if key in seen or datetime.fromisoformat(p["date"]) <= since:
            continue
        seen.add(key)
        out.append(p)
    return sorted(out, key=lambda p: p["date"])


def summarize_positions(snapshot: dict) -> list[str]:
    """One line per open Yubit position (futures + CFD) from the batcave snapshot."""
    lines = []
    for p in snapshot.get("roi", {}).get("positions", []):
        lev = f"{p['leverage']:g}x" if p.get("leverage") else p.get("account", "")
        lines.append(f"- {p['symbol']} {p['side'].upper()} ({p.get('asset_class', '?')}, {lev}): "
                     f"qty {p['qty']:g} @ {p['entry']:,.2f}, mark {p.get('mark') or 0:,.2f}, "
                     f"uPnL ${p.get('upnl') or 0:,.2f}, stop {p.get('sl') or 'NONE'}, tp {p.get('tp') or 'none'}")
    return lines


def summarize_recent_closed(snapshot: dict, n: int = RECENT_CLOSED) -> list[str]:
    trades = sorted(snapshot.get("fund", {}).get("closed_trades", []),
                    key=lambda t: t.get("closed_at") or "", reverse=True)[:n]
    return [f"- {t.get('closed_at', '')[:10]} {t['symbol']} {t['side']} {t.get('entry')} -> "
            f"{t.get('exit')}: ${t.get('net_pnl', 0):+.2f}" for t in trades]


def render_posts(posts: list[dict]) -> str:
    blocks = []
    for p in posts:
        photo = f"\n[chart: {MEDIA_DIR / p['photo']}]" if p.get("photo") else ""
        blocks.append(f"### {p['trader']} · {p['date']}\n{p['text'][:MAX_POST_CHARS]}{photo}")
    return "\n\n".join(blocks)


def parse_output(raw: str) -> tuple[dict, str]:
    ledger = re.search(r"<ledger>(.*?)</ledger>", raw, re.S)
    brief = re.search(r"<brief>(.*?)</brief>", raw, re.S)
    if not (ledger and brief):
        raise ValueError("claude output missing <ledger> or <brief>")
    return json.loads(ledger.group(1).strip()), brief.group(1).strip()


def split_text(text: str, limit: int = TG_LIMIT) -> list[str]:
    """Split on paragraph boundaries where possible."""
    chunks, cur = [], ""
    for para in text.split("\n\n"):
        if len(para) > limit:
            if cur:
                chunks.append(cur)
            chunks.extend(para[i:i + limit] for i in range(0, len(para) - limit, limit))
            cur = para[(len(para) - 1) // limit * limit:]
        elif cur and len(cur) + len(para) + 2 > limit:
            chunks.append(cur)
            cur = para
        else:
            cur = f"{cur}\n\n{para}" if cur else para
    if cur:
        chunks.append(cur)
    return chunks


# ── prompt ─────────────────────────────────────────────────────────────────

PROMPT = """You are Taran's trading analyst. He follows {n} traders on Telegram and \
mirrors their ideas with his own money. Today is {today}.

TRADERS (weight = how much Taran trusts each one; weight them accordingly \
when they conflict, and lead each section with the highest-weight trader): {names}

PREVIOUS LEDGER (what each trader was holding / thinking as of the last brief):
{ledger}

TARAN'S OPEN POSITIONS (live Yubit book, read {snap_time}):
{positions}

HIS STYLE: one-day swing trader (median hold ~27h), long ~84% of the time, \
median 10x leverage. Makes money in crypto, loses in single stocks; also \
trades gold, oil and the S&P 500 CFD. Recent closes:
{recent}

NEW POSTS SINCE THE LAST BRIEF ({count} posts, oldest first). Lines marked \
[chart: path] are chart screenshots; open them with the Read tool, they often \
carry the actual levels:

{posts}

TASK
1. Update the ledger. For each trader: open positions (asset, side, entry, stop, \
targets, size/% if stated), positions they closed or trimmed since last time, \
overall bias per market (BTC, ETH, alts, stocks/indices, macro), key levels, \
and a one-line "latest thinking". Carry forward anything not contradicted. \
Only record what they actually said; never invent entries or levels.
2. Write the brief. Plain text for Telegram: no markdown tables, no # headers. \
Short lines, emoji section markers OK. Sections:
   🆕 WHAT'S NEW: per trader, 1–3 lines on what changed (skip anyone silent).
   🧭 CONSENSUS vs SPLIT: where they agree, where they disagree, by market.
   📌 YOUR POSITIONS: for EACH of Taran's positions: hold / add / trim / \
tighten stop / close, with the reason tied to which trader(s) said what. Flag \
any position the traders have turned against.
   👀 WATCH TODAY: levels or events that would change the plan.
   Keep the whole brief under ~350 words. Be direct and opinionated. When the \
traders conflict or say little, say so; don't manufacture conviction.

OUTPUT exactly this, nothing else:
<ledger>
{{"<trader name>": {{"open_positions": [...], "closed_recently": [...], \
"bias": {{...}}, "key_levels": [...], "latest_thinking": "...", "last_post": "<iso date>"}}}}
</ledger>
<brief>
...
</brief>
"""


def describe_weights(roster: list[dict], council: dict | None) -> str:
    """Council weights (graded track record) when available, else the raw trust priors."""
    if not council:
        return ", ".join(f"{t['name']} (weight {t.get('weight', 1)})" for t in roster)
    return ", ".join(
        f"{r['name']} (weight {r['weight']:.0%}; {r['graded']} graded calls, "
        f"expectancy {r['expectancy']:+.2f}R, style match {r['match']:.0%})"
        for r in council["traders"])


def load_council() -> dict | None:
    try:
        return json.loads(COUNCIL_FILE.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return None


# ── io ─────────────────────────────────────────────────────────────────────

def sync_from_oracle() -> None:
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(
        ["rsync", "-az", "--exclude", "watch_state.json", "-e", f"ssh -i {SSH_KEY} -o ConnectTimeout=20",
         f"{ORACLE}:{ORACLE_DATA}", f"{DATA_DIR}/"],
        capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        raise RuntimeError(f"rsync from Oracle failed: {r.stderr.strip()}")


def load_brief_state() -> dict:
    try:
        return json.loads(BRIEF_STATE.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return {"last_brief": None, "ledger": {}}


def save_brief_state(state: dict) -> None:
    tmp = BRIEF_STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, ensure_ascii=False))
    tmp.replace(BRIEF_STATE)


def run_claude(prompt: str) -> str:
    # .env carries ANTHROPIC_API_KEY for other PAIS jobs; drop it so the CLI
    # uses Taran's claude.ai subscription login instead of billing the API key.
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    r = subprocess.run(
        ["claude", "-p", "--model", CLAUDE_MODEL, "--allowedTools", "Read",
         "--add-dir", str(MEDIA_DIR)],
        input=prompt, capture_output=True, text=True, timeout=CLAUDE_TIMEOUT, cwd=ROOT, env=env)
    if r.returncode != 0:
        raise RuntimeError(f"claude -p failed ({r.returncode}): {r.stderr.strip()[:500]}")
    return r.stdout


def send_telegram(text: str) -> None:
    token, chat = os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"]
    with httpx.Client(timeout=30) as c:
        for chunk in split_text(text):
            c.post(f"https://api.telegram.org/bot{token}/sendMessage",
                   data={"chat_id": chat, "text": chunk,
                         "disable_web_page_preview": "true"}).raise_for_status()


def write_vault(day: str, brief: str, ledger: dict, n_posts: int) -> None:
    VAULT_DIR.mkdir(parents=True, exist_ok=True)
    note = (f"---\ntags: [trading, trader-brief]\ndate: {day}\nposts: {n_posts}\n---\n"
            f"# Trader Brief: {day}\n\n{brief}\n\n## Ledger\n\n```json\n"
            f"{json.dumps(ledger, indent=1, ensure_ascii=False)}\n```\n")
    (VAULT_DIR / f"{day}.md").write_text(note)


# ── main ───────────────────────────────────────────────────────────────────

def main(dry_run: bool = False) -> int:
    sync_from_oracle()
    state = load_brief_state()
    now = datetime.now(timezone.utc)
    since = (datetime.fromisoformat(state["last_brief"]) if state["last_brief"]
             else now - FIRST_RUN_LOOKBACK)
    lines = POSTS_FILE.read_text().splitlines() if POSTS_FILE.exists() else []
    posts = posts_since(lines, since)
    roster = json.loads(TRADERS_FILE.read_text())
    traders = [t["name"] for t in roster]
    council = load_council()
    weighted = describe_weights(roster, council)
    day = datetime.now().strftime("%Y-%m-%d")

    if not posts:
        msg = f"📰 Trader brief {day}: no new posts from {', '.join(traders)} since the last brief. Plan unchanged."
        log.info(msg)
        if not dry_run:
            send_telegram(msg)
            # don't advance last_brief: posts the watcher stores late (after an
            # outage) carry their original dates and would be skipped forever
        return 0

    with_photo = [p for p in posts if p.get("photo")]
    keep_photos = {id(p) for p in with_photo[-MAX_PHOTOS:]}
    for p in with_photo:
        if id(p) not in keep_photos:
            p["photo"] = None

    snapshot = json.loads(SNAPSHOT_FILE.read_text())
    prompt = PROMPT.format(
        n=len(traders), names=weighted, today=day,
        ledger=json.dumps(state["ledger"], indent=1, ensure_ascii=False) or "{}",
        positions="\n".join(summarize_positions(snapshot)) or "(flat, no open positions)",
        snap_time=snapshot.get("generated_at", "?")[:16],
        recent="\n".join(summarize_recent_closed(snapshot)) or "(none)",
        count=len(posts), posts=render_posts(posts))
    ledger, brief = parse_output(run_claude(prompt))
    text = f"📰 TRADER BRIEF {day} ({len(posts)} new posts)\n\n{brief}"
    if council:
        from trader_watch.council import format_board
        text += "\n\n" + format_board(council)

    if dry_run:
        print(text)
        return 0
    send_telegram(text)
    write_vault(day, brief, ledger, len(posts))
    save_brief_state({"last_brief": now.isoformat(), "ledger": ledger,
                      "last_brief_text": brief, "last_brief_posts": len(posts)})
    log.info("brief sent: %d posts", len(posts))
    return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines include the bot token
    try:
        sys.exit(main(dry_run="--dry-run" in sys.argv))
    except Exception as e:
        log.exception("brief failed")
        try:
            send_telegram(f"⚠️ Trader brief failed: {e}")
        except Exception:
            log.exception("could not report failure to Telegram")
        sys.exit(1)
