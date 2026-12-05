"""Generate SYNTHETIC test images for E2E tests (no real app screenshots / evidence).

Run: backend/.venv/Scripts/python scripts/make_e2e_fixtures.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "frontend" / "e2e" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)

# Portrait "phone screenshot": 540x1170, light grey body, blue header, product rows.
img = Image.new("RGB", (540, 1170), (241, 245, 249))
d = ImageDraw.Draw(img)
d.rectangle([0, 0, 539, 89], fill=(37, 99, 235))  # header
for i in range(6):
    top = 130 + i * 160
    d.rectangle([24, top, 515, top + 130], fill=(255, 255, 255), outline=(203, 213, 225))
    d.rectangle([40, top + 15, 140, top + 115], fill=(148, 163, 184))  # thumbnail
img.save(OUT / "phone-portrait.png")

# Same screen with a defect, for compare-mode E2E: red error toast + a changed status-bar "clock".
bad = img.copy()
bd = ImageDraw.Draw(bad)
bd.rectangle([100, 900, 440, 960], fill=(220, 38, 38))  # toast (x100~440, y900~960)
bd.rectangle([440, 12, 520, 32], fill=(255, 255, 255))  # status bar clock change (top 4% = 47px)
bad.save(OUT / "phone-portrait-defect.png")

# Landscape image to cover the other orientation.
land = Image.new("RGB", (1600, 900), (250, 250, 250))
ImageDraw.Draw(land).rectangle([100, 100, 700, 500], fill=(34, 197, 94))
land.save(OUT / "desktop-landscape.jpg", quality=90)

# A text file pretending to be a PNG.
(OUT / "not-an-image.png").write_bytes(b"this is plain text, not a PNG\n")
print("fixtures ->", OUT)
