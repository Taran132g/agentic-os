"""
Trader calls -> tweets (run: python -m trader_watch.x).

Per-trader options in traders.json (all optional):
  "label":  "Dr. Profit"   name used in tweets (default: name without "Trader " / " (VIP)")
  "market": "stocks"       every ticker from this trader is priced as a stock (yfinance)
  "public": true           a FREE channel: its calls may be tweeted live, with credit.
                           Leave unset for paid channels: they are tweeted only after a call closes.
  "tweet":  false          never tweet this trader (Matter's Arena)
"""
