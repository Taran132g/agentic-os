"""
results.json -> one self-contained HTML report (the Artifact page).

  python3.11 -m trader_watch.multiyear.report <out.html> [verdict.html]

verdict.html is a short hand-written HTML fragment (the conclusion in plain words);
every number on the page comes from results.json.
"""

import json
import sys
from pathlib import Path

from trader_watch.multiyear.run import RESULTS_FILE

SECTIONS = [  # (results key, tab label, note)
    ("OOS_A (2025)", "2025", "Out of sample · Dr. Profit, Titan, Gauls, Cash"),
    ("OOS_B (2022-2024, Dr. Profit)", "2022–24", "Out of sample · Dr. Profit only (the other channels start Dec 2024)"),
    ("FWD (fit 2025 -> trade last 12m)", "Last 12m · forward", "Weights fit on 2025, then traded on the last 12 months"),
    ("TRAIN (in-sample)", "Last 12m · in-sample", "The window the model was fit on: optimistic by construction"),
]
CURVES = ("full_model", "weights_only", "copy_everyone")


def _strip(r: dict) -> dict:
    return {k: v for k, v in r.items() if k != "curve"}


def payload(res: dict) -> dict:
    sections = []
    for key, label, note in SECTIONS:
        body = res.get(key)
        if not body:
            continue
        strats = {name: {risk: _strip(v) for risk, v in rr.items()} for name, rr in body.items() if name != "btc_buy_hold"}
        curves = {risk: {name: body[name][risk]["curve"] for name in CURVES if name in body}
                  for risk in ("risk_1pct", "risk_2pct")}
        for risk in curves:
            curves[risk]["btc_buy_hold"] = body["btc_buy_hold"]["curve"]
        sections.append({"key": key, "label": label, "note": note, "strategies": strats,
                         "btc": _strip(body["btc_buy_hold"]), "curves": curves})
    card = res["model_trained_on_last_12m"]
    return {"generated_at": res["generated_at"], "calls": res["calls"], "status": res["status"],
            "windows": res["windows"], "sections": sections, "model": card,
            "fwd_model": res.get("model_trained_on_2025"), "window_traders": res.get("window_traders", {}),
            "per_year": res["per_year"], "sensitivity": res.get("sensitivity", {})}


def render(res: dict, verdict: str) -> str:
    data = json.dumps(payload(res), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return TEMPLATE_FILE.read_text().replace("<!--VERDICT-->", verdict).replace("/*DATA*/null", data)


TEMPLATE_FILE = Path(__file__).with_name("report_template.html")


def main() -> None:
    out = Path(sys.argv[1])
    verdict = Path(sys.argv[2]).read_text() if len(sys.argv) > 2 else ""
    out.write_text(render(json.loads(RESULTS_FILE.read_text()), verdict))
    print(f"wrote {out} ({out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
