# PAIS (Agentic OS)

My personal AI system. It runs on my Mac plus a small Oracle Cloud box, takes tasks from Telegram, a local dashboard and a private website, and routes them to agents that run on Claude Code (`claude -p`) under my own subscription, so there's no API bill. Results land in my Obsidian vault and on the site. Anything with an outside effect (sending email, pushing code, posting) waits for my approval.

![Python](https://img.shields.io/badge/Python-3.11+-blue) ![FastAPI](https://img.shields.io/badge/FastAPI-async-green) ![Claude Code](https://img.shields.io/badge/LLM-Claude%20Code%20CLI-orange)

---

## How it fits together

```
 Telegram bot        local dashboard :8000        private site (Vercel, TOTP login)
      │                     │                              │
      └──────────┬──────────┘                    Oracle API ◄── reverse SSH tunnel
                 ▼                                         │        to pais_bridge.py
        main.py: one asyncio queue per agent ◄─────────────┘
                 │
   career · general · finance · briefing · study · content · vault_curator · coding
                 │                                   + retry worker for usage limits
                 ▼
   tools/llm.py (`claude -p`, lessons.md + vault RAG injected into every prompt)
   tools/: browser, computer use, keychain credentials, approval gate, market data
                 │
                 ▼
   Obsidian vault  ·  Telegram  ·  site feed  ·  GitHub (after approval)
```

The site's backend lives on Oracle so it's always up, but the LLM work runs on the Mac. `pais_bridge.py` serves `claude -p` on localhost, and Oracle reaches it through a reverse SSH tunnel with a shared token. If the Mac is asleep, the site gets a clean "AI offline" instead of hanging.

---

## Agents

| Agent | What it does |
|---|---|
| **career** | Scouts internships (favoring attainable mid-size and non-tech employers over FAANG-tier listings), tailors resume bullets, and fills applications in a real Chrome window on a dedicated persistent profile, stopping before submit |
| **general** | Chat and one-off tasks through the orchestrator |
| **finance** | Spending analysis, card statement processing, trade bankroll tracking |
| **briefing** | Daily and weekly briefs |
| **study** | Course help and study material |
| **content** | Short-form video pipelines (below) |
| **vault_curator** | Files and links notes in the vault (opt-in) |
| **coding** | Plan → lint → edit → test → verify loop with GitHub tools. Never pushes on its own; PRs and external commits need approval |

Every agent reads `lessons.md` before it runs. When a task goes wrong, the "didn't complete correctly" button has PAIS read its own source, patch the cause, write a lesson, hot-reload the module and re-queue the task.

`tools/rag.py` indexes the vault into ChromaDB with local Ollama embeddings (`nomic-embed-text`), so prompts get relevant notes without any cloud embedding calls.

---

## The private site (`pais-site/`)

Static HTML and vanilla JS on Vercel, split into two worlds behind a TOTP login.

- **Life:** Career (degree progress, grades, finals, next-year plan), job pipeline with an "in the running" card, Gym (Fitbit data, a month calendar with month-in-review summaries, strength log rated against OpenPowerlifting standards), and a Religion & Philosophy learning path.
- **Trade:** a trading desk with live marks and an exit map, a trader council view, and a PAPER FUND tab for a separate paper-trading system.
- **Poker:** a browser poker trainer and advisor.

This repo holds only the front end. The data comes from the publisher and API in [pais-batcave](https://github.com/Taran132g/pais-batcave), which builds a snapshot on the Mac every 5 minutes and serves it read-only from Oracle. Personal data never enters either repo.

---

## Content pipelines

- `content_pipeline.py` is the shared renderer (local TTS, b-roll, music, captions) behind the faceless formats: `aita_pipeline.py`, `horror_pipeline.py`, `stoic_pipeline.py`, `slideshow_pipeline.py`.
- `content_cron.py` rotates through the faceless niches daily and sends each finished video to Telegram.
- `clip_pipeline.py` finds clip candidates in real long-form content and `clip_enhance.py` does a creative edit pass on top.

## Trading tools

- `live_trade_monitor.py` re-marks open trades every 10 minutes (`PAIS_MONITOR_DISABLED=1` turns it off). `tools/trade_tracker.py`, `market_prices.py` and `position_sizer.py` back it.
- `trader_watch/` watched a set of trading channels, graded their calls against hourly prices, ran bull/bear persona debates and a multi-year copy-trading backtest. Copying everyone lost money; it was shut down in Nov 2026 and is kept as research code.
- The Coinbase and Kraken futures executors were retired in Sep 2026. Their code and tests remain.

---

## Safety

- **Approval gate** (`tools/approval.py`): external actions pause until I approve from Telegram or the dashboard.
- **Credentials** live in a dedicated macOS keychain (`tools/credentials.py`), never in the repo.
- **`.gitignore` is the real guard.** The repo is public, and keychains, browser profiles, Telegram sessions, application data, trade books and media caches all sit in the working directory. They're all ignored, and every `git add` is checked with `git check-ignore` first.
- **Single user:** the Telegram bot ignores every chat but mine.

---

## Running it

```bash
git clone https://github.com/Taran132g/agentic-os.git
cd agentic-os
pip install -r requirements.txt
python3 main.py          # dashboard on http://localhost:8000
```

On my Mac it runs under launchd (`com.taran.pais`) and restarts with `launchctl kickstart -k gui/$(id -u)/com.taran.pais`.

`.env`:

```env
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
VAULT_PATH=/path/to/obsidian/vault
BRIDGE_TOKEN=...          # shared secret for pais_bridge.py (optional)
GITHUB_TOKEN=...          # coding agent (optional)
```

Requires macOS (computer use, keychain), Python 3.11+, and an authenticated [Claude Code](https://github.com/anthropics/claude-code) CLI. RAG needs Ollama with `nomic-embed-text`.

```bash
python3 -m pytest tests     # 138 tests
```

---

## Layout

```
main.py                 queues, workers, WebSocket, scheduler, retry queue
orchestrator.py         general tasks via `claude -p`, lessons + RAG injection
telegram_bot.py         commands, routing buttons, approval callbacks
pais_bridge.py          localhost `claude -p` server for the Oracle backend
*_workflow.py           one module per agent (career, finance, briefing, study, content, coding, vault curator)
job_scout.py, fill_scouted.py, linkedin_internship.py     job search and fill
content_pipeline.py, clip_pipeline.py, clip_enhance.py     video
live_trade_monitor.py, trader_watch/                       trading
tools/                  llm, rag, approval, credentials, pais_browser, computer, vault, market data
dashboard/              local FastAPI dashboard
pais-site/              private site front end (life, trade, poker)
tests/
```

## Stack

Python, asyncio, FastAPI, WebSockets · Claude Code CLI · ChromaDB + Ollama · Playwright (real Chrome channel), PyAutoGUI, AppleScript · python-telegram-bot, Pyrogram · ffmpeg · vanilla JS on Vercel · launchd, systemd on Oracle Cloud.

## License

MIT
