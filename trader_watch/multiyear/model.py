"""
The weightage model: fit on one window, frozen, then traded on another.

  1. trader weights  Kelly-style per trader: shrunk mean R / variance of R -> size multiplier
                     (mean 1 across traders with an edge, 0 for no edge or no history, cap MAX_MULT)
  2. call filter     ridge regression on facts known when the call is posted -> take only E[R] > 0

Nothing here sees the test window: weights, scaler and coefficients all come from `train`.
"""

import math
import statistics
from dataclasses import dataclass

import numpy as np

SHRINK_K = 20            # pseudo-trades at 0R: 20 calls are needed before a trader's mean counts half
MAX_MULT = 3.0
R_CLIP = (-2.0, 5.0)     # one +40R moonshot must not decide the coefficients
ALPHAS = (1.0, 10.0, 100.0, 1000.0)

MAJORS = {"BTC", "ETH"}
LARGE_ALTS = {"SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "DOT", "LINK", "LTC", "TRX", "TON", "SUI",
              "NEAR", "ATOM", "MATIC", "POL", "UNI", "APT", "ARB", "OP", "BCH", "ETC", "HBAR", "XLM",
              "ICP", "FIL", "INJ", "TIA", "SEI", "HYPE", "ENA", "AAVE", "PEPE", "SHIB", "WIF"}


def bucket(asset: str, kind: str) -> str:
    if kind != "crypto":
        return "tradfi"
    return "major" if asset in MAJORS else "large_alt" if asset in LARGE_ALTS else "small_alt"


def featurize(t: dict, traders: list[str]) -> list[float]:
    """Only facts known at entry: who, what, how the call was written, market regime."""
    b = bucket(t["norm_asset"], t["kind"])
    long = t["side"] == "long"
    aligned = 1.0 if (t.get("btc_up") is not None and t["btc_up"] == long) else 0.0
    return ([1.0 if t["trader"] == name else 0.0 for name in traders] + [
        1.0 if long else 0.0,
        0.0 if t["implied_stop"] else 1.0,
        1.0 if t.get("trader_targets") else 0.0,
        1.0 if t.get("entry_type") == "limit" else 0.0,
        1.0 if t.get("horizon") == "scalp" else 0.0,
        1.0 if t.get("horizon") == "position" else 0.0,
        1.0 if b == "major" else 0.0,
        1.0 if b == "small_alt" else 0.0,
        1.0 if b == "tradfi" else 0.0,
        math.log(max(t["stop_pct"], 1e-4)),
        float(min(t.get("consensus", 0), 2)),
        aligned,
        float(t.get("confidence") or 0.7),
    ])


FEATURE_NAMES = ["long", "explicit_stop", "trader_targets", "limit_entry", "scalp", "position",
                 "btc_eth", "small_alt", "tradfi", "log_stop_pct", "consensus", "with_btc_trend",
                 "confidence"]


def trader_table(trades: list[dict]) -> dict[str, dict]:
    by: dict[str, list[float]] = {}
    for t in trades:
        by.setdefault(t["trader"], []).append(t["r_net"])
    table = {}
    for name, rs in by.items():
        n, mean = len(rs), statistics.mean(rs)
        var = statistics.pvariance(rs) if n > 1 else 1.0
        shrunk = mean * n / (n + SHRINK_K)
        table[name] = {"n": n, "mean_r": round(mean, 3), "std_r": round(math.sqrt(var), 3),
                       "win": round(sum(r > 0 for r in rs) / n, 3), "shrunk_r": round(shrunk, 3),
                       "kelly": max(shrunk, 0.0) / max(var, 0.25)}
    return table


def trader_multipliers(table: dict[str, dict]) -> dict[str, float]:
    edge = {k: v["kelly"] for k, v in table.items() if v["kelly"] > 0}
    if not edge:
        return {k: 0.0 for k in table}
    scale = len(edge) / sum(edge.values())
    return {k: round(min(MAX_MULT, edge.get(k, 0.0) * scale), 3) for k in table}


@dataclass
class Model:
    traders: list[str]
    table: dict
    mult: dict
    scaler_mean: np.ndarray
    scaler_std: np.ndarray
    coef: np.ndarray
    intercept: float
    alpha: float

    def predict(self, trades: list[dict]) -> np.ndarray:
        if not trades:
            return np.zeros(0)
        X = np.array([featurize(t, self.traders) for t in trades])
        return ((X - self.scaler_mean) / self.scaler_std) @ self.coef + self.intercept

    def explain(self) -> list[dict]:
        names = [f"trader:{n}" for n in self.traders] + FEATURE_NAMES
        rows = [{"feature": n, "coef_r": round(float(c), 3)} for n, c in zip(names, self.coef)]
        return sorted(rows, key=lambda r: -abs(r["coef_r"]))


def _fit_ridge(X: np.ndarray, y: np.ndarray) -> tuple:
    from sklearn.linear_model import Ridge
    from sklearn.model_selection import TimeSeriesSplit

    mean, std = X.mean(axis=0), X.std(axis=0)
    std[std == 0] = 1.0
    Z = (X - mean) / std
    best, best_alpha = math.inf, ALPHAS[-1]
    for a in ALPHAS:                      # walk-forward CV inside the training window only
        errs = []
        for tr, va in TimeSeriesSplit(n_splits=5).split(Z):
            m = Ridge(alpha=a).fit(Z[tr], y[tr])
            errs.append(float(np.mean((m.predict(Z[va]) - y[va]) ** 2)))
        if statistics.mean(errs) < best:
            best, best_alpha = statistics.mean(errs), a
    m = Ridge(alpha=best_alpha).fit(Z, y)
    return mean, std, m.coef_, float(m.intercept_), best_alpha


MIN_TRAIN = 30


def fit(train: list[dict]) -> Model:
    if len(train) < MIN_TRAIN:
        raise ValueError(f"only {len(train)} filled calls in the training window (need {MIN_TRAIN})")
    train = sorted(train, key=lambda t: t["fill_time"])
    traders = sorted({t["trader"] for t in train})
    table = trader_table(train)
    X = np.array([featurize(t, traders) for t in train])
    y = np.clip(np.array([t["r_net"] for t in train]), *R_CLIP)
    mean, std, coef, intercept, alpha = _fit_ridge(X, y)
    return Model(traders, table, trader_multipliers(table), mean, std, coef, intercept, alpha)
