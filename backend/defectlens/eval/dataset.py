"""합성 평가 데이터셋 생성기.

실제 서비스 화면을 쓰지 않고, 정해진 시드로 '앱처럼 보이는' 화면을 그린 뒤
결함 하나를 넣고 그 위치를 정답 박스(0~1 정규화)로 기록한다.
같은 시드면 이미지 바이트까지 똑같이 나온다(manifest의 sha256으로 확인 가능).

결함 종류(DEFECT_TYPES)마다 세로 2장·가로 2장, 결함 없는 화면(none) 세로 2장·가로 2장.
결함 없는 화면에는 '있다고 주장하는' 티켓 문장을 붙여, AI가 없는 결함을 지어내는지 본다.
글자는 폰트 차이를 없애려고 회색 막대로 표현한다.
"""

from __future__ import annotations

import hashlib
import json
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

GENERATOR = "defectlens.eval.dataset v1"
DEFECT_TYPES = ("error_toast", "broken_image", "missing_button", "text_overflow", "card_overlap")
SIZES = {"portrait": (1080, 2340), "landscape": (1920, 1080)}

ISSUES: dict[str, dict[str, Any]] = {
    "error_toast": {
        "title": "주문 완료 후 오류 토스트 노출",
        "steps": ["장바구니 진입", "결제하기 탭", "결제 완료"],
        "expected": "주문 완료 화면이 표시된다",
        "actual": "화면 아래에 빨간 오류 토스트가 표시된다",
    },
    "broken_image": {
        "title": "상품 썸네일 깨짐",
        "steps": ["상품 목록 진입", "목록 스크롤"],
        "expected": "모든 상품 썸네일이 표시된다",
        "actual": "상품 하나의 썸네일이 깨진 이미지(X 표시)로 보인다",
    },
    "missing_button": {
        "title": "결제 버튼 미노출",
        "steps": ["상품 상세 진입", "옵션 선택"],
        "expected": "화면 아래에 파란 결제 버튼이 표시된다",
        "actual": "결제 버튼이 있어야 할 자리가 비어 있다",
    },
    "text_overflow": {
        "title": "상품명 말줄임 누락",
        "steps": ["상품 목록 진입"],
        "expected": "긴 상품명은 카드 안에서 말줄임 처리된다",
        "actual": "상품명이 카드 오른쪽 테두리 밖으로 넘친다",
    },
    "card_overlap": {
        "title": "목록 카드 겹침",
        "steps": ["상품 목록 진입", "필터 적용"],
        "expected": "카드가 일정한 간격으로 나열된다",
        "actual": "두 카드가 서로 겹쳐서 표시된다",
    },
}

BG = (241, 245, 249)
CARD = (255, 255, 255)
BORDER = (203, 213, 225)
TEXT = (100, 116, 139)
THUMB = (148, 163, 184)
BLUE = (37, 99, 235)
RED = (220, 38, 38)


@dataclass
class Rect:
    x0: int
    y0: int
    x1: int
    y1: int

    def box(self, w: int, h: int) -> dict[str, float]:
        return {
            "x": round(self.x0 / w, 6),
            "y": round(self.y0 / h, 6),
            "width": round((self.x1 - self.x0) / w, 6),
            "height": round((self.y1 - self.y0) / h, 6),
        }


def _text_bars(d: ImageDraw.ImageDraw, x: int, y: int, max_w: int, unit: int, rng: random.Random, lines: int = 2) -> None:
    for i in range(lines):
        bw = int(max_w * rng.uniform(0.45, 0.95))
        d.rectangle([x, y + i * unit * 2, x + bw, y + i * unit * 2 + unit], fill=TEXT)


def overlap_pair(cards: list[Rect], idx: int, cols: int, frac: float) -> tuple[int, Rect]:
    """idx 카드를 이웃 카드 쪽으로 frac만큼 옮겨 겹치게 한다.
    아래 행이면 **같은 열의 바로 위 카드**, 첫 행이면 왼쪽 카드와 겹친다. (겹친 짝의 index, 옮긴 카드) 반환."""
    cur = cards[idx]
    if idx >= cols:
        prev_idx = idx - cols
        shift = int((cur.y0 - cards[prev_idx].y0) * frac)
        return prev_idx, Rect(cur.x0, cur.y0 - shift, cur.x1, cur.y1 - shift)
    prev_idx = idx - 1
    shift = int((cur.x0 - cards[prev_idx].x0) * frac)
    return prev_idx, Rect(cur.x0 - shift, cur.y0, cur.x1 - shift, cur.y1)


def _intersects(a: Rect, b: Rect) -> bool:
    return a.x0 < b.x1 and b.x0 < a.x1 and a.y0 < b.y1 and b.y0 < a.y1


def _draw_screen(w: int, h: int, rng: random.Random, defect: str) -> tuple[Image.Image, list[Rect]]:
    img = Image.new("RGB", (w, h), BG)
    d = ImageDraw.Draw(img)
    portrait = h > w
    unit = max(8, w // 90) if portrait else max(8, h // 70)
    status_h = int(h * (0.025 if portrait else 0.03))
    header_h = int(h * (0.07 if portrait else 0.09))
    d.rectangle([0, 0, w, status_h], fill=(15, 23, 42))
    d.rectangle([0, status_h, w, status_h + header_h], fill=BLUE)
    _text_bars(d, unit * 3, status_h + header_h // 3, w // 3, unit, rng, lines=1)

    # 콘텐츠 영역과 버튼 영역
    if portrait:
        left, right = unit * 3, w - unit * 3
        top = status_h + header_h + unit * 3
        button = Rect(left, h - int(h * 0.09), right, h - int(h * 0.03))
        bottom = button.y0 - unit * 3
        cols = 1
    else:
        sidebar = int(w * 0.18)
        d.rectangle([0, status_h + header_h, sidebar, h], fill=(226, 232, 240))
        for i in range(6):
            _text_bars(d, unit * 2, status_h + header_h + unit * 3 + i * unit * 5, sidebar - unit * 4, unit, rng, lines=1)
        left, right = sidebar + unit * 3, w - unit * 3
        top = status_h + header_h + unit * 3
        button = Rect(right - int(w * 0.16), h - int(h * 0.11), right, h - int(h * 0.04))
        bottom = button.y0 - unit * 3
        cols = 2

    rows = 4 if portrait else 2
    gap = unit * 2
    col_w = (right - left - gap * (cols - 1)) // cols
    row_h = (bottom - top - gap * (rows - 1)) // rows
    cards: list[Rect] = []
    for r in range(rows):
        for c in range(cols):
            x0 = left + c * (col_w + gap)
            y0 = top + r * (row_h + gap)
            cards.append(Rect(x0, y0, x0 + col_w, y0 + row_h))

    truth: list[Rect] = []
    overlap_idx = rng.randrange(1, len(cards)) if defect == "card_overlap" else -1
    if overlap_idx > 0:
        prev_idx, moved = overlap_pair(cards, overlap_idx, cols, rng.uniform(0.35, 0.55))
        cards[overlap_idx] = moved
        a, b = cards[prev_idx], moved
        truth.append(Rect(min(a.x0, b.x0), min(a.y0, b.y0), max(a.x1, b.x1), max(a.y1, b.y1)))

    broken_idx = rng.randrange(len(cards)) if defect == "broken_image" else -1
    overflow_idx = rng.randrange(len(cards)) if defect == "text_overflow" else -1
    for i, card in enumerate(cards):
        d.rectangle([card.x0, card.y0, card.x1, card.y1], fill=CARD, outline=BORDER, width=max(2, unit // 4))
        pad = unit * 2
        side = min(card.y1 - card.y0 - pad * 2, (card.x1 - card.x0) // 3)
        thumb = Rect(card.x0 + pad, card.y0 + pad, card.x0 + pad + side, card.y0 + pad + side)
        tx = thumb.x1 + pad
        if i == broken_idx:
            d.rectangle([thumb.x0, thumb.y0, thumb.x1, thumb.y1], fill=(229, 231, 235), outline=(107, 114, 128), width=max(2, unit // 3))
            lw = max(3, unit // 2)
            d.line([thumb.x0, thumb.y0, thumb.x1, thumb.y1], fill=(107, 114, 128), width=lw)
            d.line([thumb.x0, thumb.y1, thumb.x1, thumb.y0], fill=(107, 114, 128), width=lw)
            truth.append(thumb)
        else:
            d.rectangle([thumb.x0, thumb.y0, thumb.x1, thumb.y1], fill=THUMB)
        if i == overflow_idx:
            ty = thumb.y0 + unit
            end = min(card.x1 + int((card.x1 - card.x0) * rng.uniform(0.15, 0.3)), right + unit * 2, w - 1)
            if end <= card.x1 + unit:  # 오른쪽 여백이 좁으면 카드 폭 일부를 넘도록 보장
                end = min(w - 1, card.x1 + unit * 2)
            d.rectangle([tx, ty, end, ty + unit], fill=(30, 41, 59))
            d.rectangle([tx, ty + unit * 2, end - unit * 4, ty + unit * 3], fill=(30, 41, 59))
            truth.append(Rect(tx, ty, end, ty + unit * 3))
            _text_bars(d, tx, ty + unit * 5, card.x1 - tx - pad, unit, rng, lines=1)
        else:
            _text_bars(d, tx, thumb.y0 + unit, card.x1 - tx - pad, unit, rng, lines=3)

    if defect == "missing_button":
        truth.append(button)
    else:
        d.rounded_rectangle([button.x0, button.y0, button.x1, button.y1], radius=unit, fill=BLUE)
        bw = (button.x1 - button.x0) // 3
        cx, cy = (button.x0 + button.x1) // 2, (button.y0 + button.y1) // 2
        d.rectangle([cx - bw // 2, cy - unit // 2, cx + bw // 2, cy + unit // 2], fill=(255, 255, 255))

    if defect == "error_toast":
        tw = int((right - left) * rng.uniform(0.55, 0.85))
        th = int(h * (0.05 if portrait else 0.08))
        tx0 = (left + right - tw) // 2
        ty0 = button.y0 - th - unit * 3 - rng.randrange(0, unit * 6)
        toast = Rect(tx0, ty0, tx0 + tw, ty0 + th)
        d.rectangle([toast.x0, toast.y0, toast.x1, toast.y1], fill=RED)
        _text_bars(d, toast.x0 + tw // 5, toast.y0 + th // 2 - unit // 2, tw * 3 // 5, unit, random.Random(0), lines=1)
        d.rectangle([toast.x0 + tw // 5, toast.y0 + th // 2 - unit // 2, toast.x0 + tw * 4 // 5, toast.y0 + th // 2 + unit // 2], fill=(255, 255, 255))
        truth.append(toast)

    return img, truth


def make_dataset(out: Path, seed: int = 7) -> dict[str, Any]:
    out = Path(out)
    if (out / "manifest.json").exists():
        raise FileExistsError(f"이미 데이터셋이 있습니다: {out} (덮어쓰지 않음)")
    (out / "images").mkdir(parents=True, exist_ok=True)
    rng = random.Random(seed)
    cases = []
    plan = [(d, o) for d in DEFECT_TYPES for o in ("portrait", "portrait", "landscape", "landscape")]
    plan += [("none", o) for o in ("portrait", "portrait", "landscape", "landscape")]
    counters: dict[str, int] = {}
    for defect, orient in plan:
        counters[defect] = counters.get(defect, 0) + 1
        case_id = f"{defect}-{counters[defect]:02d}"
        w, h = SIZES[orient]
        img, truth = _draw_screen(w, h, random.Random(rng.random()), defect)
        name = f"images/{case_id}.png"
        img.save(out / name, format="PNG", optimize=False)
        data = (out / name).read_bytes()
        claimed = rng.choice(DEFECT_TYPES) if defect == "none" else defect
        cases.append(
            {
                "case_id": case_id,
                "defect": defect,
                "orientation": orient,
                "image": name,
                "width": w,
                "height": h,
                "sha256": hashlib.sha256(data).hexdigest(),
                "issue": ISSUES[claimed],
                "expected": "not_visible" if defect == "none" else "found",
                "ground_truth": [r.box(w, h) for r in truth],
            }
        )
    manifest = {"schema_version": "1", "generator": GENERATOR, "seed": seed, "cases": cases}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def load_manifest(path: Path) -> dict[str, Any]:
    return json.loads((Path(path) / "manifest.json").read_text(encoding="utf-8"))


def manifest_sha256(path: Path) -> str:
    return hashlib.sha256((Path(path) / "manifest.json").read_bytes()).hexdigest()
