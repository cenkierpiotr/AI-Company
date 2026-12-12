#!/usr/bin/env python3
"""Deterministyczny generator fixtures importu PO (uruchamiany recznie, wynik jest w repo)."""
import zipfile

def nip(prefix9: str) -> str:
    w = [6, 5, 7, 2, 3, 4, 5, 6, 7]
    for last in range(10):
        s = prefix9 + str(last)
        if sum(int(c) * k for c, k in zip(prefix9, w)) % 11 == last:
            return s
    raise ValueError(prefix9)

def valid_nip(seed: int) -> str:
    n = seed
    while True:
        p = str(100000000 + n)
        w = [6, 5, 7, 2, 3, 4, 5, 6, 7]
        r = sum(int(c) * k for c, k in zip(p, w)) % 11
        if r != 10:
            return p + str(r)
        n += 1

NIPS = [valid_nip(s) for s in (234567, 345678, 456789)]
HEAD = "po_number,line_no,sku,qty,unit,unit_price,order_date,supplier_nip"

def write(name, text, enc="utf-8"):
    with open(name, "wb") as f:
        f.write(text.encode(enc))

# 1) maly poprawny plik
rows = [HEAD,
  f"PO-2026-0001,1,SKU-100,10,szt,12.50,2026-11-01,{NIPS[0]}",
  f"PO-2026-0001,2,SKU-200,2.5,kg,99.90,2026-11-01,{NIPS[0]}",
  f"PO-2026-0002,1,SKU-300,100,szt,1.05,2026-11-15,{NIPS[1]}",
  f"PO-2026-0003,1,SKU-100,4,szt,12.50,2026-11-20,",
]
write("po-valid.csv", "\n".join(rows) + "\n")

# 2) 500 wierszy, 30 blednych
bad_kinds = (["date"] * 6 + ["qty"] * 6 + ["sku"] * 5 + ["price"] * 5 + ["ponum"] * 4 + ["nip"] * 4)
assert len(bad_kinds) == 30
bad_at = {}  # indeks wiersza danych (0..499) -> rodzaj
for i, k in enumerate(bad_kinds):
    bad_at[7 + i * 16] = k  # rozsiane rownomiernie
lines = [HEAD]
po_i = 0
line_i = 0
lines_in_po = 0
target = 1
for r in range(500):
    if lines_in_po >= target:
        po_i += 1
        lines_in_po = 0
        target = 1 + (po_i % 3)
    lines_in_po += 1
    po = f"PO-2026-{1000 + po_i:04d}"
    ln = lines_in_po
    sku = f"SKU-{(r % 40) + 1:03d}"
    qty = str(1 + (r % 25))
    price = f"{5 + (r % 90)}.{(r * 7) % 100:02d}"
    date = f"2026-{1 + (po_i % 12):02d}-{1 + (po_i % 28):02d}"
    n = NIPS[po_i % 3]
    k = bad_at.get(r)
    if k == "date": date = "2026-13-45"
    elif k == "qty": qty = "-3" if r % 2 else "abc"
    elif k == "sku": sku = ""
    elif k == "price": price = "12.345"
    elif k == "ponum": po = ""
    elif k == "nip": n = n[:9] + str((int(n[9]) + 1) % 10)
    lines.append(f"{po},{ln},{sku},{qty},szt,{price},{date},{n}")
write("po-500-with-30-errors.csv", "\n".join(lines) + "\n")

# 3) CP1250, srednik, przecinek dziesietny, daty DD.MM.YYYY, polskie znaki
cp = ["Numer zamówienia;Lp;Indeks;Ilość;J.m.;Cena jedn.;Data zamówienia;NIP dostawcy",
  f"ZAM/2026/001;1;ŻÓŁĆ-01;10;szt;12,50;01.11.2026;{NIPS[0]}",
  f"ZAM/2026/001;2;GĘŚLA-02;2,5;kg;99,90;01.11.2026;{NIPS[0]}",
  f"ZAM/2026/002;1;ŁĄKA-03;100;szt;1,05;15.11.2026;{NIPS[1]}",
  f"ZAM/2026/003;1;ŹDŹBŁO-04;4;szt;12,50;31.02.2026;{NIPS[1]}",
]
write("po-cp1250-semicolon.csv", "\r\n".join(cp) + "\r\n", "cp1250")

# 4) przyjecia
gr = ["gr_number,po_number,line_no,sku,qty,unit,receipt_date",
  "PZ-2026-0001,PO-2026-0001,1,SKU-100,10,szt,2026-11-05",
  "PZ-2026-0001,PO-2026-0001,2,SKU-200,2.5,kg,2026-11-05",
  "PZ-2026-0002,PO-2026-0002,1,SKU-300,60,szt,2026-11-18",
  "PZ-2026-0003,PO-2026-0002,1,SKU-300,0.00001,szt,2026-11-19",
]
write("gr-valid.csv", "\n".join(gr) + "\n")

# 5) XLSX (inlineStr + liczby + numer seryjny daty Excela)
def cell(ref, v):
    if isinstance(v, (int, float)):
        return f'<c r="{ref}"><v>{v}</v></c>'
    esc = v.replace("&", "&amp;").replace("<", "&lt;")
    return f'<c r="{ref}" t="inlineStr"><is><t>{esc}</t></is></c>'
xrows = [
  ["po_number", "line_no", "sku", "qty", "unit", "unit_price", "order_date", "supplier_nip"],
  ["PO-X-1", 1, "SKU-1", 10, "szt", 12.5, 46327, NIPS[0]],   # 46327 = 2026-11-01
  ["PO-X-1", 2, "SKU-2", 2.5, "kg", 99.9, 46327, NIPS[0]],
  ["PO-X-2", 1, "SKU-3", 5, "szt", 1.05, "2026-11-15", NIPS[1]],
]
sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
for ri, row in enumerate(xrows, 1):
    sheet += f'<row r="{ri}">' + "".join(cell(f"{chr(65 + ci)}{ri}", v) for ci, v in enumerate(row)) + "</row>"
sheet += "</sheetData></worksheet>"
with zipfile.ZipFile("po-valid.xlsx", "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    z.writestr("xl/workbook.xml", '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="PO" sheetId="1" r:id="rId1"/></sheets></workbook>')
    z.writestr("xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr("xl/worksheets/sheet1.xml", sheet)
