"""Stage 3 (scanned and mixed pages): OCR with RapidOCR, turned into the same positioned lines as text-layer pages.

- Scanned pages are rendered and read whole; on mixed pages only the large images are read, and OCR text that
  overlaps the existing text layer is dropped.
- OCR is slow on a CPU (measured ~8.5 s per text-heavy page on 8 cores; running pages in parallel does not help
  because the engine already uses every core), so results are cached per file hash + page + settings: a
  document is read once, later runs take seconds. Cache folder: $RFP_CACHE_DIR or ./.cache
- OCR drops spaces ("Governmentof Sindh"); `repair_spaces` restores them. The raw OCR text stays in the cache.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import pymupdf

from .models import Line
from .normalize import repair_spaces

DPI = 150                 # measured on SPHF p.1: 200 dpi found 50 vs 48 boxes, slightly slower; 150 is enough
MIN_IMAGE_SHARE = 0.05    # images smaller than this share of the page are not read on mixed pages
ENGINE = "rapidocr-onnxruntime"
_engine = None


def _get_engine():
    global _engine
    if _engine is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as exc:
            raise RuntimeError("OCR needs rapidocr_onnxruntime: pip install -r requirements.txt") from exc
        _engine = RapidOCR()
    return _engine


def _cache_file(sha256: str, page: int, clip: pymupdf.Rect | None) -> Path:
    root = Path(os.environ.get("RFP_CACHE_DIR", ".cache")) / "ocr" / sha256[:16]
    where = "page" if clip is None else "clip-" + "-".join(str(round(v)) for v in clip)
    return root / f"{page:04d}-{where}-{DPI}dpi.json"


def _raw_ocr(page: pymupdf.Page, clip: pymupdf.Rect | None) -> list[dict]:
    import numpy as np

    pix = page.get_pixmap(dpi=DPI, clip=clip, colorspace=pymupdf.csRGB)
    image = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    result, _ = _get_engine()(image)
    scale = 72 / DPI
    ox, oy = (clip.x0, clip.y0) if clip is not None else (0.0, 0.0)
    boxes = []
    for points, text, score in result or []:
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        boxes.append({"x0": ox + min(xs) * scale, "y0": oy + min(ys) * scale, "x1": ox + max(xs) * scale,
                      "y1": oy + max(ys) * scale, "text": text, "conf": round(float(score), 3)})
    return boxes


def ocr_boxes(page: pymupdf.Page, number: int, sha256: str, clip: pymupdf.Rect | None = None) -> list[dict]:
    cache = _cache_file(sha256, number, clip)
    if cache.is_file():
        return json.loads(cache.read_text(encoding="utf-8"))["boxes"]
    boxes = _raw_ocr(page, clip)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({"engine": ENGINE, "dpi": DPI, "boxes": boxes}), encoding="utf-8")
    return boxes


def boxes_to_lines(boxes: list[dict], number: int) -> list[Line]:
    lines = []
    for b in boxes:
        text = repair_spaces(b["text"])
        if not text:
            continue
        # OCR gives no font size: the box height in points is a stable stand-in (only relative sizes are used)
        lines.append(Line(page=number, x0=b["x0"], y0=b["y0"], x1=b["x1"], y1=b["y1"], text=text,
                          size=round(b["y1"] - b["y0"], 1), bold=False, source="ocr", conf=b["conf"]))
    return lines


def ocr_page(page: pymupdf.Page, number: int, sha256: str) -> list[Line]:
    return boxes_to_lines(ocr_boxes(page, number, sha256), number)


def ocr_images(page: pymupdf.Page, number: int, sha256: str, existing: list[Line],
               skip_xrefs: set[int]) -> list[Line]:
    """Reads the large images of a mixed page; keeps only text not already in the text layer."""
    area = page.rect.width * page.rect.height
    found: list[Line] = []
    for info in page.get_image_info(xrefs=True):
        if info.get("xref") in skip_xrefs:
            continue
        clip = pymupdf.Rect(info["bbox"]) & page.rect
        if clip.is_empty or clip.width * clip.height < area * MIN_IMAGE_SHARE:
            continue
        for line in boxes_to_lines(ocr_boxes(page, number, sha256, clip), number):
            cx, cy = (line.x0 + line.x1) / 2, (line.y0 + line.y1) / 2
            if not any(e.x0 <= cx <= e.x1 and e.y0 <= cy <= e.y1 for e in existing):
                found.append(line)
    return found


class Progress:
    """One line per page on stderr, so a long OCR run shows it is alive."""

    def __init__(self, total: int):
        self.total, self.done, self.start = total, 0, time.perf_counter()

    def step(self, number: int, cached: bool) -> None:
        self.done += 1
        if not cached:
            elapsed = time.perf_counter() - self.start
            left = elapsed / self.done * (self.total - self.done)
            print(f"  OCR page {number} ({self.done}/{self.total}), ~{left / 60:.0f} min left",
                  file=sys.stderr, flush=True)


def is_cached(sha256: str, number: int) -> bool:
    return _cache_file(sha256, number, None).is_file()
