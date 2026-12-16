#!/usr/bin/env python3.11
"""
News agent for council debates: one shared fact brief per asset so every persona argues
from the same facts.

  headlines  Google News RSS, last 2 days (crypto: "<name> crypto", stocks: "<ticker> stock")
  structure  crypto perps on OKX: funding rate, open interest, long/short account ratio
  levels     Taran's Watchlist (price, 50/200-day, zones, RSI) from pais-batcave/data/watchlist.json
  events     next earnings date (Yahoo; optional, Yahoo is often throttled)

Every source is best-effort: a dead feed leaves its part empty, it never stops a debate.
"""

import json
import logging
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote_plus

import httpx

from trader_watch.assets import kind, normalize

WATCHLIST = Path.home() / "pais-batcave" / "data" / "watchlist.json"
TIMEOUT = 15
MAX_HEADLINES = 8
CRYPTO_NAMES = {"BTC": "bitcoin", "ETH": "ethereum", "SOL": "solana", "XRP": "XRP", "BNB": "BNB",
                "XMR": "monero", "ONDO": "ondo finance", "XPL": "plasma XPL", "LINK": "chainlink"}
NON_CRYPTO = {"XAU": "gold price", "GOLD": "gold price", "CL": "oil price WTI", "WTI": "oil price WTI",
              "SP500": "S&P 500", "SPX": "S&P 500"}

log = logging.getLogger("trader_watch.news")


base = normalize


def query(asset: str) -> str:
    a = base(asset)
    if a in NON_CRYPTO:
        return NON_CRYPTO[a]
    if kind(a) == "stock":
        return f"{a} stock"
    return f"{CRYPTO_NAMES.get(a, a)} crypto"


def parse_rss(xml_text: str, limit: int = MAX_HEADLINES) -> list[dict]:
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        if title:
            items.append({"title": title, "source": (it.findtext("source") or "").strip(),
                          "date": (it.findtext("pubDate") or "").strip()})
        if len(items) >= limit:
            break
    return items


def headlines(client: httpx.Client, asset: str) -> list[dict]:
    url = f"https://news.google.com/rss/search?q={quote_plus(query(asset) + ' when:2d')}&hl=en-US&gl=US&ceid=US:en"
    try:
        return parse_rss(client.get(url).text)
    except httpx.HTTPError as e:
        log.warning("headlines failed for %s: %s", asset, e)
        return []


def structure(client: httpx.Client, asset: str) -> dict:
    """OKX perp stats; empty for non-crypto or coins OKX doesn't list."""
    if kind(asset) != "crypto":
        return {}
    a, inst = base(asset), f"{base(asset)}-USDT-SWAP"
    out = {}
    calls = {
        "funding_rate": (f"https://www.okx.com/api/v5/public/funding-rate?instId={inst}",
                         lambda d: float(d[0]["fundingRate"])),
        "open_interest_usd": (f"https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId={inst}",
                              lambda d: round(float(d[0]["oiUsd"]))),
        "long_short_ratio_7d": (f"https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy={a}&period=1D",
                                lambda d: [float(x[1]) for x in d[:7]]),
    }
    for name, (url, pick) in calls.items():
        try:
            data = client.get(url).json().get("data") or []
            if data:
                out[name] = pick(data)
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
            log.warning("%s failed for %s: %s", name, asset, e)
    return out


def levels(asset: str) -> dict:
    try:
        items = json.loads(WATCHLIST.read_text()).get("items", [])
    except (OSError, json.JSONDecodeError):
        return {}
    a = base(asset)
    for it in items:
        names = {base(it.get("ticker", "").replace("-USD", "").replace("=F", ""))}
        names |= {base(p) for p in (it.get("yubit") or "").replace(" CFD", "").split("/") if p.strip()}
        if it.get("ticker") == "GC=F":
            names.add("XAU")
        if it.get("ticker") == "CL=F":
            names.add("CL")
        if it.get("ticker") == "^GSPC":
            names.add("SP500")
        if a in names:
            return {k: it.get(k) for k in ("last", "ma50", "ma200", "zone_a", "zone_b", "invalid", "high20", "rsi14", "status")}
    return {}


def events(asset: str) -> dict:
    if kind(asset) != "stock":
        return {}
    try:
        import yfinance as yf
        cal = yf.Ticker(base(asset)).calendar or {}
        dates = cal.get("Earnings Date") or []
        return {"next_earnings": str(dates[0])} if dates else {}
    except Exception as e:   # Yahoo throttles often; events are a nice-to-have
        log.warning("events failed for %s: %s", asset, e)
        return {}


def brief(asset: str) -> dict:
    with httpx.Client(timeout=TIMEOUT, headers={"User-Agent": "Mozilla/5.0"}) as client:
        return {"asset": base(asset), "kind": kind(asset), "as_of": datetime.now(timezone.utc).isoformat(timespec="minutes"),
                "levels": levels(asset), "structure": structure(client, asset), "events": events(asset),
                "headlines": headlines(client, asset)}


def render(b: dict) -> str:
    """Plain text for prompts."""
    lv, st = b.get("levels") or {}, b.get("structure") or {}
    lines = [f"NEWS + MARKET STRUCTURE for {b['asset']} (as of {b['as_of']} UTC)"]
    if lv:
        lines.append("Levels: " + ", ".join(f"{k} {v}" for k, v in lv.items() if v is not None))
    if st:
        lines.append(f"Perps: funding {st.get('funding_rate')}, open interest ${st.get('open_interest_usd', 0):,}, "
                     f"long/short accounts last 7d {st.get('long_short_ratio_7d')}")
    if b.get("events"):
        lines.append(f"Events: {b['events']}")
    lines += [f"- {h['title']} ({h['source']}, {h['date'][:16]})" for h in b.get("headlines") or []]
    return "\n".join(lines) if len(lines) > 1 else f"No news or structure data reachable for {b['asset']}."


if __name__ == "__main__":
    import sys
    logging.basicConfig(level=logging.WARNING)
    print(render(brief(sys.argv[1] if len(sys.argv) > 1 else "BTC")))
