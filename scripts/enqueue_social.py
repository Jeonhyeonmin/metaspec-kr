#!/usr/bin/env python3
"""자동 발행 직후 X·인스타그램 큐 등록을 운영 엔드포인트에 요청한다."""
import json, os, sys, urllib.request
from pathlib import Path

if os.environ.get("INSTAGRAM_PUBLISHING_ENABLED") == "false":
    print("[auto-publish] instagram_publishing_stopped: 인스타그램 발행 중단, 큐 등록 안 함")
    sys.exit(0)
manifest = Path(__file__).resolve().parents[1] / "src" / "data" / "last-auto-publish.json"
if not manifest.exists():
    print("[auto-publish] 발행 매니페스트 없음, SNS 큐 등록 건너뜀")
    sys.exit(0)
secret = os.environ.get("OPS_CRON_SECRET", "")
if not secret:
    print("[auto-publish] OPS_CRON_SECRET 없음, SNS 큐 등록 실패")
    sys.exit(0)
data = json.loads(manifest.read_text(encoding="utf-8"))
payload = json.dumps({"action": "social_enqueue", **data}).encode("utf-8")
req = urllib.request.Request(
    "https://metaspecdaily.com/api/admin/operations",
    data=payload,
    headers={"content-type": "application/json", "x-ops-secret": secret},
)
try:
    with urllib.request.urlopen(req, timeout=60) as res:
        print("[auto-publish] SNS 큐 등록 결과:", res.read().decode("utf-8")[:1000])
except Exception as exc:
    print(f"[auto-publish] SNS 큐 등록 실패: {exc}")
