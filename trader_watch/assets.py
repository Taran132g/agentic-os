"""
One place that knows what a ticker is: crypto, stock, or macro (gold, oil, indices).

Traders write tickers every way imaginable (BTCUSDT, 1000PEPE, XAUUSD.s, $NVDA); everything
downstream (pricing, grading, tweets) goes through normalize() first. A trader marked
"market": "stocks" in traders.json has every unknown ticker read as a stock, not a coin.
"""

import re

ALIASES = {"XAU": "GC=F", "GOLD": "GC=F", "XAG": "SI=F", "SILVER": "SI=F", "WTI": "CL=F",
           "OIL": "CL=F", "USOIL": "CL=F", "BRENT": "BZ=F", "SPX": "^GSPC", "SP500": "^GSPC",
           "SPX500": "^GSPC", "ES": "^GSPC", "NDX": "^NDX", "NASDAQ": "^NDX", "NAS100": "^NDX",
           "DJ30": "^DJI", "DXY": "DX-Y.NYB", "NI225": "^N225", "GER30": "^GDAXI", "DAX": "^GDAXI",
           "CL": "CL=F", "USO": "CL=F"}
STOCKS = {"NVDA", "COIN", "CRCL", "MSTR", "TSLA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "PLTR",
          "HOOD", "AMD", "COHR", "CRDO", "MRNA", "SNDK", "ORCL", "AVGO", "TSM", "NFLX", "SHOP", "IBM", "PYPL"}
COMMODITIES = {"GC=F", "SI=F", "CL=F", "BZ=F"}
# Chart symbols traders post about that cannot be bought.
UNTRADABLE = {"TOTAL", "TOTAL2", "TOTAL3", "OTHERS", "BTCD", "USDTD", "USDT", "USDC", "DXY"}
STOCK_MARKET = "stocks"


def normalize(asset: str) -> str:
    """BTCUSDT / BTC-PERP / XAUUSD.s / $nvda / 1000PEPE -> BTC / BTC / XAU / NVDA / PEPE."""
    a = re.sub(r"[^A-Z0-9]", "", asset.upper().split(".")[0])
    for suffix in ("PERP", "USDT", "USD"):
        if a.endswith(suffix) and len(a) > len(suffix):
            a = a[: -len(suffix)]
    return re.sub(r"^1000+", "", a) if a.startswith("1000") and len(a) > 4 else a


def kind(asset: str, market: str | None = None) -> str:
    """'crypto' | 'stock' | 'macro' | 'none' (untradable chart symbol)."""
    a = normalize(asset)
    if a in UNTRADABLE:
        return "none"
    if a in ALIASES:
        return "macro"
    return "stock" if a in STOCKS or market == STOCK_MARKET else "crypto"


def yf_symbol(asset: str, market: str | None = None) -> str:
    a = normalize(asset)
    if a in ALIASES:
        return ALIASES[a]
    return a if kind(a, market) == "stock" else f"{a}-USD"


def asset_class(asset: str, market: str | None = None) -> str:
    """Finer split than kind() for display: crypto / stock / commodity / index."""
    s = yf_symbol(asset, market)
    if s.endswith("-USD"):
        return "crypto"
    if s in COMMODITIES:
        return "commodity"
    return "index" if s.startswith("^") or s == "DX-Y.NYB" else "stock"
