"""
Replay one trader call on real bars the way a follower would actually trade it.

Follower playbook (fixed, identical for every trader so they are comparable):
  entry   market -> open of the first bar AFTER the post (no look-ahead)
          limit  -> resting order at the zone midpoint, filled within FILL_WINDOW or skipped
  stop    the trader's stop if it is on the right side, else 2x average daily range
  exits   equal slices at up to 3 valid targets (none given -> one target at DEFAULT_TARGET_R);
          after the first target the stop moves to breakeven;
          the trader saying "close" exits the rest at the next bar's open;
          time stop per horizon
  fills   stop checked before targets inside a bar (conservative); gaps fill at the open
  costs   ROUND_TRIP_COST of notional (taker fees + slippage), charged in R
"""

from dataclasses import asdict, dataclass
from datetime import timedelta

import pandas as pd

FILL_WINDOW = timedelta(hours=72)
MAX_HOLD = {"scalp": timedelta(days=3), "swing": timedelta(days=14), "position": timedelta(days=60)}
MAX_TARGETS = 3
ROUND_TRIP_COST = 0.0016        # 0.05% taker + 0.03% slippage, each side
MAX_ENTRY_DRIFT = 0.5           # limit >50% from market = wrong ticker / scale -> unusable
MIN_STOP_PCT = 0.001


@dataclass(frozen=True)
class Playbook:
    """The follower's mechanical rules. BASE is the headline; the others test robustness."""
    name: str = "base"
    implied_stop_adr: float = 2.0    # stop when the trader gives none: N x average daily range
    default_target_r: float = 3.0    # growth-optimal fixed R:R from the 2026-07-05 Dr. Profit study
    hold_scale: float = 1.0          # x MAX_HOLD
    breakeven: bool = True           # stop -> entry after the first target
    written_stops_only: bool = False # skip calls without a usable stop from the trader
    spot_hold_days: int = 0          # >0: spot / position calls are held this long with no stop


BASE = Playbook()
PLAYBOOKS = (BASE,
             Playbook("tight", implied_stop_adr=1.0, default_target_r=2.0),
             Playbook("wide", implied_stop_adr=3.0, hold_scale=2.0),
             Playbook("no_breakeven", breakeven=False),
             Playbook("written_stops_only", written_stops_only=True),
             Playbook("hold_spot_180d", spot_hold_days=180))


@dataclass(frozen=True)
class Result:
    status: str                 # filled | no_fill | no_data | bad_price | no_stop
    fill_time: str | None = None
    fill: float | None = None
    stop_used: float | None = None
    implied_stop: bool = False
    stop_pct: float | None = None
    targets_used: tuple = ()
    exit_time: str | None = None
    exit_reason: str | None = None   # stop | target | breakeven | manual | time | open
    r_gross: float | None = None
    r_net: float | None = None
    resolution: str | None = None

    def as_dict(self) -> dict:
        return asdict(self)


def avg_daily_range(bars: pd.DataFrame, before: pd.Timestamp, days: int = 14) -> float | None:
    hist = bars[(bars.index < before) & (bars.index >= before - pd.Timedelta(days=days))]
    if hist.empty:
        return None
    daily = hist.resample("1D").agg({"High": "max", "Low": "min"}).dropna()
    return float((daily["High"] - daily["Low"]).mean()) if len(daily) >= 3 else None


def _limit_price(call: dict) -> float | None:
    lo, hi = call.get("entry"), call.get("entry_high")
    if call.get("entry_type") == "market" or not lo:
        return None
    return (lo + hi) / 2 if hi else float(lo)


def _fill(call: dict, bars: pd.DataFrame, long: bool) -> tuple[pd.Timestamp, float] | str:
    limit = _limit_price(call)
    if limit is None:
        return bars.index[0], float(bars["Open"].iloc[0])
    ref = float(bars["Open"].iloc[0])
    if abs(limit / ref - 1) > MAX_ENTRY_DRIFT:
        return "bad_price"
    window = bars[bars.index < bars.index[0] + FILL_WINDOW]
    for ts, b in window.iterrows():
        touched = b["Low"] <= limit if long else b["High"] >= limit
        if touched:   # a gap through the limit fills at the (better) open
            return ts, (min(b["Open"], limit) if long else max(b["Open"], limit))
    return "no_fill"


def written_stop(call: dict, fill: float, long: bool) -> float | None:
    s = call.get("stop")
    if s and ((long and s < fill) or (not long and s > fill)) and abs(fill - s) / fill >= MIN_STOP_PCT:
        return float(s)
    return None


def _stop(call: dict, fill: float, long: bool, bars: pd.DataFrame, at: pd.Timestamp,
          pb: Playbook) -> tuple[float, bool] | None:
    s = written_stop(call, fill, long)
    if s is not None:
        return s, False
    adr = avg_daily_range(bars, at)
    if not adr:
        return None
    k = pb.implied_stop_adr
    return (fill - k * adr if long else fill + k * adr), True


def _targets(call: dict, fill: float, stop: float, long: bool, pb: Playbook) -> list[float]:
    ts = [float(t) for t in (call.get("targets") or []) if isinstance(t, (int, float))]
    valid = sorted((t for t in ts if (t > fill if long else t < fill)), reverse=not long)
    if valid:
        return valid[:MAX_TARGETS]
    risk = abs(fill - stop)
    return [fill + pb.default_target_r * risk if long else fill - pb.default_target_r * risk]


def _manual_close_time(closes: list[dict], after: pd.Timestamp) -> pd.Timestamp | None:
    times = [pd.Timestamp(c["date"]) for c in closes if pd.Timestamp(c["date"]) > after]
    return min(times) if times else None


def simulate(call: dict, bars: pd.DataFrame | None, resolution: str, closes: list[dict] = (),
             pb: Playbook = BASE) -> Result:
    if bars is None or bars.empty:
        return Result("no_data", resolution=resolution)
    posted = pd.Timestamp(call["date"])
    future = bars[bars.index > posted]        # the bar containing the post already started
    if future.empty:
        return Result("no_data", resolution=resolution)
    long = call["side"] == "long"

    filled = _fill(call, future, long)
    if isinstance(filled, str):
        return Result(filled, resolution=resolution)
    fill_ts, fill = filled
    if pb.written_stops_only and written_stop(call, fill, long) is None:
        return Result("no_stop", resolution=resolution)
    st = _stop(call, fill, long, bars, fill_ts, pb)
    if st is None:
        return Result("no_data", resolution=resolution)
    stop, implied = st
    risk = abs(fill - stop)
    targets = _targets(call, fill, stop, long, pb)
    # "buy and hold till next bull run" calls: the stop only sizes the trade, it is never hit
    spot_hold = pb.spot_hold_days > 0 and (call.get("spot") or call.get("horizon") == "position")
    hold = (timedelta(days=pb.spot_hold_days) if spot_hold
            else MAX_HOLD.get(call.get("horizon"), MAX_HOLD["swing"]) * pb.hold_scale)
    manual = _manual_close_time(list(closes), fill_ts)

    path = future[(future.index >= fill_ts) & (future.index <= fill_ts + hold)]
    limit_fill = _limit_price(call) is not None
    slice_size = 1.0 / len(targets)
    remaining, realized, cur_stop, hit = 1.0, 0.0, stop, 0
    exit_ts, reason = path.index[-1], "time"

    def pnl(price: float) -> float:
        return (price - fill) / risk if long else (fill - price) / risk

    for ts, b in path.iterrows():
        if manual is not None and ts > manual:
            realized += remaining * pnl(b["Open"])
            remaining, exit_ts, reason = 0.0, ts, "manual"
            break
        stopped = not spot_hold and (b["Low"] <= cur_stop if long else b["High"] >= cur_stop)
        if stopped:
            px = min(b["Open"], cur_stop) if long else max(b["Open"], cur_stop)
            if ts == fill_ts:   # fill bar: we cannot know if the stop came before the fill
                px = cur_stop
            realized += remaining * pnl(px)
            remaining, exit_ts = 0.0, ts
            reason = "breakeven" if hit else "stop"
            break
        if ts == fill_ts and limit_fill:   # the bar's high/low may predate a limit fill
            continue
        while hit < len(targets) and (b["High"] >= targets[hit] if long else b["Low"] <= targets[hit]):
            realized += slice_size * pnl(targets[hit])
            remaining -= slice_size
            hit += 1
            if pb.breakeven:
                cur_stop = fill        # breakeven after the first target
        if remaining <= 1e-9:
            exit_ts, reason = ts, "target"
            break
    else:
        last = float(path["Close"].iloc[-1])
        realized += remaining * pnl(last)
        bar = pd.Timedelta(days=2) if resolution == "1d" else pd.Timedelta(hours=2)
        still_running = path.index[-1] < fill_ts + hold - bar
        reason = "open" if still_running else "time"

    cost_r = ROUND_TRIP_COST * fill / risk
    return Result("filled", fill_ts.isoformat(), fill, stop, implied, round(risk / fill, 5), tuple(targets),
                  exit_ts.isoformat(), reason, round(realized, 3), round(realized - cost_r, 3), resolution)
