from datetime import date
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation


OUTPUT = Path("outputs/Kalender-Konten-Reef-Clipper.xlsx")
OUTPUT.parent.mkdir(parents=True, exist_ok=True)

headers = [
    "Tanggal", "Hari", "Jam unggah", "Platform", "Pilar", "Format",
    "Judul konten", "Hook", "CTA", "Status",
]
rows = [
    [date(2026, 11, 20), "Jumat", "20:00", "TikTok + Instagram Reels", "Deteksi hook", "Video", "Cara Menemukan Hook Video", "Cara menemukan hook tanpa menonton semuanya.", "Coba Reef Clipper", "Ide"],
    [date(2026, 11, 21), "Sabtu", "21:00", "TikTok + Instagram Reels", "Editing berbantuan AI", "Video", "Dari Video Panjang Jadi Shorts", "4 langkah ubah video panjang jadi Shorts.", "Simpan tutorial ini", "Ide"],
    [date(2026, 11, 22), "Minggu", "20:00", "Instagram", "Kemudahan penggunaan", "Carousel", "5 Kesalahan Clipping Pemula", "5 kesalahan pemula saat membuat klip pendek.", "Simpan untuk nanti", "Ide"],
    [date(2026, 11, 23), "Senin", "19:30", "TikTok + Instagram Reels", "Inovasi fitur", "Video", "Satu Video Jadi Banyak Konten", "POV: satu rekaman berubah jadi konten seminggu.", "Lihat demonya", "Ide"],
    [date(2026, 11, 24), "Selasa", "20:30", "TikTok + Instagram Reels", "Deteksi hook", "Video", "Tanda Video Punya Hook Kuat", "3 tanda video kamu punya hook kuat.", "Komentar HOOK", "Ide"],
    [date(2026, 11, 25), "Rabu", "21:00", "Instagram", "Editing berbantuan AI", "Carousel", "Workflow Editing Lebih Cepat", "3 langkah mempercepat workflow editing.", "Simpan workflow ini", "Ide"],
    [date(2026, 11, 26), "Kamis", "20:00", "TikTok + Instagram Reels", "Kemudahan penggunaan", "Video", "Mulai Clipping Tanpa Ribet", "Begini cara pemula mulai clipping lebih cepat.", "Coba sekarang", "Ide"],
    [date(2026, 11, 27), "Jumat", "19:30", "TikTok + Instagram Reels", "Inovasi fitur", "Video", "Reef Clipper untuk Banyak Format", "Cara mengubah satu video jadi banyak konten.", "Klik link di bio", "Ide"],
    [date(2026, 11, 28), "Sabtu", "21:30", "TikTok + Instagram Reels", "Deteksi hook", "Video", "Jangan Potong Video Berdasarkan Feeling", "Stop memotong video hanya berdasarkan feeling.", "Tulis pengalamanmu", "Ide"],
    [date(2026, 11, 29), "Minggu", "20:00", "Instagram", "Editing berbantuan AI", "Carousel", "Cara Membuat Klip Lebih Padat", "Rahasia membuat klip pendek terasa lebih padat.", "Simpan untuk nanti", "Ide"],
    [date(2026, 11, 30), "Senin", "19:00", "TikTok + Instagram Reels", "Kemudahan penggunaan", "Video", "Deadline Editing Tinggal Satu Jam", "POV: deadline upload tinggal satu jam.", "Lihat solusinya", "Ide"],
    [date(2026, 12, 1), "Selasa", "20:30", "TikTok + Instagram Reels", "Inovasi fitur", "Video", "Tiga Fitur untuk Editor Pemula", "3 fitur yang mempercepat workflow editing.", "Coba Reef Clipper", "Ide"],
    [date(2026, 12, 2), "Rabu", "21:00", "Instagram", "Deteksi hook", "Carousel", "Checklist Hook Sebelum Upload", "Jangan upload klip sebelum cek opening-nya.", "Simpan checklist ini", "Ide"],
    [date(2026, 12, 3), "Kamis", "20:00", "TikTok + Instagram Reels", "Editing berbantuan AI", "Video", "Dari Highlight ke Klip Siap Posting", "Video panjangmu punya berapa klip menarik?", "Klik link di bio", "Ide"],
]

wb = Workbook()
ws = wb.active
ws.title = "Kalender Konten"
ws.sheet_view.showGridLines = False
ws.freeze_panes = "A2"
ws.append(headers)
for row in rows:
    ws.append(row)

header_fill = PatternFill("solid", fgColor="0A0A0F")
header_font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
body_font = Font(name="Arial", size=10, color="111827")
thin = Side(style="thin", color="D9D9D9")
border = Border(left=thin, right=thin, top=thin, bottom=thin)

for cell in ws[1]:
    cell.fill = header_fill
    cell.font = header_font
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    cell.border = border
for row in ws.iter_rows(min_row=2, max_row=15, min_col=1, max_col=10):
    for cell in row:
        cell.font = body_font
        cell.alignment = Alignment(horizontal="center" if cell.column <= 6 or cell.column == 10 else "left", vertical="center", wrap_text=True)
        cell.border = border
    row[0].number_format = "dd mmm yyyy"

widths = {"A": 14, "B": 11, "C": 12, "D": 24, "E": 23, "F": 12, "G": 30, "H": 36, "I": 22, "J": 14}
for col, width in widths.items():
    ws.column_dimensions[col].width = width
ws.row_dimensions[1].height = 34
for i in range(2, 16):
    ws.row_dimensions[i].height = 30

ws.auto_filter.ref = "A1:J15"
validation = DataValidation(type="list", formula1='"Ide,Produksi,Terjadwal,Terbit"', allow_blank=False)
ws.add_data_validation(validation)
validation.add("J2:J15")
ws.conditional_formatting.add("J2:J15", FormulaRule(formula=['J2="Ide"'], fill=PatternFill("solid", fgColor="EDE9FE"), font=Font(color="5B21B6")))

wb.save(OUTPUT)

check = load_workbook(OUTPUT, data_only=False)
sheet = check["Kalender Konten"]
assert sheet.max_row == 15 and sheet.max_column == 10
assert sum(1 for r in range(2, 16) if sheet.cell(r, 6).value == "Video") == 10
assert sum(1 for r in range(2, 16) if sheet.cell(r, 6).value == "Carousel") == 4
assert all(sheet.cell(r, 10).value == "Ide" for r in range(2, 16))
print(f"Created {OUTPUT} with {sheet.max_row - 1} content rows.")
