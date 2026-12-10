#!/usr/bin/env python
"""email-blaster Excel macro import bridge.

Reads an .xlsx workbook; each sheet is one macro slot. First column = items.
Writes a normalized JSON slotPool to the output path.

Usage:
    python excel_import.py <xlsx> <slotOrderJson> <sheetMappingJson> <outJson>
"""
import json
import sys

try:
    from openpyxl import load_workbook
except ImportError:
    try:
        from openpyxl import load_workbook  # noqa: F401
    except Exception:
        print(json.dumps({"error": "openpyxl not available"}))
        sys.exit(2)


def main():
    if len(sys.argv) < 5:
        print(json.dumps({"error": "usage: excel_import.py <xlsx> <slotOrder> <mapping> <out>"}))
        sys.exit(1)
    xlsx_path, slot_order_json, mapping_json, out_path = sys.argv[1:5]
    try:
        slot_order = json.loads(slot_order_json)
        sheet_mapping = json.loads(mapping_json)
    except Exception as exc:
        print(json.dumps({"error": f"bad json args: {exc}"}))
        sys.exit(1)

    wb = load_workbook(xlsx_path, read_only=True, data_only=True)
    slots = {}
    for slot in slot_order:
        # match by explicit sheet name mapping first, else by slot name, else sheet index
        sheet_name = None
        if slot in sheet_mapping:
            sheet_name = sheet_mapping[slot]
        elif slot in wb.sheetnames:
            sheet_name = slot
        else:
            # fall back to position among sheets (slot order list index)
            idx = slot_order.index(slot)
            if idx < len(wb.sheetnames):
                sheet_name = wb.sheetnames[idx]
        if not sheet_name:
            slots[slot] = []
            continue
        ws = wb[sheet_name]
        items = []
        for row in ws.iter_rows(min_col=1, max_col=1, values_only=True):
            val = row[0]
            if val is not None and str(val).strip():
                items.append(str(val).strip())
        slots[slot] = items
    wb.close()

    with open(out_path, 'w', encoding='utf-8') as fh:
        json.dump(slots, fh, ensure_ascii=False)
    print(json.dumps({"ok": True, "slotCounts": {k: len(v) for k, v in slots.items()}}))


if __name__ == '__main__':
    main()