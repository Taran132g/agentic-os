#!/usr/bin/env python3.11
"""
Backtest the council debate: replay past trader calls through the persona council AS OF the
call time and check whether its agreement would have picked better trades.

No look-ahead: personas see only posts before the call, track records only count calls graded
14+ days earlier, weights are trust priors (not outcome-based council weights). No news (it
can't be replayed point-in-time). Compared against:
  take-all, simple weighted vote of recent calls (no LLM), and the Dr. Profit persona alone.

  python3.11 -m trader_watch.backtest_debate [n_calls] [--resume]
  --resume keeps rows from the last run that heard at least one voice and re-runs the rest
  (e.g. after a Claude usage limit cut the run short: every persona call returns nothing).
"""

import json
import random
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from trader_watch import debate as db
from trader_watch.brief import DATA_DIR, TRADERS_FILE
from trader_watch.council import GRADED_FILE, PRIORITY_TRADER, load_posts

RESULT_FILE = DATA_DIR / "debate_backtest.json"
AGREE = 0.2          # council agrees with the call when consensus x direction >= this
MIN_AGE = timedelta(days=14)
VOTE_DAYS = 10
SEED = 7


def sample(calls: list[dict], n: int, now: datetime) -> list[dict]:
    ok = [c for c in calls if c.get("r") is not None and c.get("outcome") in ("target", "stop", "timeout")
          and now - db._dt(c["date"]) >= MIN_AGE and now - db._dt(c["date"]) <= timedelta(days=110)]
    by = defaultdict(list)
    for c in ok:
        by[c["trader"]].append(c)
    rng = random.Random(SEED)
    for v in by.values():
        rng.shuffle(v)
    picked, i = [], 0
    while len(picked) < n and any(i < len(v) for v in by.values()):   # round-robin across traders
        for v in by.values():
            if i < len(v) and len(picked) < n:
                picked.append(v[i])
        i += 1
    return picked


def vote(call: dict, calls: list[dict], w: dict) -> float:
    """Weighted vote of OTHER calls on the same asset in the prior 10 days (the pre-LLM method)."""
    t0 = db._dt(call["date"])
    rows = [c for c in calls if c is not call and db.news.base(c.get("asset", "")) == db.news.base(call["asset"])
            and t0 - timedelta(days=VOTE_DAYS) <= db._dt(c["date"]) < t0]
    by = defaultdict(list)
    for c in rows:
        by[c["trader"]].append(1 if c["side"] == "long" else -1)
    total = sum(w.get(t, 0) for t in by)
    return sum(w.get(t, 0) * sum(v) / len(v) for t, v in by.items()) / total if total else 0.0


def summarize(rows: list[dict], key: str) -> dict:
    took = [r["r"] for r in rows if r[key] >= AGREE]
    skipped = [r["r"] for r in rows if r[key] <= -AGREE]
    return {"took": len(took), "took_avg_r": round(statistics.mean(took), 3) if took else None,
            "took_win": round(sum(x > 0 for x in took) / len(took), 3) if took else None,
            "skipped": len(skipped), "skipped_avg_r": round(statistics.mean(skipped), 3) if skipped else None}


def _key(row: dict) -> tuple:
    return (row["trader"], row["asset"], row["side"], row["date"])


def main(n: int, resume: bool = False) -> dict:
    now = datetime.now(timezone.utc)
    posts, calls = load_posts(), db._jsonl(GRADED_FILE)
    w = db.weights(json.loads(TRADERS_FILE.read_text()), None)
    kept = {}
    if resume and RESULT_FILE.exists():
        prev = json.loads(RESULT_FILE.read_text())
        now = datetime.fromisoformat(prev["run_at"])          # same sample as the interrupted run
        kept = {_key(r): r for r in prev["rows"] if r["voices"] > 0}
    rows = []
    for call in sample(calls, n, now):
        if _key(call) in kept:
            rows.append(kept[_key(call)])
            continue
        sign = 1 if call["side"] == "long" else -1
        q = (f"{call['trader']} just called {call['side'].upper()} {call['asset']} at "
             f"{call.get('graded_entry')} (stop {call.get('stop') or 'not given'}). Should Taran take it?")
        res = db.run(call["asset"], q, as_of=db._dt(call["date"]) + timedelta(minutes=1), with_news=False,
                     with_judge=False, use_council_weights=False, posts=posts, calls=calls)
        dr = next((v for v in res["voices"] if v["trader"] == PRIORITY_TRADER), None)
        dr_agree = (sign * {"long": 1, "short": -1}.get(dr["stance"], 0) * dr["conviction"]) if dr and dr["has_history"] else 0.0
        rows.append({"trader": call["trader"], "asset": call["asset"], "side": call["side"], "date": call["date"],
                     "r": call["r"], "council": round(res["consensus"] * sign, 3), "vote": round(vote(call, calls, w) * sign, 3),
                     "dr_profit": round(dr_agree, 3), "voices": sum(v["has_history"] for v in res["voices"])})
        print(f"{call['date'][:10]} {call['trader'][:14]:14} {call['side']:5} {call['asset']:6} r {call['r']:+.2f} | "
              f"council {rows[-1]['council']:+.2f} vote {rows[-1]['vote']:+.2f} dr {rows[-1]['dr_profit']:+.2f}", flush=True)
    out = {"run_at": now.isoformat(timespec="seconds"), "n": len(rows), "agree_threshold": AGREE,
           "take_all": {"n": len(rows), "avg_r": round(statistics.mean(r["r"] for r in rows), 3),
                        "win": round(sum(r["r"] > 0 for r in rows) / len(rows), 3)},
           "council": summarize(rows, "council"), "weighted_vote": summarize(rows, "vote"),
           "dr_profit_persona": summarize(rows, "dr_profit"), "rows": rows}
    RESULT_FILE.write_text(json.dumps(out, indent=1))
    return out


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    res = main(int(args[0]) if args else 20, resume="--resume" in sys.argv)
    print(json.dumps({k: v for k, v in res.items() if k != "rows"}, indent=1))
