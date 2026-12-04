"""Stage 2 — text and layout extraction into a Document with char offsets.

Every block keeps its page and bbox, so any span of Document.text can be
mapped back to where it appeared (profile_facts.location).
"""

from __future__ import annotations

import io
import re
import shutil
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

# 200 dpi grayscale keeps Tesseract accurate on resume-sized text while staying
# well inside a 512 MB instance (300 dpi colour crashed the free Render worker).
OCR_DPI = 200
MAX_OCR_PAGES = 6
OCR_PAGE_TIMEOUT_S = 35  # all pages together stay inside resume/sandbox.py's deadline
OCR_UNCERTAIN_BELOW = 0.70
# A PDF page with less text than this is treated as scanned.
MIN_TEXT_CHARS = 40
# Image resumes: refuse decompression bombs, downscale huge photos before OCR.
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_SIDE = 3500
# PDFs: a 10 MB file can hold thousands of pages, or pages far larger than paper.
MAX_PDF_PAGES = 50
MAX_PDF_PAGE_POINTS = 2000  # about 28 inches; A0 is 3370, A3 is 1191

BBox = Tuple[float, float, float, float]


class OcrUnavailable(Exception):
    """The file needs OCR but the tesseract binary isn't installed."""


@dataclass
class Block:
    text: str
    page: Optional[int]
    bbox: Optional[BBox]
    start: int = 0
    end: int = 0


@dataclass
class PageInfo:
    number: int
    method: str  # "text" | "ocr" | "skipped" (past MAX_OCR_PAGES)
    ocr_confidence: Optional[float] = None

    @property
    def uncertain(self) -> bool:
        return self.method == "ocr" and (self.ocr_confidence or 0) < OCR_UNCERTAIN_BELOW


@dataclass
class Document:
    blocks: List[Block]
    pages: List[PageInfo] = field(default_factory=list)
    text: str = ""
    # PDF text blocks that extracted as whitespace only: fonts without a
    # Unicode map (often a designed header with name/contact) read as nothing.
    blank_blocks: int = 0

    def __post_init__(self) -> None:
        parts, pos = [], 0
        for b in self.blocks:
            b.start, b.end = pos, pos + len(b.text)
            parts.append(b.text)
            pos = b.end + 1  # "\n" separator
        self.text = "\n".join(parts)

    def locate(self, start: int, end: int) -> Optional[Dict[str, object]]:
        if start < 0:  # vision fact with no matching text span
            return None
        for b in self.blocks:
            if b.start <= start <= b.end:  # the block where the span begins
                if b.page is None:
                    return None
                return {"page": b.page, "bbox": list(b.bbox) if b.bbox else [0, 0, 0, 0]}
        return None

    def page_info(self, start: int) -> Optional[PageInfo]:
        if start < 0:
            return None
        loc = self.locate(start, start + 1)
        if not loc:
            return None
        return next((p for p in self.pages if p.number == loc["page"]), None)

    @property
    def blank_ratio(self) -> float:
        return self.blank_blocks / max(self.blank_blocks + len(self.blocks), 1)

    @property
    def used_ocr(self) -> bool:
        return any(p.method == "ocr" for p in self.pages)


def extract(data: bytes, kind: str, force_ocr: bool = False) -> Document:
    """force_ocr (PDF only): ignore the text layer and OCR every page, for PDFs
    whose embedded text is garbage (see resume/quality.py)."""
    if kind == "pdf":
        return _pdf(data, force_ocr)
    if kind == "docx":
        return _docx(data)
    if kind == "image":
        return _image(data)
    return _txt(data)


# ─── PDF ────────────────────────────────────────────────────────────────────


def _pdf(data: bytes, force_ocr: bool = False) -> Document:
    import fitz  # PyMuPDF

    blocks: List[Block] = []
    pages: List[PageInfo] = []
    blank = 0
    with fitz.open(stream=data, filetype="pdf") as pdf:
        if pdf.page_count > MAX_PDF_PAGES:
            raise ValueError(f"PDF has {pdf.page_count} pages (limit {MAX_PDF_PAGES})")
        for index, page in enumerate(pdf):
            if max(page.rect.width, page.rect.height) > MAX_PDF_PAGE_POINTS:
                raise ValueError("PDF page is too large to process")  # its bitmap wouldn't fit in memory
            number = index + 1
            text_blocks = [b for b in page.get_text("blocks", sort=True) if b[6] == 0]
            raw = [b for b in text_blocks if b[4].strip()]
            blank += len(text_blocks) - len(raw)
            use_text = not force_ocr and sum(len(b[4].strip()) for b in raw) >= MIN_TEXT_CHARS
            if not use_text and not force_ocr and raw and index < MAX_OCR_PAGES and not shutil.which("tesseract"):
                # Sparse text layer and no OCR on this worker: the text we have beats failing the upload.
                use_text = True
            if use_text:
                pages.append(PageInfo(number, "text"))
                tables = _tables(page)
                raw = [b for b in raw if not any(_inside(b, t) for t in tables) and not PAGE_FOOTER.match(b[4].strip())]
                for x0, y0, x1, y1, text, *_ in _reading_order(raw + tables, page.rect.width):
                    blocks.append(Block(_clean(text), number, (x0, y0, x1, y1)))
                links = _hidden_links(page, " ".join(b[4] for b in raw))
                if links:
                    blocks.append(Block("Links: " + " ".join(u for u, _ in links), number, links[0][1]))
            elif index >= MAX_OCR_PAGES:
                pages.append(PageInfo(number, "skipped"))
            else:
                pix = page.get_pixmap(dpi=OCR_DPI, colorspace=fitz.csGRAY)
                ocr_blocks, conf = _ocr_png(pix.tobytes("png"), number, scale=72 / OCR_DPI)
                del pix  # free the bitmap before the next page
                pages.append(PageInfo(number, "ocr", conf))
                blocks.extend(ocr_blocks)
    return Document(blocks, pages, blank_blocks=0 if force_ocr else blank)


# "Page 2 of 4", "2 / 4", "- 3 -" or a bare page number, alone in its block.
PAGE_FOOTER = re.compile(r"^[-–\s]*(?:page\s*)?\d{1,3}(?:\s*(?:of|/)\s*\d{1,3})?[-–\s]*$", re.IGNORECASE)


def _inside(block: tuple, table: tuple) -> bool:
    cx, cy = (block[0] + block[2]) / 2, (block[1] + block[3]) / 2
    return table[0] - 1 <= cx <= table[2] + 1 and table[1] - 1 <= cy <= table[3] + 1


TABLE_CELL_SEP = " | "


def _cell_text(raw: str) -> str:
    """One line per cell. A word hyphenated across the cell's lines ("Non-" / "Medical") is rejoined."""
    return " ".join(re.sub(r"(?<=[A-Za-z])-\s*\n\s*(?=[A-Za-z])", "-", raw).split())


def _tables(page) -> List[tuple]:
    """Ruled tables as one pseudo-block each, one line per row: "cell | cell | cell".

    Without this, PyMuPDF returns every cell as its own block (and wrapped cells
    as several), in an order that mixes columns, so a row like
    "M.Tech (CSE) | Lovely Professional University | 2024–2026 | CGPA 9.31"
    reaches the parsers as seven unrelated lines. The column-label row is kept:
    it tells the parsers (and the AI) what each column means.

    Cell text is read from the page inside each cell's box: Table.extract()
    rebuilds text from characters and drops the spaces in some PDFs.
    """
    import fitz

    try:
        found = page.find_tables().tables
    except Exception:  # noqa: BLE001 - table detection is best effort; plain blocks still work
        return []
    out = []
    for table in found:
        rows: List[List[str]] = []
        if table.header.external:
            rows.append([" ".join((n or "").split()) for n in table.header.names])
        for row in table.rows:
            rows.append([_cell_text(page.get_textbox(fitz.Rect(c))) if c else "" for c in row.cells])
        rows = [r for r in rows if any(r)]
        if len(rows) < 2 or max(sum(1 for c in r if c) for r in rows) < 2:
            continue  # a box around a paragraph, not a table
        if sum(1 for r in rows if sum(1 for c in r if c) >= 2) < 0.6 * len(rows):
            # Rules drawn under section headings enclose a "table" whose rows are mostly one-cell bullet points, with a
            # date beside the odd title. That is a section of text: reading it as cells cut entries apart.
            continue
        text = "\n".join(TABLE_CELL_SEP.join(c.replace("|", "/") for c in r if c) for r in rows)
        out.append((*table.bbox, text, -1, 0))
    return out


MAX_LINKS_PER_PAGE = 20


def _hidden_links(page, visible: str) -> List[Tuple[str, BBox]]:
    """Web links whose target isn't written on the page ("LinkedIn" linking to
    linkedin.com/in/...). Profile URLs are often only in the link, so they're added
    as text. mailto/tel are skipped: the address is almost always visible."""
    out: List[Tuple[str, BBox]] = []
    seen = set()
    try:
        links = page.get_links()
    except Exception:  # noqa: BLE001 - a malformed annotation shouldn't lose the page's text
        return out
    for link in links:
        uri = (link.get("uri") or "").strip()
        if not re.match(r"https?://", uri, re.IGNORECASE) or len(uri) > 300 or any(c.isspace() for c in uri):
            continue
        bare = re.sub(r"^https?://(www\.)?", "", uri, flags=re.IGNORECASE).rstrip("/")
        if uri in seen or bare in visible:
            continue
        seen.add(uri)
        r = link.get("from")
        out.append((uri, (r.x0, r.y0, r.x1, r.y1) if r is not None else (0, 0, 0, 0)))
        if len(out) >= MAX_LINKS_PER_PAGE:
            break
    return out


def _same_line(a: tuple, b: tuple) -> bool:
    overlap = min(a[3], b[3]) - max(a[1], b[1])
    return overlap > 0.5 * min(a[3] - a[1], b[3] - b[1])


def _reading_order(raw: list, width: float) -> list:
    """
    Columns are decided per vertical run, not per page. Full-width blocks split
    the page into runs; inside a run, left and right blocks are read as two
    columns (left top to bottom, then right) only when most right-hand blocks
    sit beside nothing on the left, as in a sidebar layout. Side-by-side bullet
    grids and "title ... date" rows share lines, so they keep line order.
    """
    mid, gutter = width / 2, width * 0.05

    def side(b: tuple) -> str:
        if b[2] <= mid + gutter:
            return "L"
        return "R" if b[0] >= mid - gutter else "F"

    by_y = lambda bs: sorted(bs, key=lambda b: (round(b[1] / 3), b[0]))  # noqa: E731

    def order_run(run: list) -> list:
        left = [b for b in run if side(b) == "L"]
        right = [b for b in run if side(b) == "R"]
        if len(left) < 3 or len(right) < 3:
            return by_y(run)
        beside = sum(1 for r in right if any(_same_line(r, l) for l in left))
        if beside * 2 >= len(right):
            return by_y(run)
        # Left blocks above the whole right column (a heading over both) come first;
        # the rest of the left column is read through before the right column.
        top = min(r[1] for r in right)
        before = [l for l in left if l[3] <= top]
        column = [l for l in left if l not in before]
        return by_y(before) + by_y(column) + by_y(right)

    out: list = []
    run: list = []
    for b in by_y(raw):
        if side(b) == "F":
            out += order_run(run) + [b]
            run = []
        else:
            run.append(b)
    return out + order_run(run)


def _clean(text: str) -> str:
    lines = [" ".join(line.split()) for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


# ─── OCR ────────────────────────────────────────────────────────────────────


def _require_tesseract() -> None:
    if not shutil.which("tesseract"):
        raise OcrUnavailable("tesseract is not installed on this worker")


def _ocr_png(png: bytes, page: int, scale: float = 1.0) -> Tuple[List[Block], float]:
    _require_tesseract()
    import pytesseract
    from PIL import Image

    image = Image.open(io.BytesIO(png))
    data = pytesseract.image_to_data(image, output_type=pytesseract.Output.DICT, timeout=OCR_PAGE_TIMEOUT_S)
    groups: Dict[Tuple[int, int], Dict[str, object]] = {}
    confs: List[float] = []
    for i, word in enumerate(data["text"]):
        word = (word or "").strip()
        conf = float(data["conf"][i])
        if not word or conf < 0:
            continue
        confs.append(conf)
        key = (data["block_num"][i], data["par_num"][i])
        g = groups.setdefault(key, {"lines": {}, "box": [1e9, 1e9, 0.0, 0.0]})
        g["lines"].setdefault(data["line_num"][i], []).append(word)  # type: ignore[union-attr]
        x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
        box = g["box"]  # type: ignore[assignment]
        box[0], box[1] = min(box[0], x), min(box[1], y)
        box[2], box[3] = max(box[2], x + w), max(box[3], y + h)

    blocks = []
    for key in sorted(groups):
        g = groups[key]
        text = repair_ocr_text("\n".join(" ".join(ws) for _, ws in sorted(g["lines"].items())))  # type: ignore[union-attr]
        x0, y0, x1, y1 = (v * scale for v in g["box"])  # type: ignore[union-attr]
        blocks.append(Block(text, page, (x0, y0, x1, y1)))
    confidence = (sum(confs) / len(confs) / 100) if confs else 0.0
    return blocks, confidence


# Tesseract's systematic confusions on resume typography, repaired line by line. Each rule only fires in a
# context where the misread form is not valid text, so correct OCR output passes through unchanged.
#
# 1. List bullets (● ▪ •) come out as "e", "@", "e@", "e =", "©", "°"... at the start of a line. A line that
#    opens with one or two such tokens and then a capital/digit is a bullet point: no sentence starts "e Built".
OCR_BULLET = re.compile(r"^(?:[e@©°«»*o¢·•=+®]{1,2}[ \t]+){1,2}(?=[A-Z0-9(\"'“‘])")
# 2. Inside an email address, an UPPERCASE letter touching a digit is a misread digit ("shiviiiiS165" was
#    "shiviiii5165"): addresses are written in lower case, and these shapes are the classic digit look-alikes.
OCR_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
DIGIT_LOOKALIKES = {"S": "5", "O": "0", "I": "1", "B": "8", "Z": "2", "G": "6"}
# 3. In sans-serif fonts capital I and lower-case l are the same glyph. After capitals, as the last letter of
#    the word, it is an I: "Al" → "AI", "GenAl" → "GenAI", "Ul" → "UI", "APl" → "API". "Al" opening a
#    phrase before a capitalised word, or before a hyphen, is left alone: the name ("Al Smith", "Al-Hassan").
OCR_CAPS_L = re.compile(r"\b((?:[A-Z][a-z]+)?[A-Z]{1,4})l\b(?!-)")
OCR_AI_PREFIX = re.compile(r"\bAl(?=[A-Z][a-z])")  # "AlBootcamp" → "AIBootcamp"


def _repair_email(m: re.Match) -> str:
    local, _, domain = m.group(0).partition("@")
    chars = list(local)
    for _ in range(len(chars)):  # until stable: "SS12" needs two passes
        changed = False
        for i, ch in enumerate(chars):
            near_digit = (i > 0 and chars[i - 1].isdigit()) or (i + 1 < len(chars) and chars[i + 1].isdigit())
            if ch in DIGIT_LOOKALIKES and near_digit:
                chars[i], changed = DIGIT_LOOKALIKES[ch], True
        if not changed:
            break
    return "".join(chars) + "@" + domain


def _repair_caps_l(m: re.Match) -> str:
    word = m.group(0)
    opens_phrase = not re.search(r"[A-Za-z0-9]\s*$", m.string[: m.start()])  # line start, or after ":" "," "|" "("
    if word == "Al" and opens_phrase and re.match(r"\s+[A-Z][a-z]", m.string[m.end():]):
        return word  # "Al Smith", "Mentor: Al Smith": a name. "Generative Al Professional" is not.
    return m.group(1) + "I"


def repair_ocr_text(text: str) -> str:
    """Fixes Tesseract's known glyph confusions (see the rules above). OCR output only: never applied to a
    PDF's own text layer, which has no such errors."""
    out = []
    for line in text.split("\n"):
        line = OCR_BULLET.sub("• ", line)
        line = OCR_EMAIL.sub(_repair_email, line)
        line = OCR_CAPS_L.sub(_repair_caps_l, line)
        line = OCR_AI_PREFIX.sub("AI", line)
        out.append(line)
    return "\n".join(out)


def _image(data: bytes) -> Document:
    from PIL import Image, ImageOps

    _require_tesseract()
    image = Image.open(io.BytesIO(data))
    if image.width * image.height > MAX_IMAGE_PIXELS:
        raise ValueError("image is too large to OCR")
    # Phone photos store rotation in EXIF; Tesseract reads the raw pixels.
    image = ImageOps.exif_transpose(image).convert("L")
    if max(image.size) > MAX_IMAGE_SIDE:  # bounded memory; still ~300 dpi for A4
        image.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE))
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    blocks, conf = _ocr_png(buf.getvalue(), 1)
    return Document(blocks, [PageInfo(1, "ocr", conf)])


# ─── DOCX / TXT ─────────────────────────────────────────────────────────────


_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _docx(data: bytes) -> Document:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    document = docx.Document(io.BytesIO(data))
    blocks: List[Block] = []
    # Many templates put the name and contact line in the page header; read it
    # first (once, even when sections repeat it), as it appears above the body.
    seen_header: set = set()
    for section in document.sections:
        for para in section.header.paragraphs:
            text = _clean(para.text)
            if text and text not in seen_header:
                seen_header.add(text)
                blocks.append(Block(text, None, None))
    # Walk the body in order so tables stay where they appear.
    for child in document.element.body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = Paragraph(child, document)
            text = _clean(para.text)
            if text:
                # Word keeps a bullet as list formatting, not text. Without the marker a list of certificates or points
                # read as one wrapped paragraph; with it, it reads as the page shows it.
                listed = child.find(".//" + _W + "numPr") is not None or (para.style is not None and str(para.style.name or "").startswith("List"))
                if listed and not re.match(r"^\s*[-•▪◦*●○·➢►\d]", text):
                    text = "• " + text
                blocks.append(Block(text, None, None))
        elif tag == "tbl":
            for row in Table(child, document).rows:
                cells = []
                for cell in row.cells:
                    t = _clean(cell.text)
                    if t and t not in cells:  # merged cells repeat
                        cells.append(t)
                if cells:
                    blocks.append(Block(" | ".join(cells), None, None))
    # DOCX has no fixed pages; facts get no page number.
    return Document(blocks, [])


def _txt(data: bytes) -> Document:
    try:
        text = data.decode("utf-8-sig")  # drops a BOM, which would otherwise glue onto the name
    except UnicodeDecodeError:
        text = data.decode("latin-1")
    paras = [_clean(p) for p in text.replace("\r\n", "\n").split("\n\n")]
    return Document([Block(p, None, None) for p in paras if p], [])
