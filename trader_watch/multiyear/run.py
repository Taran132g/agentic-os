"""
Multi-year follow-the-traders backtest.

  python3.11 -m trader_watch.multiyear.corpus    # posts (Matter's Arena excluded)
  python3.11 -m trader_watch.multiyear.extract   # posts -> calls (claude -p, cached)
  python3.11 -m trader_watch.multiyear.run       # simulate -> fit on last 12m -> trade older years

Windows (by call date):
  TRAIN  last 12 months                    weights + call filter are fit here, then frozen
  OOS_A  2024-12-27 -> TRAIN start         Dr. Profit, Titan, Gauls, Cash
  OOS_B  2021-12-23 -> 2024-12-27          Dr. Profit only (the others' channels start 2024-12-27)
  FWD    fit on OOS_A, trade TRAIN         the realistic direction: past -> future
"""

import json
import logging
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pandas as pd

from trader_watch.calls import dedupe
from trader_watch.multiyear import model as M
from trader_watch.multiyear import portfolio as P
from trader_watch.multiyear.candles import Bars, kind, normalize, resolution_for
from trader_watch.multiyear.corpus import EXCLUDED_TRADERS, OUT_DIR
from trader_watch.multiyear.extract import EVENTS_FILE
from trader_watch.multiyear.simulate import BASE, PLAYBOOKS, Playbook, simulate

TRADES_FILE = OUT_DIR / "trades.jsonl"
RESULTS_FILE = OUT_DIR / "results.json"
COUNCIL_FILE = OUT_DIR.parent / "council.json"

NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
TRAIN_START = NOW - timedelta(days=365)
OOS_A_START = datetime(2024, 12, 27, tzinfo=timezone.utc)
OOS_B_START = datetime(2021, 12, 23, tzinfo=timezone.utc)
WINDOWS = {"TRAIN": (TRAIN_START, NOW), "OOS_A": (OOS_A_START, TRAIN_START), "OOS_B": (OOS_B_START, OOS_A_START)}

MIN_CONFIDENCE = 0.5
CONSENSUS_WINDOW = timedelta(hours=72)
BTC_TREND_DAYS = 50
RISK_LEVELS = (0.01, 0.02)

log = logging.getLogger("multiyear.run")


# ── prepare calls ─────────────────────────────────────────────────────────

def load_events() -> tuple[list[dict], list[dict]]:
    ev = [json.loads(l) for l in EVENTS_FILE.read_text().splitlines() if l.strip()]
    ev = [e for e in ev if e["trader"] not in EXCLUDED_TRADERS]
    opens = [e for e in ev if e["type"] == "open" and (e.get("confidence") or 0) >= MIN_CONFIDENCE
             and kind(e["asset"]) != "none"]
    closes = [e for e in ev if e["type"] == "close"]
    return dedupe(opens), closes


def consensus_counts(opens: list[dict]) -> list[int]:
    """How many OTHER traders called the same asset + side in the 72h before this call."""
    by = defaultdict(list)
    for e in opens:
        by[(normalize(e["asset"]), e["side"])].append(e)
    counts = []
    for e in opens:
        t = datetime.fromisoformat(e["date"])
        others = {o["trader"] for o in by[(normalize(e["asset"]), e["side"])]
                  if o["trader"] != e["trader"] and timedelta(0) < t - datetime.fromisoformat(o["date"]) <= CONSENSUS_WINDOW}
        counts.append(len(others))
    return counts


def btc_trend(btc: pd.DataFrame, at: str) -> bool | None:
    hist = btc[btc.index < pd.Timestamp(at)]["Close"]
    if len(hist) < 24 * BTC_TREND_DAYS:
        return None
    return bool(hist.iloc[-1] > hist.iloc[-24 * BTC_TREND_DAYS:].mean())


# ── simulate ──────────────────────────────────────────────────────────────

def asset_spans(opens: list[dict]) -> dict[str, tuple[datetime, datetime]]:
    """Fetch range per asset: 20 days before its first call (stop sizing) to 70 days after its last."""
    span: dict[str, list[datetime]] = {}
    for e in opens:
        t = datetime.fromisoformat(e["date"])
        lo_hi = span.setdefault(normalize(e["asset"]), [t, t])
        lo_hi[0], lo_hi[1] = min(lo_hi[0], t), max(lo_hi[1], t)
    out = {a: (lo - timedelta(days=20), min(hi + timedelta(days=70), NOW)) for a, (lo, hi) in span.items()}
    out.pop("BTC", None)    # BTC also drives the trend feature and buy-and-hold: full range
    return out


def warm_cache(opens: list[dict], bars: Bars) -> None:
    first = {}
    for e in opens:
        when = datetime.fromisoformat(e["date"])
        first.setdefault((normalize(e["asset"]), resolution_for(e["asset"], when)), (e["asset"], when))
    with ThreadPoolExecutor(8) as ex:     # misses are cached too, so reruns are offline
        list(ex.map(lambda aw: bars.get(*aw), first.values()))


def simulate_all(opens: list[dict], closes: list[dict], bars: Bars, pb: Playbook = BASE) -> list[dict]:
    closes_by = defaultdict(list)
    for c in closes:
        closes_by[(c["trader"], normalize(c["asset"]))].append(c)
    btc, _ = bars.get("BTC", NOW)
    out = []
    for e, n_cons in zip(opens, consensus_counts(opens)):
        df, res = bars.get(e["asset"], datetime.fromisoformat(e["date"]))
        mine = [c for c in closes_by[(e["trader"], normalize(e["asset"]))] if c.get("side") in (None, e["side"])]
        r = simulate(e, df, res, mine, pb).as_dict()
        out.append({**e, **r, "norm_asset": normalize(e["asset"]), "kind": kind(e["asset"]),
                    "consensus": n_cons, "trader_targets": bool(e.get("targets")),
                    "btc_up": btc_trend(btc, r["fill_time"]) if r["fill_time"] and btc is not None else None})
    return out


# ── strategies ────────────────────────────────────────────────────────────

def in_window(trades: list[dict], w: tuple[datetime, datetime]) -> list[dict]:
    lo, hi = (x.isoformat() for x in w)
    return [t for t in trades if lo <= t["date"] < hi and t["status"] == "filled"]


def council_prior() -> dict[str, float]:
    """The live Trader Council weights (Dr. Profit 30% floor), Matter's Arena removed."""
    try:
        rows = json.loads(COUNCIL_FILE.read_text())["traders"]
    except (OSError, KeyError, json.JSONDecodeError) as e:
        log.warning("council.json unreadable (%s); prior strategy skipped", e)
        return {}
    w = {r["name"]: r["weight"] for r in rows if r["name"] not in EXCLUDED_TRADERS}
    return {k: v * len(w) / sum(w.values()) for k, v in w.items()}


def strategies(model: M.Model, trades: list[dict]) -> dict:
    preds = dict(zip((id(t) for t in trades), model.predict(trades)))
    prior = council_prior()
    out = {
        "copy_everyone": lambda t: 1.0,
        "weights_only": lambda t: model.mult.get(t["trader"], 0.0),
        "full_model": lambda t: model.mult.get(t["trader"], 0.0) if preds[id(t)] > 0 else 0.0,
    }
    if prior:
        out["council_prior"] = lambda t: prior.get(t["trader"], 0.0)
    for name in sorted({t["trader"] for t in trades}):
        out[f"solo:{name}"] = (lambda n: lambda t: 1.0 if t["trader"] == n else 0.0)(name)
    return out


def btc_hold(btc: pd.DataFrame, w: tuple[datetime, datetime]) -> dict:
    s = btc[(btc.index >= pd.Timestamp(w[0])) & (btc.index < pd.Timestamp(w[1]))]["Close"]
    daily = s.resample("1D").last().dropna()
    eq = P.START_CASH * daily / daily.iloc[0]
    return {"final": round(float(eq.iloc[-1]), 2), "return_pct": round(float(eq.iloc[-1] / P.START_CASH - 1) * 100, 1),
            "max_dd_pct": round(P.max_drawdown(list(eq.values)) * 100, 1),
            "curve": [[d.strftime("%Y-%m-%d"), round(float(v), 2)] for d, v in eq.items()]}


def evaluate(model: M.Model, trades: list[dict], btc: pd.DataFrame, w) -> dict:
    res = {}
    for name, fn in strategies(model, trades).items():
        res[name] = {f"risk_{int(r * 100)}pct": P.run(trades, fn, r) for r in RISK_LEVELS}
    res["btc_buy_hold"] = btc_hold(btc, w)
    return res


def per_year(trades: list[dict]) -> dict:
    by = defaultdict(list)
    for t in trades:
        if t["status"] == "filled":
            by[(t["trader"], t["date"][:4])].append(t["r_net"])
    return {f"{k[0]} {k[1]}": {"n": len(v), "avg_r": round(sum(v) / len(v), 3),
                               "win": round(sum(r > 0 for r in v) / len(v), 3)} for k, v in sorted(by.items())}


def model_card(m: M.Model) -> dict:
    return {"alpha": m.alpha, "traders": m.table, "multipliers": m.mult, "filter_coefs": m.explain()}


def _brief(r: dict) -> dict:
    keep = ("final", "return_pct", "max_dd_pct", "trades", "avg_r", "win_rate")
    return {k: r.get(k) for k in keep}


def sensitivity(opens: list[dict], closes: list[dict], bars: Bars) -> dict:
    """Does the conclusion survive different follower rules? Same fit-on-12m -> trade-older protocol."""
    out = {}
    for pb in PLAYBOOKS:
        split = {k: in_window(simulate_all(opens, closes, bars, pb), w) for k, w in WINDOWS.items()}
        row = {"traders": {k: M.trader_table(v) for k, v in split.items() if v}}
        try:
            m = M.fit(split["TRAIN"])
        except ValueError as e:
            out[pb.name] = {**row, "error": str(e)}
            continue
        row["multipliers"] = m.mult
        for wname in ("TRAIN", "OOS_A", "OOS_B"):
            strat = strategies(m, split[wname])
            row[wname] = {s: _brief(P.run(split[wname], strat[s])) for s in ("copy_everyone", "weights_only", "full_model")}
        out[pb.name] = row
        log.info("playbook %s done", pb.name)
    return out


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    opens, closes = load_events()
    log.info("%d calls, %d manual closes", len(opens), len(closes))
    bars = Bars(OOS_B_START - timedelta(days=60), NOW, spans=asset_spans(opens))
    warm_cache(opens, bars)
    trades = simulate_all(opens, closes, bars)
    TRADES_FILE.write_text("".join(json.dumps(t, ensure_ascii=False, default=str) + "\n" for t in trades))
    btc, _ = bars.get("BTC", NOW)

    status = defaultdict(int)
    for t in trades:
        status[t["status"]] += 1
    split = {k: in_window(trades, w) for k, w in WINDOWS.items()}

    trained = M.fit(split["TRAIN"])
    results = {
        "generated_at": NOW.isoformat(), "windows": {k: [w[0].isoformat(), w[1].isoformat()] for k, w in WINDOWS.items()},
        "calls": len(trades), "status": dict(status), "per_year": per_year(trades),
        "model_trained_on_last_12m": model_card(trained),
        "TRAIN (in-sample)": evaluate(trained, split["TRAIN"], btc, WINDOWS["TRAIN"]),
        "OOS_A (2025)": evaluate(trained, split["OOS_A"], btc, WINDOWS["OOS_A"]),
        "OOS_B (2022-2024, Dr. Profit)": evaluate(trained, split["OOS_B"], btc, WINDOWS["OOS_B"]),
    }
    fwd = M.fit(split["OOS_A"])
    results["model_trained_on_2025"] = model_card(fwd)
    results["FWD (fit 2025 -> trade last 12m)"] = evaluate(fwd, split["TRAIN"], btc, WINDOWS["TRAIN"])
    results["window_traders"] = {k: M.trader_table(v) for k, v in split.items() if v}
    results["sensitivity"] = sensitivity(opens, closes, bars)
    RESULTS_FILE.write_text(json.dumps(results, indent=1, ensure_ascii=False, default=str))
    print_summary(results)


def print_summary(results: dict) -> None:
    for section, body in results.items():
        if not isinstance(body, dict) or "copy_everyone" not in body:
            continue
        print(f"\n== {section}")
        for strat, r in body.items():
            r1 = r.get("risk_1pct", r)
            print(f"  {strat:28s} ${r1['final']:>10,.0f}  {r1['return_pct']:>8}%  dd {r1['max_dd_pct']:>6}%"
                  f"  n={r1.get('trades', '-')}  avgR={r1.get('avg_r', '-')}  win={r1.get('win_rate', '-')}")


if __name__ == "__main__":
    main()
