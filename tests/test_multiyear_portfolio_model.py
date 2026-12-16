import pytest

from trader_watch.multiyear import model as M
from trader_watch.multiyear import portfolio as P


def _t(fill, exit_, r, stop_pct=0.05, trader="A", **kw):
    return {"fill_time": fill, "exit_time": exit_, "r_net": r, "stop_pct": stop_pct, "trader": trader, **kw}


def test_one_winning_trade_compounds_from_1000():
    out = P.run([_t("2025-01-01T00:00:00+00:00", "2025-01-02T00:00:00+00:00", 2.0)], lambda t: 1.0)
    assert out["final"] == pytest.approx(1000 + 1000 * 0.01 * 2.0)
    assert out["trades"] == 1 and out["win_rate"] == 1.0


def test_multiplier_scales_risk_and_zero_skips():
    trades = [_t("2025-01-01T00:00:00+00:00", "2025-01-02T00:00:00+00:00", -1.0, trader="A"),
              _t("2025-01-01T00:00:00+00:00", "2025-01-02T00:00:00+00:00", -1.0, trader="B")]
    out = P.run(trades, lambda t: 2.0 if t["trader"] == "A" else 0.0)
    assert out["final"] == pytest.approx(1000 - 20) and out["trades"] == 1


def test_open_risk_cap_skips_the_overflow():
    trades = [_t("2025-01-01T00:00:00+00:00", "2025-02-01T00:00:00+00:00", 0.0) for _ in range(30)]
    out = P.run(trades, lambda t: 1.0)          # 1% each, 20% cap -> 20 fit, 10 skipped
    assert out["trades"] == 20 and out["skipped_for_caps"] == 10


def test_trade_stopped_on_its_fill_bar_still_opens_then_closes():
    same = "2025-01-01T00:00:00+00:00"
    out = P.run([_t(same, same, -1.0), _t("2025-01-03T00:00:00+00:00", "2025-01-04T00:00:00+00:00", 0.0)],
                lambda t: 1.0)
    assert out["final"] == pytest.approx(990) and out["trades"] == 2


def test_max_drawdown():
    assert P.max_drawdown([100, 120, 90, 130]) == pytest.approx(-0.25)


def test_trader_multipliers_mean_one_over_edge_traders_and_zero_without_edge():
    trades = ([{"trader": "good", "r_net": r} for r in [1, -1, 2, 1, 1] * 20]
              + [{"trader": "ok", "r_net": r} for r in [1, -1, 1, -1, 1] * 20]
              + [{"trader": "bad", "r_net": r} for r in [-1, -1, 1, -1, 0] * 20])
    mult = M.trader_multipliers(M.trader_table(trades))
    assert mult["bad"] == 0.0
    assert mult["good"] > mult["ok"] > 0
    assert (mult["good"] + mult["ok"]) / 2 == pytest.approx(1.0, abs=0.01) or max(mult.values()) == M.MAX_MULT


def test_shrinkage_pulls_small_samples_toward_zero():
    t = M.trader_table([{"trader": "x", "r_net": 3.0}] * 5)
    assert t["x"]["shrunk_r"] == pytest.approx(3.0 * 5 / (5 + M.SHRINK_K))


def test_fit_learns_a_feature_that_separates_winners(tmp_path):
    base = {"trader": "A", "norm_asset": "BTC", "kind": "crypto", "side": "long", "implied_stop": True,
            "stop_pct": 0.05, "horizon": "swing", "entry_type": "market", "confidence": 0.9}
    train = []
    for i in range(200):
        explicit = i % 2 == 0
        train.append({**base, "implied_stop": not explicit, "r_net": 1.0 if explicit else -1.0,
                      "fill_time": f"2025-01-01T00:00:{i % 60:02d}+00:00"})
    m = M.fit(train)
    win, lose = m.predict([{**base, "implied_stop": False}, {**base, "implied_stop": True}])
    assert win > 0 > lose


def test_equity_is_floored_at_zero_and_trading_stops():
    trades = [_t("2025-01-01T00:00:00+00:00", "2025-01-02T00:00:00+00:00", -150.0, stop_pct=0.5),
              _t("2025-01-03T00:00:00+00:00", "2025-01-04T00:00:00+00:00", 5.0)]
    out = P.run(trades, lambda t: 1.0)
    assert out["final"] == 0.0 and out["ruined"] is True and out["trades"] == 1
