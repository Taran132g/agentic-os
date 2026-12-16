"""
Posts -> structured trade events (open calls + manual closes) via lean `claude -p`.

Batches are cached per (chat, first id, last id), so a usage-limit stop resumes
where it died:  python3.11 -m trader_watch.multiyear.extract
"""

import json
import logging
import os
import signal
import subprocess
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from trader_watch.council import parse_jsonl
from trader_watch.multiyear.corpus import CORPUS_FILE, OUT_DIR

EVENTS_FILE = OUT_DIR / "events.jsonl"
CACHE_DIR = OUT_DIR / "extract_cache"
BATCH_POSTS = 50
PARALLEL = 6
TIMEOUT_S = 600
MODEL = os.environ.get("MULTIYEAR_EXTRACT_MODEL", "sonnet")
PARENT_SNIPPET = 300

log = logging.getLogger("multiyear.extract")

SYSTEM = "You turn trading-channel posts into strict JSONL. Output only JSON lines, no prose."

PROMPT = """Posts below are from the Telegram channel of trader "{trader}", oldest first. \
Dates are UTC. A line starting "↳ reply to:" quotes the post being replied to.

Output one JSON object per line for each of these events, nothing else:

1. A NEW trade call (the trader opens or tells followers to open a position with a direction):
{{"type":"open","post_id":<int>,"date":"<post date>","asset":"<base ticker: BTC, ETH, SOL, PEPE, XAU, WTI, SPX, NVDA...>",\
"side":"long"|"short","entry_type":"market"|"limit","entry":<number|null>,"entry_high":<upper bound if a range else null>,\
"stop":<number|null>,"targets":[<numbers>],"horizon":"scalp"|"swing"|"position","spot":<true if spot buy/hold, false if futures/leverage/unclear>,\
"leverage":<number|null>,"confidence":<0-1 how clearly this is an actionable call>}}

2. A FULL manual exit instruction for an earlier call ("close now", "exit", "close all", "cut it", "secure everything", "invalidated, close"):
{{"type":"close","post_id":<int>,"date":"<post date>","asset":"<ticker>","side":"long"|"short"|null}}

Rules:
- Skip commentary, market views without an instruction to act, promos, giveaways, and result recaps \
("TP1 hit", "+300%", "stop hit"). Partial profit-taking and "move SL to entry" are NOT events.
- A re-entry or add on an existing idea with new levels IS a new "open".
- entry_type "market" when the trader says now/cmp/market or gives no price, OR splits the entry \
between CMP/market and a limit (e.g. "50% CMP, 50% at 3.2"); then entry is null.
- Never invent a price that is not written in the post (or the quoted parent). 1.2k = 1200.
- Dates come from the post header, not the parent.

POSTS:
{posts}
"""


def _render(p: dict, by_key: dict) -> str:
    head = f"[post {p['id']} · {p['date']}]"
    parent = by_key.get((p["chat_id"], p.get("reply_to")))
    quote = f"\n↳ reply to: {parent['text'][:PARENT_SNIPPET]}" if parent else ""
    return f"{head}{quote}\n{p['text'][:1800]}"


def batches(posts: list[dict]) -> list[tuple[str, list[dict]]]:
    by = defaultdict(list)
    for p in posts:
        by[p["trader"]].append(p)
    out = []
    for trader, ps in by.items():
        ps.sort(key=lambda p: p["date"])
        out += [(trader, ps[i:i + BATCH_POSTS]) for i in range(0, len(ps), BATCH_POSTS)]
    return out


def _cache_path(posts: list[dict]) -> Path:
    return CACHE_DIR / f"{posts[0]['chat_id']}_{posts[0]['id']}_{posts[-1]['id']}.jsonl"


def _clean(events: list[dict], trader: str, posts: list[dict]) -> list[dict]:
    """Keep well-formed events whose post_id is in this batch; stamp the trader and true post date."""
    dates = {p["id"]: p["date"] for p in posts}
    out = []
    for e in events:
        pid = e.get("post_id")
        if e.get("type") not in ("open", "close") or pid not in dates or not e.get("asset"):
            continue
        if e["type"] == "open" and e.get("side") not in ("long", "short"):
            continue
        out.append({**e, "trader": trader, "date": dates[pid], "asset": str(e["asset"]).upper()})
    return out


def extract_batch(item: tuple[str, list[dict]], by_key: dict) -> list[dict]:
    trader, posts = item
    cache = _cache_path(posts)
    if cache.exists():
        return [json.loads(l) for l in cache.read_text().splitlines() if l.strip()]
    body = "\n\n".join(_render(p, by_key) for p in posts)
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    cmd = ["claude", "-p", "--model", MODEL, "--system-prompt", SYSTEM, "--tools", "",
           "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"]
    # Own process group: on timeout the whole claude tree is killed. subprocess.run's timeout
    # only kills the direct child, and a grandchild holding the pipes open hangs it forever.
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, env=env, start_new_session=True)
    try:
        out, err = proc.communicate(PROMPT.format(trader=trader, posts=body), timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        proc.communicate()
        log.error("timeout %s %s (rerun resumes)", trader, cache.name)
        return []
    if proc.returncode != 0:
        log.error("claude failed %s %s: %s", trader, cache.name, (err or out)[:300])
        return []
    events = _clean(parse_jsonl(out), trader, posts)
    cache.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events))
    log.info("%s %s: %d posts -> %d events", trader, cache.name, len(posts), len(events))
    return events


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    posts = [json.loads(l) for l in CORPUS_FILE.read_text().splitlines() if l.strip()]
    by_key = {(p["chat_id"], p["id"]): p for p in posts}
    work = batches(posts)
    log.info("%d posts in %d batches (%d cached)", len(posts), len(work),
             sum(_cache_path(ps).exists() for _, ps in work))
    with ThreadPoolExecutor(PARALLEL) as ex:
        results = list(ex.map(lambda it: extract_batch(it, by_key), work))
    missing = sum(not _cache_path(ps).exists() for _, ps in work)
    events = sorted((e for batch in results for e in batch), key=lambda e: e["date"])
    EVENTS_FILE.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events))
    log.info("wrote %d events (%d batches still missing, rerun to fill)", len(events), missing)


if __name__ == "__main__":
    main()
