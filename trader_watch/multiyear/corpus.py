"""
Build the multi-year post corpus the backtest extracts calls from.

Sources (Matter's Arena excluded everywhere):
  - Oracle data/trader_watch/history_full.jsonl   full channel history (deep_backfill.py)
  - Telegram Desktop export of the OLD Dr. Profit VIP channel (Dec 2021 -> May 2026),
    which Telegram wiped when the channel closed; the new VIP channel starts 2026-04-27.

Posts with no trade vocabulary are dropped before the (costly) LLM extraction.
"""

import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from trader_watch.brief import ORACLE, SSH_KEY
from trader_watch.paths import DATA_DIR

OUT_DIR = DATA_DIR / "multiyear"
CORPUS_FILE = OUT_DIR / "corpus.jsonl"
FULL_HISTORY = DATA_DIR / "history_full.jsonl"
EXPORT_DIR = Path.home() / "Downloads" / "Telegram Desktop" / "ChatExport_2026-05-01"

EXCLUDED_TRADERS = {"Matter's Arena"}
DR_PROFIT = "Dr. Profit (VIP)"
EXPORT_CHAT_ID = int(os.environ.get("DRP_EXPORT_CHAT_ID", "0"))  # the closed "Active Trades" VIP channel (kept out of the public repo)
NEW_VIP_START = "2026-04-27T23:44:08+00:00"  # first post of the new VIP channel

# A post can only hold a call if it names a direction/order word or a price level.
TRADE_WORDS = re.compile(
    r"\b(long|short|buy|sell|bought|sold|entry|entries|enter|sl|stop|tp\d?|target|targets|"
    r"tps?|leverage|lev|cross|isolated|bid|limit|dca|accumulat\w*|open(ed)?|position)\b|#[A-Z]{2,}",
    re.IGNORECASE)
PRICE = re.compile(r"\d[\d,]*\.?\d*\s*(k|\$)?|\$\s*\d")


def has_trade_vocab(text: str) -> bool:
    return bool(TRADE_WORDS.search(text)) and bool(PRICE.search(text))


# ── Telegram Desktop HTML export ──────────────────────────────────────────

def _export_files(export_dir: Path) -> list[Path]:
    def page(p: Path) -> int:
        digits = re.sub(r"\D", "", p.stem)
        return int(digits) if digits else 1
    return sorted(export_dir.glob("messages*.html"), key=page)


def _text_of(div) -> str:
    for br in div.find_all("br"):
        br.replace_with("\n")
    return div.get_text().strip()


def parse_export(export_dir: Path = EXPORT_DIR) -> list[dict]:
    """Every dated text/photo message in the export, oldest first."""
    from bs4 import BeautifulSoup

    posts = []
    for f in _export_files(export_dir):
        soup = BeautifulSoup(f.read_text(encoding="utf-8"), "lxml")
        for msg in soup.select("div.message.default"):
            date_div = msg.select_one("div.body > div.pull_right.date.details")
            if not date_div:
                continue
            when = datetime.strptime(date_div["title"].replace(" UTC", " "), "%d.%m.%Y %H:%M:%S %z")
            texts = [_text_of(d) for d in msg.select("div.text")]
            text = "\n".join(t for t in texts if t)
            has_photo = bool(msg.select_one("a.photo_wrap"))
            if not (text or has_photo):
                continue
            reply = msg.select_one("div.reply_to a")
            reply_id = re.search(r"go_to_message(\d+)", reply["href"]) if reply else None
            posts.append({
                "trader": DR_PROFIT, "chat_id": EXPORT_CHAT_ID,
                "id": int(msg["id"].removeprefix("message")),
                "date": when.astimezone(timezone.utc).isoformat(timespec="seconds"),
                "text": text, "has_photo": has_photo,
                "reply_to": int(reply_id.group(1)) if reply_id else None,
                "source": "export",
            })
    return posts


# ── merge ─────────────────────────────────────────────────────────────────

def sync_full_history() -> None:
    r = subprocess.run(["rsync", "-az", "-e", f"ssh -i {SSH_KEY}",
                        f"{ORACLE}:/home/ubuntu/agentic-os/data/trader_watch/history_full.jsonl",
                        f"{DATA_DIR}/"], capture_output=True, text=True, timeout=300)
    if r.returncode != 0:
        raise RuntimeError(f"rsync history_full failed: {r.stderr.strip()}")


def load_live(path: Path = FULL_HISTORY) -> list[dict]:
    rows = [json.loads(l) for l in path.read_text().splitlines() if l.strip()]
    return [{**r, "source": "telegram"} for r in rows]


def build_corpus(live: list[dict], export: list[dict]) -> list[dict]:
    """Merge, drop excluded traders, cut the export where the new VIP channel starts, keep call-shaped posts."""
    old_vip = [p for p in export if p["date"] < NEW_VIP_START]
    seen, out = set(), []
    for p in sorted(live + old_vip, key=lambda p: p["date"]):
        key = (p["chat_id"], p["id"])
        if p["trader"] in EXCLUDED_TRADERS or key in seen or not p.get("text"):
            continue
        seen.add(key)
        if has_trade_vocab(p["text"]):
            out.append(p)
    return out


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sync_full_history()
    corpus = build_corpus(load_live(), parse_export())
    CORPUS_FILE.write_text("".join(json.dumps(p, ensure_ascii=False) + "\n" for p in corpus))
    by = {}
    for p in corpus:
        by.setdefault(p["trader"], []).append(p["date"])
    for t, ds in sorted(by.items()):
        print(f"{t}: {len(ds)} call-shaped posts  {ds[0][:10]} -> {ds[-1][:10]}")


if __name__ == "__main__":
    main()
