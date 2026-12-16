"""
Signal classifier (runs on Oracle inside the watcher, one call per new post).

Decides whether a trader's post is something Taran can act on:
  new_trade        a fresh entry idea (asset + direction, ideally entry/stop/targets)
  position_update  touches one of Taran's open Yubit positions or a trade he took from a signal
                   (trader exits, trims, moves a stop, flips bias, says the level broke...)
  none             commentary, promos, recaps → stays silent

Only new_trade / position_update are stored in signals.jsonl and sent to Telegram.
Uses Claude Haiku via the pais-cave OAuth login (Taran's subscription; Oracle has no API key).
"""

import json
import logging
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SIGNALS_FILE = ROOT / "data" / "trader_watch" / "signals.jsonl"
CAVE = Path.home() / "pais-cave"
SNAPSHOT = CAVE / "data" / "snapshot.json"        # published by the Mac: roi.positions + council ranking
TAKEN = CAVE / "data" / "taken_trades.json"        # written by the site's "Take trade" button
CLASSIFY_MODEL = os.environ.get("SIGNAL_MODEL", "haiku")
CLASSIFY_TIMEOUT = 120
MAX_POST_CHARS = 3000

log = logging.getLogger("trader_watch.signals")

PROMPT = """You screen Telegram posts from trader "{trader}" for Taran, who trades on Yubit.

TARAN'S OPEN POSITIONS:
{positions}

TRADES TARAN TOOK FROM EARLIER SIGNALS (still followed):
{taken}

POST ({date}):
{text}

Classify the post. Output ONE JSON object, nothing else:
{{"kind": "new_trade" | "position_update" | "none",
  "asset": "<ticker like BTC, ETH, SOL, XAU, CL, SP500, COIN or null>",
  "side": "long" | "short" | null,
  "entry": <number or null>, "entry_high": <number or null if not a range>,
  "stop": <number or null>, "targets": [<numbers>],
  "affects": [<Taran's position symbols this post concerns, e.g. "BTCUSDT">],
  "action": "open" | "add" | "trim" | "close" | "move_stop" | "flip" | "warning" | null,
  "summary": "<one plain sentence, max 200 chars, what the trader said and what it means for Taran>"}}

Rules:
- new_trade = the trader is opening or recommending a NEW position with a direction.
- position_update = the post changes the picture for one of Taran's open positions or taken trades
  (same asset): the trader closes/trims, moves a stop, hits a target, flips bias, or warns a level broke.
  A new_trade on an asset Taran already holds is still new_trade, but list it in "affects".
- none = commentary, education, promos, results recaps with nothing to act on, or other assets with no new call.
- Never invent prices that aren't in the post.
"""


def _env() -> dict:
    """claude -p needs the OAuth token kept in ~/pais-cave/.env; never bill an API key."""
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    try:
        for line in (CAVE / ".env").read_text().splitlines():
            if line.startswith("CLAUDE_CODE_OAUTH_TOKEN="):
                env["CLAUDE_CODE_OAUTH_TOKEN"] = line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return env


def _load(path: Path, default):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return default


def context() -> dict:
    snap = _load(SNAPSHOT, {})
    weights = {r["name"]: r.get("weight") for r in (snap.get("council") or {}).get("ranking", [])}
    return {"positions": (snap.get("roi") or {}).get("positions") or [], "weights": weights,
            "taken": [t for t in _load(TAKEN, []) if t.get("status", "open") == "open"]}


def _fmt_positions(positions: list[dict]) -> str:
    return "\n".join(f"- {p['symbol']} {p['side']} qty {p['qty']} @ {p['entry']} (stop {p.get('sl') or 'none'})"
                     for p in positions) or "(none)"


def _fmt_taken(taken: list[dict]) -> str:
    return "\n".join(f"- {t.get('asset')} {t.get('side')} from {t.get('trader')} @ {t.get('entry')}"
                     for t in taken) or "(none)"


def parse(raw: str) -> dict | None:
    m = re.search(r"\{.*\}", raw, re.S)
    if not m:
        return None
    try:
        out = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    return out if out.get("kind") in ("new_trade", "position_update", "none") else None


def classify(post: dict, ctx: dict) -> dict | None:
    if not post.get("text"):
        return None          # chart-only post: nothing to read
    prompt = PROMPT.format(trader=post["trader"], positions=_fmt_positions(ctx["positions"]),
                           taken=_fmt_taken(ctx["taken"]), date=post["date"], text=post["text"][:MAX_POST_CHARS])
    try:
        r = subprocess.run(["claude", "-p", "--model", CLASSIFY_MODEL], input=prompt, capture_output=True,
                           text=True, timeout=CLASSIFY_TIMEOUT, env=_env(), cwd="/tmp")
    except subprocess.TimeoutExpired:
        log.error("classify timed out for %s/%s", post["chat_id"], post["id"])
        return None
    if r.returncode != 0:
        log.error("classify failed (%s): %s", r.returncode, (r.stderr or r.stdout)[:300])
        return None
    return parse(r.stdout)


def make_signal(post: dict, verdict: dict, weight: float | None) -> dict:
    return {"id": f"{post['chat_id']}_{post['id']}", "trader": post["trader"], "weight": weight,
            "date": post["date"], "photo": post.get("photo"), "text": post["text"][:MAX_POST_CHARS],
            **{k: verdict.get(k) for k in ("kind", "asset", "side", "entry", "entry_high", "stop", "targets",
                                           "affects", "action", "summary")}}


def save(signal: dict) -> None:
    with SIGNALS_FILE.open("a") as f:
        f.write(json.dumps(signal, ensure_ascii=False) + "\n")


def _n(v) -> str:
    return f"{v:,.4g}" if isinstance(v, (int, float)) else "—"


def telegram_text(s: dict) -> str:
    w = f" · weight {s['weight']:.0%}" if s.get("weight") else ""
    if s["kind"] == "new_trade":
        entry = _n(s.get("entry")) + (f"–{_n(s['entry_high'])}" if s.get("entry_high") else "")
        targets = " / ".join(_n(t) for t in (s.get("targets") or [])) or "—"
        head = (f"🎯 NEW TRADE · {s['trader']}{w}\n{s.get('asset')} {str(s.get('side') or '').upper()} · "
                f"entry {entry} · stop {_n(s.get('stop'))} · targets {targets}")
        if s.get("affects"):
            head += f"\n(You already hold {', '.join(s['affects'])}.)"
    else:
        head = (f"⚠️ YOUR {', '.join(s.get('affects') or [s.get('asset') or '?'])} · {s['trader']}{w}\n"
                f"Action: {s.get('action') or 'update'}")
    return f"{head}\n\n{s.get('summary') or ''}\n\n👉 Take it / log it: trade.getpais.company → Council → Signals"
