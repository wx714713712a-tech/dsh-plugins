#!/usr/bin/env python
"""email-blaster macro writer bridge.

Writes a slotPool JSON (7 slots × N sentences) into an .xlsx workbook,
one sheet per slot, one sentence per row in the first column.

Usage:
    python write_macros.py <slotsJson> <outXlsx>
"""
import json
import sys

try:
    from openpyxl import Workbook
except ImportError:
    print(json.dumps({"error": "openpyxl not available"}))
    sys.exit(2)


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"error": "usage: write_macros.py <slotsJson> <outXlsx>"}))
        sys.exit(1)
    slots_json, out_path = sys.argv[1], sys.argv[2]
    try:
        slots = json.loads(slots_json)
    except Exception as exc:
        print(json.dumps({"error": f"bad slots json: {exc}"}))
        sys.exit(1)

    wb = Workbook()
    wb.remove(wb.active)
    counts = {}
    for slot, items in slots.items():
        if not isinstance(items, list):
            continue
        ws = wb.create_sheet(slot)
        for i, item in enumerate(items):
            ws.cell(row=i + 1, column=1, value=str(item).strip())
        counts[slot] = len(items)
    wb.save(out_path)
    print(json.dumps({"ok": True, "counts": counts, "path": out_path}))


if __name__ == "__main__":
    main()