"""
$1,000 account that takes simulated calls in time order.

Sizing: risk = equity x BASE_RISK x multiplier (the strategy's weight for that call).
Caps keep it survivable: total open risk <= MAX_OPEN_RISK x equity, total open notional
<= MAX_LEVERAGE x equity. A call that doesn't fit is scaled down, or skipped when less
than MIN_FIT of it fits. Equity is realized P&L (open trades are not marked to market,
so drawdowns are slightly understated).
"""

import math
from dataclasses import dataclass, field

import pandas as pd

START_CASH = 1_000.0
BASE_RISK = 0.01
MAX_OPEN_RISK = 0.20
MAX_LEVERAGE = 20.0
MIN_FIT = 0.25
RUIN = 10.0


@dataclass
class Account:
    cash: float = START_CASH
    open: dict = field(default_factory=dict)          # trade id -> (risk_usd, notional)
    curve: list = field(default_factory=list)         # (time, equity)
    taken: list = field(default_factory=list)         # (trade, risk_usd)
    skipped: int = 0
    ruined: bool = False

    def open_risk(self) -> float:
        return sum(r for r, _ in self.open.values())

    def open_notional(self) -> float:
        return sum(n for _, n in self.open.values())


def _size(acct: Account, mult: float, stop_pct: float, base_risk: float) -> float:
    want = acct.cash * base_risk * mult
    room_risk = MAX_OPEN_RISK * acct.cash - acct.open_risk()
    room_notional = (MAX_LEVERAGE * acct.cash - acct.open_notional()) * stop_pct
    fit = max(0.0, min(want, room_risk, room_notional))
    return fit if want > 0 and fit >= MIN_FIT * want else 0.0


def run(trades: list[dict], mult_of, base_risk: float = BASE_RISK) -> dict:
    """trades: filled simulations (fill_time, exit_time, r_net, stop_pct). mult_of(trade) -> size multiplier."""
    events = []
    for i, t in enumerate(trades):
        m = mult_of(t)
        if m > 0:
            opened = pd.Timestamp(t["fill_time"])
            # closes sort before opens at the same instant; a trade stopped on its fill bar
            # still has to open first, so its exit is nudged just past the fill
            closed = max(pd.Timestamp(t["exit_time"]), opened + pd.Timedelta(microseconds=1))
            events.append((opened, 1, i, m))
            events.append((closed, 0, i, m))
    events.sort(key=lambda e: (e[0], e[1]))
    acct = Account()
    for ts, is_open, i, m in events:
        t = trades[i]
        if acct.ruined:
            break
        if is_open:
            if acct.cash <= RUIN:
                continue
            risk = _size(acct, m, t["stop_pct"], base_risk)
            if risk <= 0:
                acct.skipped += 1
                continue
            acct.open[i] = (risk, risk / t["stop_pct"])
            acct.taken.append((t, risk))
        elif i in acct.open:
            risk, _ = acct.open.pop(i)
            acct.cash = max(0.0, acct.cash + risk * t["r_net"])   # an account can't go below zero
            acct.ruined = acct.cash <= 0.0
            acct.curve.append((ts, acct.cash))
    return summarize(acct)


def max_drawdown(values: list[float]) -> float:
    peak, worst = -math.inf, 0.0
    for v in values:
        peak = max(peak, v)
        worst = min(worst, v / peak - 1 if peak > 0 else 0.0)
    return worst


def summarize(acct: Account) -> dict:
    rs = [t["r_net"] for t, _ in acct.taken]
    pnl = [risk * t["r_net"] for t, risk in acct.taken]
    gains, losses = sum(p for p in pnl if p > 0), -sum(p for p in pnl if p < 0)
    equity = [START_CASH] + [e for _, e in acct.curve]
    times = [t for t, _ in acct.curve]
    days = (times[-1] - pd.Timestamp(acct.taken[0][0]["fill_time"])).days if times and acct.taken else 0
    final = acct.cash
    cagr = (final / START_CASH) ** (365 / days) - 1 if days > 30 and final > 0 else None
    daily = (pd.Series([e for _, e in acct.curve], index=pd.DatetimeIndex(times)).resample("1D").last().ffill()
             if times else pd.Series(dtype=float))
    return {
        "final": round(final, 2), "return_pct": round((final / START_CASH - 1) * 100, 1),
        "cagr_pct": round(cagr * 100, 1) if cagr is not None else None,
        "max_dd_pct": round(max_drawdown(equity) * 100, 1),
        "trades": len(rs), "skipped_for_caps": acct.skipped,
        "win_rate": round(sum(r > 0 for r in rs) / len(rs), 3) if rs else None,
        "avg_r": round(sum(rs) / len(rs), 3) if rs else None,
        "profit_factor": round(gains / losses, 2) if losses else None,
        "ruined": acct.ruined or final <= RUIN,
        "curve": [[d.strftime("%Y-%m-%d"), round(v, 2)] for d, v in daily.items()],
    }
