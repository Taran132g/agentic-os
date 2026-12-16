"""
OHLC bars for any asset a trader called, cached on disk.

  crypto      Binance public archive (data.binance.vision) 1h: spot, then USDT-M futures
              (keeps delisted coins, so no survivorship from delistings) -> OKX 1H -> yfinance 1d
  everything  yfinance: 1h inside its 730-day window, 1d before that
"""

import io
import logging
import re
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pandas as pd

from trader_watch.assets import kind, normalize, yf_symbol
from trader_watch.paths import DATA_DIR

CACHE = DATA_DIR / "multiyear" / "candles"
VISION = "https://data.binance.vision/data"
OKX = "https://www.okx.com/api/v5/market/history-candles"
YF_HOURLY_DAYS = 725
COLS = ["Open", "High", "Low", "Close"]

log = logging.getLogger("multiyear.candles")
_http = httpx.Client(timeout=30, follow_redirects=True)


def _months(start: datetime, end: datetime) -> list[tuple[int, int]]:
    y, m, out = start.year, start.month, []
    while (y, m) <= (end.year, end.month):
        out.append((y, m))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def _parse_kline_zip(blob: bytes) -> pd.DataFrame:
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        raw = pd.read_csv(z.open(z.namelist()[0]), header=None, usecols=range(5))
    if not str(raw.iloc[0, 0]).isdigit():          # futures files carry a header row
        raw = raw.iloc[1:].astype(float)
    ts = raw[0].astype("int64")
    unit = "us" if ts.iloc[0] > 10**14 else "ms"    # spot switched to microseconds in 2025
    df = pd.DataFrame(raw[[1, 2, 3, 4]].astype(float).values, columns=COLS,
                      index=pd.to_datetime(ts.values, unit=unit, utc=True))
    return df


def _vision_month(market: str, sym: str, y: int, m: int) -> pd.DataFrame | None:
    now = datetime.now(timezone.utc)
    if (y, m) < (now.year, now.month):
        r = _http.get(f"{VISION}/{market}/monthly/klines/{sym}/1h/{sym}-1h-{y}-{m:02d}.zip")
        return _parse_kline_zip(r.content) if r.status_code == 200 else None
    frames = []                                     # current month: daily files up to yesterday
    for d in range(1, now.day):
        r = _http.get(f"{VISION}/{market}/daily/klines/{sym}/1h/{sym}-1h-{y}-{m:02d}-{d:02d}.zip")
        if r.status_code == 200:
            frames.append(_parse_kline_zip(r.content))
    return pd.concat(frames) if frames else None


def _binance(base: str, start: datetime, end: datetime) -> pd.DataFrame | None:
    for market, sym in (("spot", f"{base}USDT"), ("futures/um", f"{base}USDT"),
                        ("futures/um", f"1000{base}USDT")):
        frames = [f for y, m in _months(start, end) if (f := _vision_month(market, sym, y, m)) is not None]
        if frames:
            df = pd.concat(frames).sort_index()
            if sym.startswith("1000"):
                df = df / 1000.0
            return df[~df.index.duplicated()]
    return None


def _okx(base: str, start: datetime, end: datetime) -> pd.DataFrame | None:
    rows, after = [], int(end.timestamp() * 1000)
    while after > start.timestamp() * 1000:
        r = _http.get(OKX, params={"instId": f"{base}-USDT", "bar": "1H", "after": after, "limit": 100})
        data = r.json().get("data") if r.status_code == 200 else None
        if not data:
            break
        rows += data
        after = int(data[-1][0])
    if not rows:
        return None
    df = pd.DataFrame([[float(x) for x in r[1:5]] for r in rows], columns=COLS,
                      index=pd.to_datetime([int(r[0]) for r in rows], unit="ms", utc=True))
    return df.sort_index()[~df.index.duplicated()]


def _yf(symbol: str, start: datetime, end: datetime, interval: str) -> pd.DataFrame | None:
    import yfinance as yf
    if interval == "1h":
        start = max(start, datetime.now(timezone.utc) - timedelta(days=YF_HOURLY_DAYS))
    df = yf.Ticker(symbol).history(start=start, end=end + timedelta(days=1), interval=interval,
                                   auto_adjust=False)
    if df is None or df.empty:
        return None
    df.index = (df.index.tz_localize("UTC") if df.index.tz is None else df.index.tz_convert("UTC"))
    return df[COLS].astype(float)


def _fetch(asset: str, start: datetime, end: datetime, interval: str,
           market: str | None = None) -> pd.DataFrame | None:
    if kind(asset, market) == "crypto":
        base = normalize(asset)
        for source in (_binance, _okx):
            try:
                df = source(base, start, end)
            except (httpx.HTTPError, zipfile.BadZipFile, ValueError) as e:
                log.warning("%s %s failed: %s", source.__name__, base, e)
                df = None
            if df is not None and not df.empty:
                return df
    try:
        return _yf(yf_symbol(asset, market), start, end, interval)
    except Exception as e:   # yfinance raises a zoo of types; one bad ticker must not stop the run
        log.warning("yfinance %s failed: %s", asset, e)
        return None


def resolution_for(asset: str, when: datetime, market: str | None = None) -> str:
    """Crypto is always hourly; yfinance only serves hourly bars for the last ~2 years."""
    if kind(asset, market) == "crypto":
        return "1h"
    recent = when > datetime.now(timezone.utc) - timedelta(days=YF_HOURLY_DAYS - 30)
    return "1h" if recent else "1d"


class Bars:
    """Disk + memory cache: one parquet per (asset, resolution) covering the whole study span."""

    def __init__(self, start: datetime, end: datetime, cache: Path = CACHE,
                 spans: dict[str, tuple[datetime, datetime]] | None = None):
        """spans: per-asset fetch range (keyed by normalized asset) so a coin listed in 2025
        is not probed month by month back to 2021. Assets without a span use start..end."""
        self.start, self.end, self.cache, self.spans = start, end, cache, spans or {}
        self.cache.mkdir(parents=True, exist_ok=True)
        self._mem: dict[tuple[str, str], pd.DataFrame | None] = {}

    def get(self, asset: str, when: datetime, market: str | None = None) -> tuple[pd.DataFrame | None, str]:
        """Bars to replay a call made at `when`, and their resolution ('1h' / '1d' / 'none')."""
        if kind(asset, market) == "none":
            return None, "none"
        res = resolution_for(asset, when, market)
        key = normalize(asset) if kind(asset, market) == "crypto" else yf_symbol(asset, market)
        if (key, res) not in self._mem:
            lo, hi = self.spans.get(normalize(asset), (self.start, self.end))
            # the span is part of the name: a file fetched for a narrower range must never be reused
            path = self.cache / f"{re.sub(r'[^A-Za-z0-9=^-]', '_', key)}__{res}__{lo:%Y%m%d}_{hi:%Y%m%d}.parquet"
            if path.exists():
                df = pd.read_parquet(path)
            else:
                df = _fetch(asset, lo, hi, res, market)
                (df if df is not None else pd.DataFrame(columns=COLS)).to_parquet(path)
            self._mem[(key, res)] = df if df is not None and not df.empty else None
        df = self._mem[(key, res)]
        return (df, res) if df is not None else (None, "none")
