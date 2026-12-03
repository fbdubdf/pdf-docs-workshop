"""시나브로 문서 공방 — 서버 변환·암호·복구·OCR 엔진 (임시 폴더 전용, 처리 직후 즉시 삭제)."""
import base64
import concurrent.futures
import io
import json
import os
import pathlib
import subprocess
import tempfile
import urllib.request

import openpyxl
from openpyxl.styles import Font, PatternFill, Border, Side
import pdfplumber
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.constants import UserAccessPermissions
import docx as py_docx
from pptx import Presentation
from pptx.util import Inches

from docslib import local_ai

KO_FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
OFFICE_EXTS = {".docx", ".doc", ".pptx", ".ppt", ".xlsx", ".xls", ".odt", ".odp", ".ods", ".rtf", ".txt", ".html", ".htm"}
MAX_CONVERT_PAGES = 60
MAX_OCR_PAGES = 15


def _check_pdf(pdf_bytes):
    if not pdf_bytes or len(pdf_bytes) < 16 or b"%PDF" not in pdf_bytes[:1024]:
        raise ValueError("올바른 PDF 파일이 아니에요.")


def protect_pdf(pdf_bytes, user_pw, owner_pw="", allow_print=True, allow_copy=True):
    _check_pdf(pdf_bytes)
    user_pw = str(user_pw or "").strip()
    if not user_pw:
        raise ValueError("걸어 둘 비밀번호를 입력해 주세요.")
    owner_pw = str(owner_pw or "").strip() or user_pw
    reader = PdfReader(io.BytesIO(pdf_bytes))
    if reader.is_encrypted:
        raise ValueError("이미 암호가 걸린 PDF예요. 먼저 'PDF 암호 풀기'로 풀어 주세요.")
    writer = PdfWriter()
    for page in reader.pages:
        writer.add_page(page)
    perms = UserAccessPermissions(0)
    if allow_print:
        perms |= UserAccessPermissions.PRINT | UserAccessPermissions.PRINT_TO_REPRESENTATION
    if allow_copy:
        perms |= UserAccessPermissions.EXTRACT | UserAccessPermissions.EXTRACT_TEXT_AND_GRAPHICS
    writer.encrypt(user_password=user_pw, owner_password=owner_pw, algorithm="AES-256", permissions_flag=perms)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue(), f"{len(reader.pages)}쪽 · AES-256 암호화"


def unlock_pdf(pdf_bytes, password):
    _check_pdf(pdf_bytes)
    pw = str(password or "")
    # 1차: pypdf 시도
    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        if not reader.is_encrypted:
            raise ValueError("이 PDF는 암호가 걸려 있지 않아요.")
        ok = reader.decrypt(pw)
        if ok:
            writer = PdfWriter()
            for page in reader.pages:
                writer.add_page(page)
            out = io.BytesIO()
            writer.write(out)
            return out.getvalue(), f"{len(reader.pages)}쪽 · 암호 해제 완료"
    except ValueError:
        raise
    except Exception:
        pass
    # 2차: PyMuPDF 시도 (다양한 암호화 규격 지원)
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if not doc.needs_pass:
            raise ValueError("이 PDF는 암호가 걸려 있지 않아요.")
        if not doc.authenticate(pw):
            raise ValueError("비밀번호가 맞지 않아요. 대소문자를 확인해 주세요.")
        try:
            doc.subset_fonts()
        except Exception:
            pass
        out_bytes = doc.tobytes(garbage=3, deflate=True)
        return out_bytes, f"{len(doc)}쪽 · 암호 해제 완료"
    finally:
        doc.close()


def repair_pdf(pdf_bytes):
    if not pdf_bytes or len(pdf_bytes) < 16:
        raise ValueError("파일이 비어 있거나 너무 작아요.")
    with tempfile.TemporaryDirectory(prefix="docs-repair-") as td:
        inp = os.path.join(td, "in.pdf")
        outp = os.path.join(td, "out.pdf")
        with open(inp, "wb") as f:
            f.write(pdf_bytes)
        # 1차: Ghostscript pdfwrite로 XRef/스트림 재구성
        proc = subprocess.run(
            ["/usr/bin/gs", "-o", outp, "-sDEVICE=pdfwrite", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-dQUIET", "-dPDFSETTINGS=/prepress", inp],
            capture_output=True, timeout=60,
        )
        if proc.returncode == 0 and os.path.exists(outp) and os.path.getsize(outp) > 100:
            repaired = pathlib.Path(outp).read_bytes()
            doc = pymupdf.open(stream=repaired, filetype="pdf")
            n = len(doc)
            doc.close()
            return repaired, f"{n}쪽 · Ghostscript 구조 복구"
        # 2차: PyMuPDF 복구 저장
        try:
            doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
            repaired = doc.tobytes(garbage=4, deflate=True, clean=True)
            n = len(doc)
            doc.close()
            return repaired, f"{n}쪽 · MuPDF 구조 복구"
        except Exception:
            raise ValueError("손상이 너무 심해 복구하지 못했어요.")


def office_to_pdf(file_bytes, filename):
    ext = pathlib.Path(filename or "").suffix.lower()
    if ext not in OFFICE_EXTS:
        raise ValueError(f"지원하지 않는 파일 형식이에요({ext or '알 수 없음'}). Word·PPT·Excel 파일을 올려 주세요.")
    with tempfile.TemporaryDirectory(prefix="docs-lo-") as td:
        prof = os.path.join(td, "prof")
        inp = os.path.join(td, "input" + ext)
        with open(inp, "wb") as f:
            f.write(file_bytes)
        env = dict(os.environ)
        env["HOME"] = td
        proc = subprocess.run(
            [
                "/usr/bin/libreoffice", "--headless", "--nologo", "--nodefault", "--nofirststartwizard",
                f"-env:UserInstallation=file://{prof}",
                "--convert-to", "pdf", "--outdir", td, inp,
            ],
            capture_output=True, timeout=75, env=env,
        )
        outp = os.path.join(td, "input.pdf")
        if proc.returncode != 0 or not os.path.exists(outp):
            raise ValueError("문서를 PDF로 변환하지 못했어요. 파일이 손상되었거나 암호가 걸려 있는지 확인해 주세요.")
        out_bytes = pathlib.Path(outp).read_bytes()
        doc = pymupdf.open(stream=out_bytes, filetype="pdf")
        n = len(doc)
        doc.close()
        return out_bytes, f"{n}쪽 · {ext.lstrip('.').upper()} → PDF"


def pdf_to_word(pdf_bytes):
    _check_pdf(pdf_bytes)
    doc_check = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if doc_check.needs_pass:
            raise ValueError("암호가 걸린 PDF예요. 먼저 암호를 풀어 주세요.")
        pages = len(doc_check)
        if pages > MAX_CONVERT_PAGES:
            raise ValueError(f"PDF → Word는 한 번에 {MAX_CONVERT_PAGES}쪽까지 지원해요(현재 {pages}쪽). 먼저 나누기를 사용해 주세요.")
    finally:
        doc_check.close()

    with tempfile.TemporaryDirectory(prefix="docs-p2w-") as td:
        inp = os.path.join(td, "in.pdf")
        outp = os.path.join(td, "out.docx")
        with open(inp, "wb") as f:
            f.write(pdf_bytes)
        try:
            from pdf2docx import Converter
            cv = Converter(inp)
            try:
                cv.convert(outp, start=0, end=pages)
            finally:
                cv.close()
            if os.path.exists(outp) and os.path.getsize(outp) > 200:
                return pathlib.Path(outp).read_bytes(), f"{pages}쪽 · 레이아웃 보존 변환"
        except Exception:
            pass

        # Fallback: PyMuPDF 텍스트 추출 -> python-docx
        wdoc = py_docx.Document()
        pdoc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        try:
            for i, page in enumerate(pdoc, 1):
                if i > 1:
                    wdoc.add_page_break()
                txt = page.get_text("text").strip()
                for ln in txt.splitlines():
                    if ln.strip():
                        wdoc.add_paragraph(ln.strip())
        finally:
            pdoc.close()
        buf = io.BytesIO()
        wdoc.save(buf)
        return buf.getvalue(), f"{pages}쪽 · 텍스트 변환"


def pdf_to_ppt(pdf_bytes, dpi=150):
    _check_pdf(pdf_bytes)
    dpi = max(96, min(200, int(dpi or 150)))
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if doc.needs_pass:
            raise ValueError("암호가 걸린 PDF예요. 먼저 암호를 풀어 주세요.")
        pages = len(doc)
        if pages > MAX_CONVERT_PAGES:
            raise ValueError(f"PDF → PPT는 한 번에 {MAX_CONVERT_PAGES}쪽까지 지원해요(현재 {pages}쪽).")
        first = doc[0].rect
        ratio = first.width / max(1.0, first.height)
        prs = Presentation()
        if ratio >= 1.2:
            prs.slide_width = Inches(13.333)
            prs.slide_height = Inches(13.333 / ratio)
        else:
            prs.slide_height = Inches(10.0)
            prs.slide_width = Inches(10.0 * ratio)
        blank = prs.slide_layouts[6]
        scale = dpi / 72.0
        mat = pymupdf.Matrix(scale, scale)
        for page in doc:
            pix = page.get_pixmap(matrix=mat, alpha=False)
            img_bytes = pix.tobytes("jpeg", jpg_quality=88)
            slide = prs.slides.add_slide(blank)
            pr = page.rect
            p_ratio = pr.width / max(1.0, pr.height)
            sw, sh = prs.slide_width, prs.slide_height
            s_ratio = sw / sh
            if p_ratio > s_ratio:
                w = sw
                h = int(sw / p_ratio)
                left, top = 0, int((sh - h) / 2)
            else:
                h = sh
                w = int(sh * p_ratio)
                left, top = int((sw - w) / 2), 0
            slide.shapes.add_picture(io.BytesIO(img_bytes), left, top, width=w, height=h)
            txt = page.get_text("text").strip()
            if txt:
                slide.notes_slide.notes_text_frame.text = txt[:4000]
        buf = io.BytesIO()
        prs.save(buf)
        return buf.getvalue(), f"{pages}슬라이드 · 발표자 노트에 텍스트 포함"
    finally:
        doc.close()


def pdf_to_excel(pdf_bytes):
    _check_pdf(pdf_bytes)
    wb = openpyxl.Workbook()
    ws_default = wb.active
    head_font = Font(name="Malgun Gothic", bold=True, color="0F2744")
    body_font = Font(name="Malgun Gothic")
    head_fill = PatternFill("solid", fgColor="EBF3FC")
    thin = Side(style="thin", color="CBD5E1")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    table_count = 0
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        pages = len(pdf.pages)
        if pages > MAX_CONVERT_PAGES:
            raise ValueError(f"PDF → Excel은 한 번에 {MAX_CONVERT_PAGES}쪽까지 지원해요(현재 {pages}쪽).")
        for pno, page in enumerate(pdf.pages, 1):
            tables = page.extract_tables() or []
            for ti, tbl in enumerate(tables, 1):
                clean_rows = [
                    [str(c or "").replace("\n", " ").strip() for c in row]
                    for row in tbl if row and any(str(c or "").strip() for c in row)
                ]
                if not clean_rows:
                    continue
                table_count += 1
                ws = ws_default if table_count == 1 else wb.create_sheet(title=f"P{pno}_표{ti}"[:31])
                if table_count == 1:
                    ws.title = f"P{pno}_표{ti}"[:31]
                for r_idx, row in enumerate(clean_rows, 1):
                    for c_idx, val in enumerate(row, 1):
                        cell = ws.cell(row=r_idx, column=c_idx, value=val)
                        cell.font = head_font if r_idx == 1 else body_font
                        if r_idx == 1:
                            cell.fill = head_fill
                        cell.border = border
                for col in ws.columns:
                    max_len = max((len(str(c.value or "")) for c in col), default=8)
                    ws.column_dimensions[col[0].column_letter].width = min(48, max(10, max_len + 4))

        if table_count == 0:
            ws = ws_default
            ws.title = "텍스트_추출"
            ws.cell(1, 1, "쪽").font = head_font
            ws.cell(1, 2, "내용").font = head_font
            ws.cell(1, 1).fill = head_fill
            ws.cell(1, 2).fill = head_fill
            r_idx = 2
            for pno, page in enumerate(pdf.pages, 1):
                for ln in (page.extract_text() or "").splitlines():
                    if ln.strip():
                        ws.cell(r_idx, 1, pno).font = body_font
                        ws.cell(r_idx, 2, ln.strip()).font = body_font
                        r_idx += 1
            ws.column_dimensions["A"].width = 8
            ws.column_dimensions["B"].width = 80

    buf = io.BytesIO()
    wb.save(buf)
    note = f"표 {table_count}개 시트 추출" if table_count else "표 선이 없어 줄 단위 시트로 추출"
    return buf.getvalue(), note


def _vision_ocr_page(jpg_bytes):
    """로컬 비전 AI(LOCAL_AI2_URL)로 스캔 페이지 한글·영문 OCR 수행."""
    if not local_ai.AI2_URL:
        raise ValueError("비전 AI 주소(LOCAL_AI2_URL)가 설정되지 않아 OCR을 쓸 수 없어요.")
    b64 = base64.b64encode(jpg_bytes).decode("ascii")
    key = local_ai._ai2_key()
    payload = {
        "model": local_ai.AI2_MODEL,
        "messages": [
            {"role": "system", "content": "당신은 정확한 한국어·영어 문서 OCR 엔진입니다. 이미지에 보이는 글자만 줄바꿈을 유지해 원문 그대로 빠짐없이 옮겨 적으세요. 설명이나 마크다운 코드블록은 붙이지 마세요."},
            {"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                {"type": "text", "text": "이 페이지의 모든 글자를 원문 그대로 텍스트로 추출하세요."},
            ]},
        ],
        "max_tokens": 2000,
        "temperature": 0.0,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(local_ai.AI2_URL, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"), headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=75) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    txt = local_ai._strip_think(((raw.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    return txt.strip()


def ocr_pdf(pdf_bytes):
    """스캔 PDF 각 쪽을 로컬 비전 AI로 OCR하고 검색 가능한 투명 한글 텍스트 레이어를 삽입한다."""
    _check_pdf(pdf_bytes)
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if doc.needs_pass:
            raise ValueError("암호가 걸린 PDF예요. 먼저 암호를 풀어 주세요.")
        pages = len(doc)
        if pages > MAX_OCR_PAGES:
            raise ValueError(f"스캔 PDF OCR은 한 번에 {MAX_OCR_PAGES}쪽까지 지원해요(현재 {pages}쪽). 먼저 나누기를 사용해 주세요.")

        # 1) 각 페이지 렌더링 (150 DPI)
        imgs = []
        mat = pymupdf.Matrix(150 / 72.0, 150 / 72.0)
        for page in doc:
            pix = page.get_pixmap(matrix=mat, alpha=False)
            imgs.append(pix.tobytes("jpeg", jpg_quality=85))

        # 2) 비전 AI 병렬 OCR (최대 4페이지 동시)
        texts = [""] * pages
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, pages)) as ex:
            futs = {ex.submit(_vision_ocr_page, img): idx for idx, img in enumerate(imgs)}
            for f in concurrent.futures.as_completed(futs):
                texts[futs[f]] = f.result() or ""

        # 3) 검색 가능한 투명 한글 텍스트 레이어(render_mode=3, 표준 CID 폰트 korea → 0바이트 임베딩) 삽입
        for i, page in enumerate(doc):
            txt = texts[i]
            if not txt:
                continue
            lines = [ln for ln in txt.splitlines() if ln.strip()]
            if not lines:
                continue
            r = page.rect
            y_step = max(10.0, (r.height - 40.0) / max(1, len(lines)))
            for li, ln in enumerate(lines):
                y = min(r.height - 12.0, 24.0 + li * y_step)
                page.insert_text(
                    (20.0, y), ln[:200],
                    fontsize=9,
                    fontname="korea",
                    render_mode=3,  # 투명(보이지 않지만 Ctrl+F 검색·드래그 복사 가능!)
                )

        out_bytes = doc.tobytes(garbage=3, deflate=True)
        full_text = "\n\n".join(f"[{i+1}쪽]\n{t}" for i, t in enumerate(texts) if t)
        return out_bytes, full_text, f"{pages}쪽 · 로컬 비전 AI OCR + 검색 레이어 삽입"
    finally:
        doc.close()
