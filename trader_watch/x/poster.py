"""
Post to X (API v2, OAuth 1.0a user context). Stays off until all four keys are in .env
AND X_AUTOPOST=1; until then the runner only sends drafts to Telegram.

  X_API_KEY / X_API_SECRET           the app's consumer key + secret
  X_ACCESS_TOKEN / X_ACCESS_SECRET   the account's token (generate with read+write permission)
"""

import base64
import hashlib
import hmac
import os
import secrets
import time
from urllib.parse import quote

import httpx

TWEETS_URL = "https://api.x.com/2/tweets"
KEYS = ("X_API_KEY", "X_API_SECRET", "X_ACCESS_TOKEN", "X_ACCESS_SECRET")


def _enc(s: str) -> str:
    return quote(str(s), safe="~-._")


def credentials() -> dict | None:
    creds = {k: os.environ.get(k, "").strip() for k in KEYS}
    return creds if all(creds.values()) else None


def autopost_enabled() -> bool:
    return credentials() is not None and os.environ.get("X_AUTOPOST") == "1"


def oauth_header(method: str, url: str, creds: dict, extra_params: dict | None = None,
                 nonce: str | None = None, timestamp: str | None = None) -> str:
    """RFC 5849 HMAC-SHA1 header. A JSON body is not signed; form/query params go in extra_params."""
    oauth = {"oauth_consumer_key": creds["X_API_KEY"], "oauth_nonce": nonce or secrets.token_hex(16),
             "oauth_signature_method": "HMAC-SHA1", "oauth_timestamp": timestamp or str(int(time.time())),
             "oauth_token": creds["X_ACCESS_TOKEN"], "oauth_version": "1.0"}
    params = {**oauth, **(extra_params or {})}
    param_str = "&".join(f"{k}={v}" for k, v in sorted((_enc(k), _enc(v)) for k, v in params.items()))
    base = "&".join((method.upper(), _enc(url), _enc(param_str)))
    key = f"{_enc(creds['X_API_SECRET'])}&{_enc(creds['X_ACCESS_SECRET'])}"
    sig = base64.b64encode(hmac.new(key.encode(), base.encode(), hashlib.sha1).digest()).decode()
    fields = {**oauth, "oauth_signature": sig}
    return "OAuth " + ", ".join(f'{_enc(k)}="{_enc(v)}"' for k, v in sorted(fields.items()))


def post(text: str, creds: dict, reply_to: str | None = None) -> str:
    """Publish one tweet; returns its id. Raises httpx.HTTPStatusError with X's reason on failure."""
    body = {"text": text, **({"reply": {"in_reply_to_tweet_id": reply_to}} if reply_to else {})}
    r = httpx.post(TWEETS_URL, json=body, timeout=30,
                   headers={"Authorization": oauth_header("POST", TWEETS_URL, creds)})
    r.raise_for_status()
    return r.json()["data"]["id"]
