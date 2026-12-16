import json
from datetime import datetime, timezone

import pytest

from trader_watch.brief import (parse_output, posts_since, split_text, summarize_positions,
                                 summarize_recent_closed)
from trader_watch.watcher import format_forward, load_traders, select_new


def _m(i):
    return {"id": i}


def test_select_new_first_sight_returns_last_backfill_oldest_first():
    assert [m["id"] for m in select_new([_m(5), _m(3), _m(4)], None, 2)] == [4, 5]


def test_select_new_returns_only_newer_than_last_id():
    assert [m["id"] for m in select_new([_m(9), _m(7), _m(8)], 7, 25)] == [8, 9]


def test_select_new_zero_backfill_stores_nothing_on_first_sight():
    assert select_new([_m(1)], None, 0) == []


def test_load_traders_skips_incomplete_and_rejects_empty(tmp_path):
    p = tmp_path / "t.json"
    p.write_text(json.dumps([{"name": "A", "chat_id": -100}, {"name": "B"}]))
    assert [t["name"] for t in load_traders(p)] == ["A"]
    p.write_text("[]")
    with pytest.raises(ValueError):
        load_traders(p)


def test_format_forward_marks_media_only_posts():
    out = format_forward("Dr. Profit", {"date": "2026-11-04T13:05:00+00:00", "text": ""})
    assert out.startswith("📡 Dr. Profit · 13:05 UTC") and "media" in out


def test_posts_since_filters_dedupes_and_sorts():
    since = datetime(2026, 11, 4, tzinfo=timezone.utc)
    rows = [
        {"chat_id": 1, "id": 2, "date": "2026-11-04T10:00:00+00:00"},
        {"chat_id": 1, "id": 1, "date": "2026-11-04T09:00:00+00:00"},
        {"chat_id": 1, "id": 2, "date": "2026-11-04T10:00:00+00:00"},
        {"chat_id": 1, "id": 0, "date": "2026-11-03T09:00:00+00:00"},
    ]
    lines = [json.dumps(r) for r in rows] + ["not json"]
    assert [p["id"] for p in posts_since(lines, since)] == [1, 2]


def test_summarize_positions_reads_live_yubit_book_and_flags_missing_stop():
    snap = {"roi": {"positions": [
        {"symbol": "CLUSDT", "side": "long", "qty": 9.6, "entry": 104.16, "mark": 88.56,
         "upnl": -149.76, "sl": None, "leverage": 10.0, "asset_class": "commodity"},
        {"symbol": "XAUUSD.s", "side": "long", "qty": 0.01, "entry": 4063.36, "mark": 4060.41,
         "upnl": -2.95, "sl": 3912.71, "leverage": None, "account": "cfd"},
    ]}}
    lines = summarize_positions(snap)
    assert "CLUSDT LONG (commodity, 10x)" in lines[0] and "stop NONE" in lines[0]
    assert "(None, cfd)" not in lines[1] and "stop 3912.71" in lines[1]


def test_summarize_recent_closed_newest_first():
    snap = {"fund": {"closed_trades": [
        {"symbol": "A", "side": "long", "closed_at": "2026-11-01T00:00", "net_pnl": 1},
        {"symbol": "B", "side": "long", "closed_at": "2026-11-04T00:00", "net_pnl": -2},
    ]}}
    assert summarize_recent_closed(snap)[0].startswith("- 2026-11-04 B")


def test_parse_output_extracts_ledger_and_brief():
    ledger, brief = parse_output('x <ledger>{"A": {}}</ledger>\n<brief>\nhold BTC\n</brief>')
    assert ledger == {"A": {}} and brief == "hold BTC"


def test_parse_output_raises_when_tags_missing():
    with pytest.raises(ValueError):
        parse_output("no tags here")


def test_split_text_respects_limit_and_keeps_content():
    text = "\n\n".join(["a" * 30] * 5 + ["b" * 120])
    chunks = split_text(text, limit=50)
    assert all(len(c) <= 50 for c in chunks)
    assert "".join(chunks).replace("\n", "") == text.replace("\n", "")


# ── council ────────────────────────────────────────────────────────────────

import pandas as pd

from trader_watch.brief import describe_weights
from trader_watch.council import compute_weights, grade_call, parse_jsonl, style_match, yf_symbol


def _bars(rows):
    idx = pd.date_range("2026-10-01T00:00:00Z", periods=len(rows), freq="h")
    return pd.DataFrame(rows, columns=["Open", "High", "Low", "Close"], index=idx)


def _call(**kw):
    base = {"date": "2026-10-01T00:00:00+00:00", "side": "long", "entry": 100, "stop": 90, "targets": [120]}
    return {**base, **kw}


def test_grade_call_target_hit_returns_reward_multiple():
    g = grade_call(_call(), _bars([[100, 105, 95, 104], [104, 121, 101, 119]]))
    assert g["outcome"] == "target" and g["r"] == 2.0


def test_grade_call_stop_wins_when_bar_hits_both():
    g = grade_call(_call(), _bars([[100, 125, 85, 100]]))
    assert g["outcome"] == "stop" and g["r"] == -1.0


def test_grade_call_short_and_missing_stop():
    short = grade_call(_call(side="short", stop=110, targets=[80]), _bars([[100, 101, 79, 80]]))
    assert short["outcome"] == "target" and short["r"] == 2.0
    assert grade_call(_call(stop=None), _bars([[100, 101, 99, 100]]))["outcome"] == "no_stop"  # no history


def test_grade_call_without_stop_uses_volatility_stop():
    rows = [[100, 102, 98, 100]] * (24 * 5) + [[100, 101, 91, 92]]   # 4-wide days, then a drop through 92
    bars = _bars(rows)
    call = _call(stop=None, targets=[], date=bars.index[24 * 5].isoformat())
    g = grade_call(call, bars)
    assert g["implied_stop"] and g["outcome"] == "stop" and g["r"] == -1.0


def test_compute_weights_keeps_prior_when_sample_too_small():
    rows = [{"name": "Dr. Profit (VIP)", "prior": 3, "shrunk": 0, "match": 0, "graded": 0, "calls": 0},
            {"name": "B", "prior": 1, "shrunk": 0, "match": 0, "graded": 0, "calls": 0}]
    w = {r["name"]: r["weight"] for r in compute_weights(rows)}
    assert w == {"Dr. Profit (VIP)": 0.75, "B": 0.25}


def test_grade_call_market_entry_uses_first_open():
    g = grade_call(_call(entry=None, stop=95, targets=[110]), _bars([[100, 111, 99, 110]]))
    assert g["graded_entry"] == 100 and g["r"] == 2.0


def test_yf_symbol_maps_aliases_crypto_and_stocks():
    assert yf_symbol("BTCUSDT") == "BTC-USD"
    assert yf_symbol("XAU") == "GC=F" and yf_symbol("SPX") == "^GSPC"
    assert yf_symbol("NVDA") == "NVDA"


def test_compute_weights_enforces_priority_floor_and_sums_to_one():
    rows = [{"name": "Dr. Profit (VIP)", "prior": 1, "shrunk": -0.1, "match": 0.3},
            {"name": "B", "prior": 1, "shrunk": 0.8, "match": 0.9},
            {"name": "C", "prior": 1, "shrunk": 0.5, "match": 0.9}]
    w = {r["name"]: r["weight"] for r in compute_weights(rows)}
    assert w["Dr. Profit (VIP)"] == 0.30
    assert abs(sum(w.values()) - 1) < 0.01 and w["B"] > w["C"]


def test_style_match_rewards_same_markets_and_horizon():
    me = {"mix": {"crypto": 1.0}, "median_hold_h": 48, "long_ratio": 1.0}
    same = [{"asset": "BTC", "side": "long", "horizon": "swing"}]
    other = [{"asset": "NVDA", "side": "short", "horizon": "position"}]
    assert style_match(same, me) > 0.9 > style_match(other, me)


def test_parse_jsonl_skips_noise():
    assert parse_jsonl('here you go\n{"a": 1},\nnot json {\n{"b": 2}') == [{"a": 1}, {"b": 2}]


def test_describe_weights_prefers_council():
    roster = [{"name": "A", "weight": 3}]
    assert describe_weights(roster, None) == "A (weight 3)"
    council = {"traders": [{"name": "A", "weight": 0.4, "graded": 10, "expectancy": 0.5, "match": 0.8}]}
    assert "weight 40%" in describe_weights(roster, council)


# ── signals ────────────────────────────────────────────────────────────────

from trader_watch import signals as sig


def test_signal_parse_accepts_json_inside_noise_and_rejects_unknown_kind():
    assert sig.parse('Sure:\n{"kind": "new_trade", "asset": "BTC"}\n')["asset"] == "BTC"
    assert sig.parse('{"kind": "maybe"}') is None and sig.parse("no json") is None


def test_signal_telegram_text_for_new_trade_and_update():
    post = {"chat_id": -1, "id": 7, "trader": "Dr. Profit (VIP)", "date": "2026-11-06T01:00:00+00:00", "text": "Long BTC"}
    new = sig.make_signal(post, {"kind": "new_trade", "asset": "BTC", "side": "long", "entry": 76000, "stop": 74500,
                                 "targets": [80000], "affects": ["BTCUSDT"], "summary": "Buy BTC here."}, 0.3)
    txt = sig.telegram_text(new)
    assert new["id"] == "-1_7" and "NEW TRADE" in txt and "weight 30%" in txt and "already hold BTCUSDT" in txt
    upd = sig.make_signal(post, {"kind": "position_update", "asset": "BTC", "affects": ["BTCUSDT"],
                                 "action": "close", "summary": "He closed."}, None)
    assert sig.telegram_text(upd).startswith("⚠️ YOUR BTCUSDT") and "Action: close" in sig.telegram_text(upd)


def test_classify_skips_chart_only_posts():
    assert sig.classify({"text": "", "trader": "x", "date": "", "chat_id": 1, "id": 1}, {}) is None


def test_my_r_uses_traders_implied_stop_scale():
    from trader_watch.council import my_r
    bars = _bars([[100, 102, 98, 100]] * (24 * 5))      # 4-wide days → risk = 8
    t = {"opened_at": bars.index[-1].isoformat(), "side": "long", "entry": 100, "exit": 104}
    assert my_r(t, bars) == 0.5
    assert my_r({**t, "side": "short"}, bars) == -0.5


# ── debate ─────────────────────────────────────────────────────────────────

from trader_watch import debate as db


def test_mentions_matches_ticker_and_name_not_substrings():
    assert db.mentions("Bitcoin reclaimed level 2", "BTC") and db.mentions("$BTC long", "BTCUSDT")
    assert not db.mentions("BTCDOM is weird", "BTC") and db.mentions("crude oil bid", "CLUSDT")


def test_record_only_counts_calls_old_enough_to_be_known():
    from datetime import datetime, timezone
    calls = [{"trader": "A", "asset": "BTC", "r": 1.0, "date": "2026-10-01T00:00:00+00:00"},
             {"trader": "A", "asset": "BTC", "r": -1.0, "date": "2026-11-01T00:00:00+00:00"}]
    rec = db.record(calls, "A", "BTC", datetime(2026, 11, 5, tzinfo=timezone.utc))
    assert rec["n_same"] == 1 and "+1.00R" in rec["same_asset"]


def test_weights_from_priors_keep_dr_profit_floor():
    w = db.weights([{"name": "Dr. Profit (VIP)", "weight": 1}] + [{"name": str(i), "weight": 1} for i in range(6)], None)
    assert w["Dr. Profit (VIP)"] == 0.30 and abs(sum(w.values()) - 1) < 1e-9


def test_consensus_ignores_voices_without_history():
    voices = [{"weight": 0.5, "stance": "long", "conviction": 0.8, "has_history": True},
              {"weight": 0.3, "stance": "short", "conviction": 0.4, "has_history": True},
              {"weight": 0.2, "stance": "short", "conviction": 1.0, "has_history": False}]
    score, agree = db.consensus(voices)
    assert score == round((0.4 - 0.12) / 0.8, 3) and 0 < agree < 1
    assert db.consensus([]) == (0.0, 0.0)
