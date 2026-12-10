#!/usr/bin/env python3
"""Write a rows JSON file to a minimal .xlsx with no third-party packages.

argv: <rowsJsonPath> <outXlsx> <sheetName>
rows JSON: array of flat objects; headers = keys of the first row (in order).
"""
import json
import sys
import zipfile
from xml.sax.saxutils import escape

SEP = '&'


def col_name(i):
    s = ''
    n = i + 1
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def sheet_xml(headers, rows):
    parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
             '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
             '<sheetData>']
    def row_xml(r, values):
        cells = []
        for c, val in enumerate(values):
            text = '' if val is None else str(val)
            cells.append('<c r="%s%d" t="inlineStr"><is><t>%s</t></is></c>'
                         % (col_name(c), r, escape(text)))
        return '<row r="%d">%s</row>' % (r, ''.join(cells))
    parts.append(row_xml(1, headers))
    for idx, row in enumerate(rows, start=2):
        parts.append(row_xml(idx, [row.get(h, '') for h in headers]))
    parts.append('</sheetData></worksheet>')
    return ''.join(parts)


def main():
    src, out, sheet = sys.argv[1], sys.argv[2], (sys.argv[3] if len(sys.argv) > 3 else 'Sheet1')
    with open(src, 'r', encoding='utf-8-sig') as f:
        data = json.load(f)
    if isinstance(data, dict):
        headers = [str(c) for c in (data.get('cols') or [])]
        raw_rows = data.get('rows') or []
        if raw_rows and isinstance(raw_rows[0], list):
            rows = [dict(zip(headers, r)) for r in raw_rows]
        else:
            rows = raw_rows
        if not headers and rows:
            headers = list(rows[0].keys())
    elif isinstance(data, list):
        rows = data
        headers = list(rows[0].keys()) if rows else ['（空）']
    else:
        raise SystemExit('rows JSON must be an array or {cols, rows}')
    content_types = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>'''
    rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>'''
    workbook = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                '<sheets><sheet name="%s" sheetId="1" r:id="rId1"/></sheets></workbook>'
                % escape(sheet[:31] or 'Sheet1'))
    wb_rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>'''
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', content_types)
        z.writestr('_rels/.rels', rels)
        z.writestr('xl/workbook.xml', workbook)
        z.writestr('xl/_rels/workbook.xml.rels', wb_rels)
        z.writestr('xl/worksheets/sheet1.xml', sheet_xml(headers, rows))
    print(json.dumps({'ok': True, 'rows': len(rows), 'path': out}, ensure_ascii=False))


if __name__ == '__main__':
    main()
