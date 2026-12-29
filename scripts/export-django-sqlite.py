import json
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
db_path = root / "backend" / "db.sqlite3"
out_path = root / "database" / "django-export.json"

if not db_path.exists():
    raise SystemExit(f"SQLite source database not found: {db_path}")

con = sqlite3.connect(db_path)
con.row_factory = sqlite3.Row

tables = [
    "auth_user",
    "archive_studentprofile",
    "archive_faculty",
    "archive_department",
    "archive_academiclevel",
    "archive_semester",
    "archive_academicsession",
    "archive_course",
    "archive_courseoffering",
    "archive_academicresource",
    "archive_resourceapproval",
    "archive_subscriptionplan",
    "archive_subscription",
    "archive_paymenttransaction",
    "archive_paymentwebhookevent",
    "archive_platformsettings",
    "archive_auditlog",
]

exported = {}
for table in tables:
    exists = con.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    if not exists:
        continue
    rows = con.execute(f'SELECT * FROM "{table}"').fetchall()
    exported[table] = [dict(row) for row in rows]

out_path.parent.mkdir(parents=True, exist_ok=True)
out_path.write_text(json.dumps(exported, indent=2, default=str), encoding="utf-8")
print(f"Exported {sum(len(v) for v in exported.values())} records to {out_path}")
