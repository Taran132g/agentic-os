#!/usr/bin/env python3.11
"""
One-shot: log your Telegram account in for trader watch and hand the session to Oracle.

Interactive (your phone number + the code Telegram sends you). Then:
  1. saves the list of channels/groups you're in → data/trader_watch/chats.txt
     (so the 5 traders can be picked by id)
  2. copies the session to Oracle, the ONLY place it will ever run
  3. deletes the Mac copy (two live copies = AUTH_KEY_DUPLICATED = session revoked)

Run once:  python3.11 ~/agentic_os/trader_watch/setup_session.py
"""

import asyncio
import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

SESSION_BASE = str(ROOT / "trader_session")
SESSION_FILE = Path(SESSION_BASE + ".session")
CHATS_FILE = ROOT / "data" / "trader_watch" / "chats.txt"
ORACLE = "ubuntu@129.159.182.210"
SSH_KEY = str(Path.home() / ".ssh" / "oracle_pais.key")
ORACLE_DIR = "/home/ubuntu/agentic-os"


async def login_and_list() -> None:
    from pyrogram import Client
    from pyrogram.enums import ChatType

    SESSION_FILE.unlink(missing_ok=True)
    app = Client(SESSION_BASE, api_id=int(os.environ["TELEGRAM_API_ID"]),
                 api_hash=os.environ["TELEGRAM_API_HASH"])
    print("\n=== Telegram login (phone number, then the code Telegram sends) ===\n")
    async with app:
        me = await app.get_me()
        print(f"\n✅ Logged in as {me.first_name} (@{me.username})\n")
        rows = []
        async for d in app.get_dialogs():
            c = d.chat
            if c.type in (ChatType.CHANNEL, ChatType.SUPERGROUP, ChatType.GROUP):
                rows.append(f"{c.id}\t{c.type.name.lower()}\t{c.title}")
    CHATS_FILE.parent.mkdir(parents=True, exist_ok=True)
    CHATS_FILE.write_text("\n".join(rows) + "\n")
    print(f"Saved {len(rows)} channels/groups → {CHATS_FILE}")


def hand_to_oracle() -> None:
    if not SESSION_FILE.exists():
        sys.exit("✗ No session was created, aborting.")
    print("Copying the session to Oracle (sole holder from now on)...")
    r = subprocess.run(["scp", "-i", SSH_KEY, str(SESSION_FILE),
                        f"{ORACLE}:{ORACLE_DIR}/trader_session.session"])
    if r.returncode != 0:
        sys.exit("✗ scp to Oracle failed; Mac copy kept so you can retry.")
    SESSION_FILE.unlink(missing_ok=True)
    print("Mac copy removed. Oracle is the only holder.\n\n🎉 Done. Tell Claude it's finished.")


if __name__ == "__main__":
    if not (os.environ.get("TELEGRAM_API_ID") and os.environ.get("TELEGRAM_API_HASH")):
        sys.exit("Missing TELEGRAM_API_ID / TELEGRAM_API_HASH in ~/agentic_os/.env")
    asyncio.run(login_and_list())
    hand_to_oracle()
