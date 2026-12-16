import pandas as pd
import pytest

from trader_watch.multiyear.simulate import ROUND_TRIP_COST, simulate


def _bars(rows, start="2025-01-01T00:00:00+00:00", freq="1h"):
    """rows = [(open, high, low, close)], with 30 flat warm-up days so the ADR stop can be computed."""
    warm_idx = pd.date_range(end=pd.Timestamp(start) - pd.Timedelta(hours=1), periods=24 * 30, freq="1h")
    warm = pd.DataFrame({"Open": 100.0, "High": 101.0, "Low": 99.0, "Close": 100.0}, index=warm_idx)
    idx = pd.date_range(start=start, periods=len(rows), freq=freq)
    live = pd.DataFrame(rows, columns=["Open", "High", "Low", "Close"], index=idx, dtype=float)
    return pd.concat([warm, live])


CALL_T = "2024-12-31T23:30:00+00:00"   # posted mid-bar: entry must be the NEXT bar's open


def _call(**kw):
    return {"date": CALL_T, "side": "long", "entry_type": "market", "entry": None, "stop": 95,
            "targets": [110], "horizon": "swing", **kw}


def test_market_long_hits_target_and_charges_costs():
    r = simulate(_call(), _bars([(100, 105, 99, 104), (104, 111, 103, 110)]), "1h")
    assert r.status == "filled" and r.fill == 100 and r.exit_reason == "target"
    assert r.r_gross == pytest.approx(2.0)
    assert r.r_net == pytest.approx(2.0 - ROUND_TRIP_COST * 100 / 5, abs=1e-3)


def test_stop_is_checked_before_target_in_the_same_bar():
    r = simulate(_call(), _bars([(100, 101, 99, 100), (100, 111, 94, 100)]), "1h")
    assert r.exit_reason == "stop" and r.r_gross == pytest.approx(-1.0)


def test_gap_through_stop_fills_at_the_worse_open():
    r = simulate(_call(), _bars([(100, 101, 99, 100), (90, 91, 89, 90)]), "1h")
    assert r.r_gross == pytest.approx(-2.0)


def test_limit_not_reached_inside_window_is_no_fill():
    rows = [(100, 101, 99, 100)] * 80
    r = simulate(_call(entry_type="limit", entry=97), _bars(rows), "1h")
    assert r.status == "no_fill"


def test_limit_far_from_market_is_bad_price():
    r = simulate(_call(entry_type="limit", entry=10), _bars([(100, 101, 99, 100)]), "1h")
    assert r.status == "bad_price"


def test_breakeven_after_first_target():
    call = _call(targets=[105, 120])
    rows = [(100, 101, 99, 100), (100, 106, 100, 104), (104, 104, 99, 99)]
    r = simulate(call, _bars(rows), "1h")
    assert r.exit_reason == "breakeven"
    assert r.r_gross == pytest.approx(0.5 * 1.0 + 0.5 * 0.0)


def test_missing_stop_uses_two_daily_ranges_and_default_3r_target():
    r = simulate(_call(stop=None, targets=[]), _bars([(100, 101, 99, 100)] * 5), "1h")
    assert r.implied_stop is True and r.stop_used == pytest.approx(100 - 2 * 2.0)
    assert r.targets_used == (pytest.approx(112.0),)


def test_short_side_math():
    call = _call(side="short", stop=105, targets=[90])
    r = simulate(call, _bars([(100, 101, 99, 100), (100, 100, 89, 90)]), "1h")
    assert r.exit_reason == "target" and r.r_gross == pytest.approx(2.0)


def test_manual_close_exits_at_next_bar_open():
    rows = [(100, 101, 99, 100), (100, 103, 99, 102), (102, 103, 101, 102)]
    closes = [{"date": "2025-01-01T01:30:00+00:00"}]
    r = simulate(_call(), _bars(rows), "1h", closes)
    assert r.exit_reason == "manual" and r.r_gross == pytest.approx(2 / 5)


def test_no_bars_after_post_is_no_data():
    assert simulate(_call(date="2030-01-01T00:00:00+00:00"), _bars([(100, 101, 99, 100)]), "1h").status == "no_data"


def test_written_stops_only_playbook_skips_calls_without_a_stop():
    from trader_watch.multiyear.simulate import Playbook
    pb = Playbook("w", written_stops_only=True)
    assert simulate(_call(stop=None), _bars([(100, 101, 99, 100)] * 3), "1h", pb=pb).status == "no_stop"
    assert simulate(_call(), _bars([(100, 101, 99, 100)] * 3), "1h", pb=pb).status == "filled"


def test_no_breakeven_playbook_keeps_the_original_stop():
    from trader_watch.multiyear.simulate import Playbook
    rows = [(100, 101, 99, 100), (100, 106, 100, 104), (104, 104, 99, 99)]
    r = simulate(_call(targets=[105, 120]), _bars(rows), "1h", pb=Playbook("nb", breakeven=False))
    assert r.exit_reason == "open" and r.r_gross == pytest.approx(0.5 * 1.0 + 0.5 * (99 - 100) / 5)


def test_bars_cache_is_not_reused_for_a_wider_span(tmp_path, monkeypatch):
    from datetime import datetime, timezone
    from trader_watch.multiyear import candles

    calls = []

    def fake_fetch(asset, lo, hi, res, market=None):
        calls.append((lo, hi))
        idx = pd.date_range(lo, hi, freq="1D", tz="UTC")
        return pd.DataFrame({"Open": 1.0, "High": 1.0, "Low": 1.0, "Close": 1.0}, index=idx)

    monkeypatch.setattr(candles, "_fetch", fake_fetch)
    U = lambda *a: datetime(*a, tzinfo=timezone.utc)
    narrow = candles.Bars(U(2022, 1, 1), U(2026, 1, 1), tmp_path, {"ETH": (U(2022, 1, 1), U(2022, 6, 1))})
    narrow.get("ETH", U(2022, 3, 1))
    wide = candles.Bars(U(2022, 1, 1), U(2026, 1, 1), tmp_path, {"ETH": (U(2022, 1, 1), U(2025, 6, 1))})
    df, _ = wide.get("ETH", U(2025, 3, 1))
    assert len(calls) == 2 and df.index[-1] >= pd.Timestamp("2025-05-31", tz="UTC")


def test_hold_spot_playbook_rides_through_the_stop():
    from trader_watch.multiyear.simulate import Playbook
    rows = [(100, 101, 99, 100), (100, 100, 90, 92), (92, 113, 92, 112)]
    r = simulate(_call(spot=True, horizon="position", targets=[112]), _bars(rows), "1h",
                 pb=Playbook("h", spot_hold_days=180))
    assert r.exit_reason == "target" and r.r_gross == pytest.approx(12 / 5)
