#!/usr/bin/env python
"""email-blaster recipient import bridge.

Reads a recipient list from CSV or Excel and writes normalized rows (JSON)
to the output path. Dialect-tolerant: handles UTF-8 BOM, GBK fallback,
leading/trailing whitespace, and common header aliases.

Usage:
    python recipient_import.py <file> <outJson>
"""
import csv
import json
import os
import sys


def _read_rows(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.xlsx', '.xlsm'):
        from openpyxl import load_workbook
        wb = load_workbook(path, read_only=True, data_only=True)
        ws = wb.active
        headers = None
        rows = []
        for row in ws.iter_rows(values_only=True):
            if headers is None:
                headers = [str(c).strip() if c is not None else '' for c in row]
                continue
            rows.append(dict(zip(headers, row)))
        wb.close()
        return rows
    # CSV / TXT
    encodings = ['utf-8-sig', 'gbk', 'utf-8']
    last_err = None
    for enc in encodings:
        try:
            with open(path, 'r', encoding=enc, newline='') as fh:
                reader = csv.reader(fh)
                rows = []
                headers = None
                for line in reader:
                    if not line:
                        continue
                    if headers is None:
                        headers = [h.strip() for h in line]
                        continue
                    # pad/slice to header count; merge any extra cells into the last column
                    cells = list(line)
                    if len(cells) > len(headers):
                        # extra cells beyond headers go into the last header cell (e.g. 农机,特种车辆 → industry 列)
                        cells = cells[:len(headers) - 1] + [','.join(cells[len(headers) - 1:])]
                    row = {}
                    for idx, h in enumerate(headers):
                        row[h] = (cells[idx].strip() if idx < len(cells) and cells[idx] is not None else '')
                    rows.append(row)
            return rows
        except UnicodeDecodeError as exc:
            last_err = exc
            continue
        except Exception as exc:
            last_err = exc
            break
    raise RuntimeError(f'cannot read {path}: {last_err}')


def main():
    if len(sys.argv) < 3:
        print(json.dumps({'error': 'usage: recipient_import.py <file> <out>'}))
        sys.exit(1)
    path, out_path = sys.argv[1:3]
    try:
        rows = _read_rows(path)
        with open(out_path, 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False)
        print(json.dumps({'ok': True, 'rows': len(rows)}))
    except Exception as exc:
        print(json.dumps({'error': str(exc)}))
        sys.exit(1)


if __name__ == '__main__':
    main()