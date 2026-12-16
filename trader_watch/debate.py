#!/usr/bin/env python3.11
"""
Council debate: each followed trader "speaks" on one asset through a persona grounded in
their own posts and graded record (retrieval, not fine-tuning), a news agent supplies one
shared fact brief, consensus = weighted stance x conviction (Dr. Profit floor 30%), and a
judge writes the verdict for Taran's book.

Runs on the Mac, only when Taran asks (Claude chat). Result → data/trader_watch/debates/,
shown on trade.getpais.company → Council → Debates after the next publish.

  python3.11 -m trader_watch.debate BTC --side long --question "Hold my 200x long?" [--signal ID]
"""

import argparse
import json
import logging
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from trader_watch import news
from trader_watch.brief import DATA_DIR, SNAPSHOT_FILE, TRADERS_FILE
from trader_watch.council import COUNCIL_FILE, GRADED_FILE, PRIORITY_FLOOR, PRIORITY_TRADER, load_posts

DEBATE_DIR = DATA_DIR / "debates"
PERSONA_MODEL = os.environ.get("DEBATE_PERSONA_MODEL", "haiku")
JUDGE_MODEL = os.environ.get("DEBATE_JUDGE_MODEL", "sonnet")
RELEVANT_DAYS = 60
MAX_RELEVANT_POSTS = 12
MOOD_POSTS = 5
GRADE_LAG = timedelta(days=14)       # a call's outcome is only "known" 14 days after it (backtest: no peeking)
PARALLEL = 4
POST_CHARS = 700

log = logging.getLogger("trader_watch.debate")

PERSONA_PROMPT = """You are role-playing the Telegram trader "{trader}" so Taran can hear how THEY would see this.
Think and talk like them, using ONLY what their history below shows: their markets, timeframe,
how they set stops, their bias. Do not invent opinions they've never shown.

THEIR TRACK RECORD (graded on real prices): {record}
THEIR POSTS ABOUT {asset} (most recent last):
{relevant}

THEIR LATEST POSTS (current mood):
{mood}

{news}

QUESTION: {question}
{position}

Reply with ONE JSON object only:
{{"stance": "long" | "short" | "flat", "conviction": <0.0-1.0>, "entry": <number or null>,
  "stop": <number or null>, "target": <number or null>,
  "reason": "<max 2 sentences, in their voice>",
  "has_history": <true if they have actually traded or discussed {asset} or very similar setups>}}
If they have no real history on {asset}, set has_history false and conviction at most 0.2."""

JUDGE_PROMPT = """You chair Taran's trader council. Weighted consensus is already computed; don't change it.
Asset: {asset}. Question: {question}
{position}
Consensus: {consensus:+.2f} (−1 all-in short … +1 all-in long), agreement {agreement:.0%}.

VOICES (weight · stance · conviction · reason):
{voices}

{news}

Write the verdict for Taran. ONE JSON object only:
{{"action": "<one short imperative line for Taran's position, e.g. 'Hold, stop at 75,600' or 'Close half'>",
  "summary": "<2-3 sentences: what the council thinks and why>",
  "dissent": "<the strongest opposing voice and its argument, or 'none'>",
  "change_mind": "<the price level or event that would flip this view>",
  "conviction": "low" | "medium" | "high"}}"""


# ── data ───────────────────────────────────────────────────────────────────

def _jsonl(path: Path) -> list[dict]:
    out = []
    for line in (path.read_text().splitlines() if path.exists() else []):
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out


def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def mentions(text: str, asset: str) -> bool:
    a = news.base(asset)
    names = [a] + ([news.CRYPTO_NAMES[a]] if a in news.CRYPTO_NAMES else [])
    if a in ("XAU", "GOLD"):
        names += ["gold", "xau"]
    if a in ("CL", "WTI"):
        names += ["oil", "wti", "crude"]
    if a in ("SP500", "SPX"):
        names += ["spx", "s&p", "sp500", "spy"]
    return any(re.search(rf"(?<![A-Za-z]){re.escape(n)}(?![A-Za-z])", text, re.I) for n in names)


def record(calls: list[dict], trader: str, asset: str, as_of: datetime) -> dict:
    known = [c for c in calls if c["trader"] == trader and c.get("r") is not None and _dt(c["date"]) + GRADE_LAG <= as_of]
    same = [c for c in known if news.base(c.get("asset", "")) == news.base(asset)]

    def stats(rows):
        if not rows:
            return "no graded calls"
        win = sum(c["r"] > 0 for c in rows) / len(rows)
        return f"{len(rows)} calls, win {win:.0%}, avg {sum(c['r'] for c in rows) / len(rows):+.2f}R"
    return {"overall": stats(known), "same_asset": stats(same), "n_same": len(same)}


def persona_context(trader: str, asset: str, as_of: datetime, posts: list[dict], calls: list[dict]) -> dict:
    mine = sorted((p for p in posts if p["trader"] == trader and p.get("text") and _dt(p["date"]) < as_of),
                  key=lambda p: p["date"])
    recent = [p for p in mine if _dt(p["date"]) >= as_of - timedelta(days=RELEVANT_DAYS)]
    relevant = [p for p in recent if mentions(p["text"], asset)][-MAX_RELEVANT_POSTS:]
    rec = record(calls, trader, asset, as_of)
    return {"relevant": relevant, "mood": mine[-MOOD_POSTS:], "record": rec,
            "active": bool(relevant) or rec["n_same"] > 0 or trader == PRIORITY_TRADER}


def weights(roster: list[dict], council: dict | None) -> dict:
    """Council weights when given; else trust priors with the Dr. Profit floor (backtest: no outcome leakage)."""
    if council:
        return {r["name"]: r["weight"] for r in council["traders"]}
    total = sum(t.get("weight", 1) for t in roster)
    w = {t["name"]: t.get("weight", 1) / total for t in roster}
    if w.get(PRIORITY_TRADER, 1) < PRIORITY_FLOOR:
        rest = 1 - w[PRIORITY_TRADER]
        w = {n: PRIORITY_FLOOR if n == PRIORITY_TRADER else v / rest * (1 - PRIORITY_FLOOR) for n, v in w.items()}
    return w


def consensus(voices: list[dict]) -> tuple[float, float]:
    """(weighted stance x conviction in −1..1 over voices with history, agreement 0..1)."""
    live = [v for v in voices if v.get("has_history") and v.get("weight")]
    total = sum(v["weight"] for v in live)
    if not total:
        return 0.0, 0.0
    sign = {"long": 1, "short": -1}
    score = sum(v["weight"] * sign.get(v["stance"], 0) * v["conviction"] for v in live) / total
    loud = sum(v["weight"] * v["conviction"] for v in live) / total
    return round(score, 3), round(abs(score) / loud, 3) if loud else 0.0


# ── claude ─────────────────────────────────────────────────────────────────

def _claude(prompt: str, model: str, timeout: int = 240) -> dict | None:
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    try:
        r = subprocess.run(["claude", "-p", "--model", model], input=prompt, capture_output=True, text=True,
                           timeout=timeout, env=env, cwd="/tmp")
    except subprocess.TimeoutExpired:
        return None
    m = re.search(r"\{.*\}", r.stdout or "", re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except json.JSONDecodeError:
        return None


def _fmt_posts(rows: list[dict]) -> str:
    return "\n".join(f"[{p['date'][:10]}] {p['text'][:POST_CHARS]}" for p in rows) or "(none)"


def speak(trader: str, ctx: dict, asset: str, question: str, news_text: str, position: str) -> dict:
    rec = ctx["record"]
    prompt = PERSONA_PROMPT.format(trader=trader, asset=asset, record=f"overall {rec['overall']}; on {asset}: {rec['same_asset']}",
                                   relevant=_fmt_posts(ctx["relevant"]), mood=_fmt_posts(ctx["mood"]),
                                   news=news_text, question=question, position=position)
    out = _claude(prompt, PERSONA_MODEL) or {}
    stance = out.get("stance") if out.get("stance") in ("long", "short", "flat") else "flat"
    try:
        conv = max(0.0, min(1.0, float(out.get("conviction") or 0)))
    except (TypeError, ValueError):
        conv = 0.0
    return {"trader": trader, "stance": stance, "conviction": conv, "entry": out.get("entry"), "stop": out.get("stop"),
            "target": out.get("target"), "reason": out.get("reason") or "(no answer)",
            "has_history": bool(out.get("has_history")) and bool(out), "record": rec}


# ── run ────────────────────────────────────────────────────────────────────

def position_line(asset: str) -> str:
    try:
        positions = json.loads(SNAPSHOT_FILE.read_text())["roi"]["positions"]
    except (OSError, KeyError, json.JSONDecodeError):
        return ""
    mine = [p for p in positions if news.base(p["symbol"]) == news.base(asset)]
    return "TARAN HOLDS: " + "; ".join(f"{p['side']} {p['qty']} @ {p['entry']} (mark {p['mark']}, stop {p.get('sl') or 'NONE'}, "
                                        f"{p.get('leverage') or 'CFD'}x)" for p in mine) if mine else "Taran has no position in it."


def run(asset: str, question: str, side: str | None = None, signal_id: str | None = None,
        as_of: datetime | None = None, with_news: bool = True, with_judge: bool = True,
        use_council_weights: bool = True, posts: list | None = None, calls: list | None = None) -> dict:
    as_of = as_of or datetime.now(timezone.utc)
    posts = posts if posts is not None else load_posts()
    calls = calls if calls is not None else _jsonl(GRADED_FILE)
    roster = json.loads(TRADERS_FILE.read_text())
    council = json.loads(COUNCIL_FILE.read_text()) if use_council_weights and COUNCIL_FILE.exists() else None
    w = weights(roster, council)
    brief = news.brief(asset) if with_news else None
    news_text = news.render(brief) if brief else "(no news in this run)"
    position = position_line(asset) if with_news else ""
    ctxs = {t["name"]: persona_context(t["name"], asset, as_of, posts, calls) for t in roster}
    active = [n for n, c in ctxs.items() if c["active"]]
    with ThreadPoolExecutor(PARALLEL) as ex:
        voices = list(ex.map(lambda n: speak(n, ctxs[n], asset, question, news_text, position), active))
    for v in voices:
        v["weight"] = round(w.get(v["trader"], 0), 3)
    silent = [{"trader": n, "weight": round(w.get(n, 0), 3), "stance": "flat", "conviction": 0.0,
               "reason": f"No posts or calls on {asset} in the last {RELEVANT_DAYS} days.", "has_history": False}
              for n in ctxs if n not in active]
    score, agreement = consensus(voices)
    result = {"id": f"{as_of:%Y%m%d-%H%M}-{news.base(asset)}", "created": as_of.isoformat(timespec="seconds"),
              "asset": news.base(asset), "side": side, "question": question, "signal_id": signal_id,
              "consensus": score, "agreement": agreement, "voices": voices + silent, "news": brief, "position": position}
    if with_judge:
        voice_text = "\n".join(f"- {v['trader']} · {v['weight']:.0%} · {v['stance']} · {v['conviction']:.1f} · {v['reason']}"
                               for v in voices)
        result["verdict"] = _claude(JUDGE_PROMPT.format(asset=asset, question=question, position=position,
                                                        consensus=score, agreement=agreement, voices=voice_text,
                                                        news=news_text), JUDGE_MODEL) or {}
    return result


def save(result: dict) -> Path:
    DEBATE_DIR.mkdir(parents=True, exist_ok=True)
    path = DEBATE_DIR / f"{result['id']}.json"
    path.write_text(json.dumps(result, indent=1, ensure_ascii=False))
    return path


def render(result: dict) -> str:
    v = result.get("verdict") or {}
    lines = [f"COUNCIL DEBATE · {result['asset']} · consensus {result['consensus']:+.2f} · agreement {result['agreement']:.0%}",
             f"Q: {result['question']}", ""]
    for x in sorted(result["voices"], key=lambda x: -x["weight"]):
        if x["has_history"]:
            lines.append(f"{x['trader']} ({x['weight']:.0%}) {x['stance'].upper()} {x['conviction']:.1f}: {x['reason']}")
    if v:
        lines += ["", f"VERDICT ({v.get('conviction')}): {v.get('action')}", v.get("summary", ""),
                  f"Dissent: {v.get('dissent')}", f"Changes the view: {v.get('change_mind')}"]
    return "\n".join(lines)


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    ap = argparse.ArgumentParser()
    ap.add_argument("asset")
    ap.add_argument("--question", default=None)
    ap.add_argument("--side", choices=["long", "short"])
    ap.add_argument("--signal")
    a = ap.parse_args()
    q = a.question or f"What should Taran do with {a.asset.upper()} right now?"
    res = run(a.asset, q, side=a.side, signal_id=a.signal)
    print(render(res))
    print(f"\nsaved {save(res)}")
