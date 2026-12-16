import json
from datetime import datetime, timezone

import pytest

from trader_watch.assets import kind, normalize, yf_symbol
from trader_watch.x import compose, drafts, poster, scorecard
from trader_watch.x.__main__ import build

NOW = datetime(2026, 11, 20, 13, 0, tzinfo=timezone.utc)   # a Friday


def _graded(**kw):
    base = {"id": "-100_1", "trader_label": "Dr. Profit", "norm_asset": "BTC", "side": "long",
            "date": "2026-11-12T10:00:00+00:00", "status": "filled", "fill": 91200.0, "stop_used": 88900.0,
            "implied_stop": False, "targets": [94800.0], "fill_time": "2026-11-12T11:00:00+00:00",
            "exit_time": "2026-11-19T09:00:00+00:00", "exit_reason": "target", "r_gross": 1.57,
            "r_net": 1.5, "stop_pct": 0.0252, "public": False}
    return {**base, **kw}


# ── assets ──

def test_normalize_handles_exchange_spellings():
    assert [normalize(a) for a in ("BTCUSDT", "btc-perp", "XAUUSD.s", "$nvda", "1000PEPE")] == \
        ["BTC", "BTC", "XAU", "NVDA", "PEPE"]


def test_stock_market_trader_reads_unknown_tickers_as_stocks():
    assert kind("ZIM") == "crypto" and kind("ZIM", "stocks") == "stock"
    assert yf_symbol("ZIM", "stocks") == "ZIM" and yf_symbol("XAU", "stocks") == "GC=F"
    assert kind("TOTAL3", "stocks") == "none"


# ── compose ──

def test_closed_call_tweet_has_result_levels_and_fits():
    text = compose.closed_call(_graded())
    assert text.startswith("✅ Dr. Profit · $BTC long · +1.5R (+3.8%)")
    assert "Entry 91,200 · Stop 88,900 · Targets 94,800" in text
    assert "target hit Nov 19 (7d)" in text and compose.weighted_len(text) <= 280


def test_losing_call_and_missing_stop_are_labelled():
    text = compose.closed_call(_graded(r_net=-1.03, r_gross=-1.0, exit_reason="stop", implied_stop=True))
    assert text.startswith("❌") and "Stop 88,900 (none given)" in text and "stopped out" in text


def test_weighted_length_counts_cjk_and_emoji_double():
    assert compose.weighted_len("abc") == 3 and compose.weighted_len("美元") == 4 and compose.weighted_len("✅") == 2


def test_optional_footer_dropped_when_it_would_overflow():
    assert compose.fit(["x" * 270], optional=[compose.FOOTER]) == "x" * 270
    with pytest.raises(ValueError):
        compose.fit(["x" * 281])


def test_scoreboard_ranks_and_fits():
    rows = [{"label": "美元", "total_r": 4.2, "n": 5, "win": 0.6}, {"label": "Gauls", "total_r": -5.2, "n": 12, "win": 0.25}]
    text = compose.scoreboard(rows, 30)
    assert "1. 美元: +4.2R (5 calls, 60% wins)" in text and "2. Gauls: -5.2R" in text


# ── build: what may be tweeted ──

def test_paid_channel_open_call_is_never_tweeted():
    open_call = _graded(exit_reason="open", date="2026-11-20T08:00:00+00:00")
    assert build([open_call], NOW) == []


def test_public_channel_open_call_is_tweeted_live():
    live = _graded(exit_reason="open", public=True, date="2026-11-20T08:00:00+00:00", entry=140, stop=132,
                   targets=[150], norm_asset="NVDA")
    out = build([live], NOW)
    assert [d["kind"] for d in out] == ["new_call"] and "$NVDA long" in out[0]["text"]


def test_old_closes_become_backlog_not_posts():
    old = _graded(exit_time="2026-11-01T09:00:00+00:00", fill_time="2026-10-28T09:00:00+00:00")
    assert build([old], NOW)[0]["status"] == "backlog"
    assert build([_graded()], NOW)[0]["status"] == "new"


def test_scoreboard_only_on_sundays():
    sunday = datetime(2026, 11, 22, 13, 0, tzinfo=timezone.utc)
    assert any(d["kind"] == "scoreboard" for d in build([_graded()], sunday))
    assert not any(d["kind"] == "scoreboard" for d in build([_graded()], NOW))


# ── drafts ──

def test_drafts_are_deduplicated_and_marked(tmp_path):
    f = tmp_path / "d.jsonl"
    d = drafts.draft("closed:1", "closed_call", "hi")
    assert drafts.add([d], f) == [d] and drafts.add([d], f) == []
    drafts.mark("closed:1", f, status="posted", tweet_id="99")
    assert drafts.load(f)["closed:1"]["tweet_id"] == "99"


# ── scorecard ──

def test_load_calls_skips_untweetable_traders_and_non_calls(tmp_path):
    traders = tmp_path / "t.json"
    traders.write_text(json.dumps([{"name": "Dad's Trader", "chat_id": 1, "market": "stocks", "public": True},
                                   {"name": "Matter's Arena", "chat_id": 2, "tweet": False}]))
    sig = tmp_path / "s.jsonl"
    rows = [{"id": "a", "trader": "Dad's Trader", "kind": "new_trade", "asset": "ZIM", "side": "long", "date": "x"},
            {"id": "b", "trader": "Matter's Arena", "kind": "new_trade", "asset": "BTC", "side": "long", "date": "x"},
            {"id": "c", "trader": "Dad's Trader", "kind": "position_update", "asset": "ZIM", "side": "long", "date": "x"}]
    sig.write_text("".join(json.dumps(r) + "\n" for r in rows))
    calls = scorecard.load_calls(scorecard.load_traders(traders), sig)
    assert [c["id"] for c in calls] == ["a"]
    assert calls[0]["market"] == "stocks" and calls[0]["public"] is True and calls[0]["entry_type"] == "market"


# ── poster ──

def test_oauth_signature_matches_x_docs_example():
    """The worked example from X's 'Creating a signature' docs."""
    creds = {"X_API_KEY": "xvz1evFS4wEEPTGEFPHBog", "X_API_SECRET": "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
             "X_ACCESS_TOKEN": "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb",
             "X_ACCESS_SECRET": "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE"}
    header = poster.oauth_header(
        "POST", "https://api.twitter.com/1.1/statuses/update.json", creds,
        extra_params={"status": "Hello Ladies + Gentlemen, a signed OAuth request!", "include_entities": "true"},
        nonce="kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", timestamp="1318622958")
    assert 'oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"' in header


def test_autopost_needs_all_keys_and_the_flag(monkeypatch):
    for k in poster.KEYS:
        monkeypatch.setenv(k, "v")
    monkeypatch.delenv("X_AUTOPOST", raising=False)
    assert poster.autopost_enabled() is False
    monkeypatch.setenv("X_AUTOPOST", "1")
    assert poster.autopost_enabled() is True
    monkeypatch.delenv("X_ACCESS_SECRET")
    assert poster.autopost_enabled() is False


def test_reposted_call_is_one_trade():
    from trader_watch.calls import dedupe
    a = {"trader": "Nero", "asset": "BTC", "side": "long", "entry": 64200, "date": "2026-11-18T10:00:00+00:00"}
    b = {**a, "date": "2026-11-18T10:20:00+00:00"}
    c = {**a, "entry": 60000, "date": "2026-11-18T11:00:00+00:00"}
    assert dedupe([a, b, c]) == [a, c]
