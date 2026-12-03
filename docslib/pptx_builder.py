"""순수 Python 표준 라이브러리 16:9 PowerPoint(.pptx) 생성기 (무의존·메모리 처리)."""
import io
import re
import zipfile
from xml.sax.saxutils import escape

SLIDE_W = 12192000
SLIDE_H = 6858000

THEMES = {
    "navy": {
        "bg": "FFFFFF", "hero_bg": "0F2744", "hero_fg": "FFFFFF", "hero_sub": "CBD8E6",
        "accent": "1E64C8", "accent2": "EBF3FC", "card_bg": "F6F8FB", "card_border": "D7E0EC",
        "ink": "182230", "muted": "5A687A", "font": "Malgun Gothic",
    },
    "emerald": {
        "bg": "FFFFFF", "hero_bg": "0F3D36", "hero_fg": "FFFFFF", "hero_sub": "C8E6DF",
        "accent": "0F8A70", "accent2": "E8F6F2", "card_bg": "F5FAF8", "card_border": "CDE3DC",
        "ink": "172623", "muted": "556B66", "font": "Malgun Gothic",
    },
    "editorial": {
        "bg": "FAF8F5", "hero_bg": "262320", "hero_fg": "FAF8F5", "hero_sub": "D8D1C7",
        "accent": "C4452B", "accent2": "F8ECE9", "card_bg": "FFFFFF", "card_border": "E5DDD3",
        "ink": "221F1C", "muted": "6E665E", "font": "Malgun Gothic",
    },
    "dark": {
        "bg": "111827", "hero_bg": "0B1120", "hero_fg": "F8FAFC", "hero_sub": "94A3B8",
        "accent": "38BDF8", "accent2": "1E293B", "card_bg": "1E293B", "card_border": "334155",
        "ink": "F1F5F9", "muted": "94A3B8", "font": "Malgun Gothic",
    },
}

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _x(text, maxlen=400):
    s = _CTRL_RE.sub("", str(text or "")).strip()[:maxlen]
    return escape(s)


def _rect_shape(sid, name, x, y, cx, cy, fill_hex, line_hex=None, line_w=12700, rounded=False):
    prst = "roundRect" if rounded else "rect"
    ln = f'<a:ln w="{line_w}"><a:solidFill><a:srgbClr val="{line_hex}"/></a:solidFill></a:ln>' if line_hex else '<a:ln><a:noFill/></a:ln>'
    return (
        f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{_x(name, 40)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>'
        f'<a:solidFill><a:srgbClr val="{fill_hex}"/></a:solidFill>{ln}</p:spPr>'
        f'<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>'
    )


def _textbox(sid, name, x, y, cx, cy, paragraphs_xml, anchor="t", inset=(91440, 45720, 91440, 45720)):
    l, t, r, b = inset
    return (
        f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{_x(name, 40)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>'
        f'<p:txBody><a:bodyPr wrap="square" lIns="{l}" tIns="{t}" rIns="{r}" bIns="{b}" anchor="{anchor}"/>'
        f'<a:lstStyle/>{paragraphs_xml}</p:txBody></p:sp>'
    )


def _para(text, *, size=1800, color="182230", bold=False, font="Malgun Gothic", align="l", space_after=8000, bullet=None, bullet_color=None, line_pct=125000):
    b_attr = ' b="1"' if bold else ""
    bu = ""
    indent = ""
    if bullet:
        bc = f'<a:buClr><a:srgbClr val="{bullet_color or color}"/></a:buClr>'
        bu = f'{bc}<a:buFont typeface="{font}"/><a:buChar char="{_x(bullet, 2)}"/>'
        indent = ' marL="285750" indent="-228600"'
    return (
        f'<a:p><a:pPr algn="{align}"{indent}><a:lnSpc><a:spcPct val="{line_pct}"/></a:lnSpc>'
        f'<a:spcAft><a:spcPts val="{space_after // 100}"/></a:spcAft>{bu}</a:pPr>'
        f'<a:r><a:rPr lang="ko-KR" sz="{size}"{b_attr} dirty="0">'
        f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
        f'<a:latin typeface="{font}"/><a:ea typeface="{font}"/></a:rPr>'
        f'<a:t>{_x(text, 350)}</a:t></a:r></a:p>'
    )


def _slide_wrap(bg_hex, shapes_xml):
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        '<p:cSld>'
        f'<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{bg_hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
        '<p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        f'{shapes_xml}'
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
    )


def _build_title_slide(deck, th):
    font = th["font"]
    shapes = [
        _rect_shape(2, "AccentLeft", 0, 0, 260000, SLIDE_H, th["accent"]),
        _rect_shape(3, "AccentBar", 900000, 2050000, 1400000, 90000, th["accent"]),
        _textbox(4, "Eyebrow", 900000, 1450000, 10200000, 450000,
                 _para(deck.get("eyebrow") or "시나브로 로컬 AI 프레젠테이션", size=1500, color=th["accent"], bold=True, font=font)),
        _textbox(5, "MainTitle", 900000, 2320000, 10400000, 1750000,
                 _para(deck.get("title") or "프레젠테이션", size=4000, color=th["hero_fg"], bold=True, font=font, line_pct=115000)),
        _textbox(6, "Subtitle", 900000, 4150000, 10000000, 1100000,
                 _para(deck.get("subtitle") or "", size=2000, color=th["hero_sub"], font=font, line_pct=130000)),
        _textbox(7, "Footer", 900000, 5850000, 10000000, 450000,
                 _para(deck.get("audience") or "", size=1400, color=th["hero_sub"], font=font)),
    ]
    return _slide_wrap(th["hero_bg"], "".join(shapes))


def _build_content_slide(slide, idx, total, deck_title, th):
    font = th["font"]
    layout = str(slide.get("layout") or "bullets").lower()
    title = slide.get("title") or f"슬라이드 {idx}"
    subtitle = slide.get("subtitle") or ""
    takeaway = slide.get("key_takeaway") or ""

    shapes = [
        _rect_shape(2, "TopBar", 0, 0, SLIDE_W, 95000, th["accent"]),
        _textbox(3, "SectionMeta", 650000, 260000, 8800000, 340000,
                 _para(deck_title, size=1200, color=th["muted"], font=font)),
        _textbox(4, "SlideNum", 10400000, 260000, 1150000, 340000,
                 _para(f"{idx} / {total}", size=1200, color=th["accent"], bold=True, font=font, align="r")),
        _textbox(5, "Title", 650000, 620000, 10880000, 720000,
                 _para(title, size=2800, color=th["ink"], bold=True, font=font)),
    ]
    body_top = 1480000
    if subtitle:
        shapes.append(_textbox(6, "Subtitle", 650000, 1310000, 10880000, 420000,
                               _para(subtitle, size=1500, color=th["muted"], font=font)))
        body_top = 1820000

    body_bottom = 5620000 if takeaway else 6380000
    body_h = body_bottom - body_top

    sid = 10
    if layout == "two_col" and (slide.get("left_bullets") or slide.get("right_bullets")):
        col_w = 5260000
        gap = 360000
        for ci, (ctitle, cbullets) in enumerate([
            (slide.get("left_title") or "핵심 포인트 1", slide.get("left_bullets") or []),
            (slide.get("right_title") or "핵심 포인트 2", slide.get("right_bullets") or []),
        ]):
            cx = 650000 + ci * (col_w + gap)
            shapes.append(_rect_shape(sid, f"Card{ci}", cx, body_top, col_w, body_h, th["card_bg"], th["card_border"], rounded=True))
            sid += 1
            shapes.append(_rect_shape(sid, f"CardAccent{ci}", cx, body_top, col_w, 75000, th["accent"]))
            sid += 1
            shapes.append(_textbox(sid, f"CardTitle{ci}", cx + 200000, body_top + 180000, col_w - 400000, 460000,
                                   _para(ctitle, size=1900, color=th["accent"], bold=True, font=font)))
            sid += 1
            bl = [str(b).strip() for b in cbullets if str(b).strip()][:6]
            fsz = 1600 if len(bl) <= 4 else 1450
            p_xml = "".join(_para(b, size=fsz, color=th["ink"], font=font, bullet="▪", bullet_color=th["accent"], space_after=11000) for b in bl)
            shapes.append(_textbox(sid, f"CardBody{ci}", cx + 200000, body_top + 690000, col_w - 400000, body_h - 820000, p_xml))
            sid += 1
    else:
        shapes.append(_rect_shape(sid, "MainCard", 650000, body_top, 10880000, body_h, th["card_bg"], th["card_border"], rounded=True))
        sid += 1
        bl = [str(b).strip() for b in (slide.get("bullets") or []) if str(b).strip()][:7]
        if not bl:
            bl = ["내용을 입력해 주세요."]
        fsz = 1950 if len(bl) <= 4 else 1750 if len(bl) <= 5 else 1550
        p_xml = "".join(_para(b, size=fsz, color=th["ink"], font=font, bullet="●", bullet_color=th["accent"], space_after=13000) for b in bl)
        shapes.append(_textbox(sid, "MainBody", 900000, body_top + 220000, 10380000, body_h - 380000, p_xml))
        sid += 1

    if takeaway:
        shapes.append(_rect_shape(sid, "TakeawayBg", 650000, 5780000, 10880000, 740000, th["accent2"], th["accent"], line_w=12700, rounded=True))
        sid += 1
        shapes.append(_textbox(sid, "TakeawayTx", 860000, 5880000, 10460000, 540000,
                               _para("핵심 정리  |  " + takeaway, size=1550, color=th["ink"], bold=True, font=font), anchor="ctr"))

    return _slide_wrap(th["bg"], "".join(shapes))


def build_pptx(deck, theme_name="navy"):
    th = THEMES.get(theme_name, THEMES["navy"])
    raw_slides = deck.get("slides") or []
    slides_xml = [_build_title_slide(deck, th)]
    total = 1 + len(raw_slides)
    for i, sl in enumerate(raw_slides, start=2):
        slides_xml.append(_build_content_slide(sl, i, total, deck.get("title") or "", th))

    n = len(slides_xml)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as z:
        slide_ct = "".join(
            f'<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
            for i in range(1, n + 1)
        )
        z.writestr("[Content_Types].xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
            '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
            '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
            '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
            f'{slide_ct}</Types>'
        ))
        z.writestr("_rels/.rels", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
            '</Relationships>'
        ))
        sld_ids = "".join(f'<p:sldId id="{256 + i}" r:id="rId{i + 1}"/>' for i in range(1, n + 1))
        z.writestr("ppt/presentation.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
            f'<p:sldIdLst>{sld_ids}</p:sldIdLst>'
            f'<p:sldSz cx="{SLIDE_W}" cy="{SLIDE_H}"/>'
            '<p:notesSz cx="6858000" cy="9144000"/>'
            '</p:presentation>'
        ))
        pres_rels = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>'
        pres_rels += "".join(
            f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i}.xml"/>'
            for i in range(1, n + 1)
        )
        z.writestr("ppt/_rels/presentation.xml.rels", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{pres_rels}</Relationships>'
        ))
        z.writestr("ppt/slideMasters/slideMaster1.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            '<p:cSld><p:spTree>'
            '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
            '</p:spTree></p:cSld>'
            '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="hlink"/>'
            '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
            '</p:sldMaster>'
        ))
        z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'
            '</Relationships>'
        ))
        z.writestr("ppt/slideLayouts/slideLayout1.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">'
            '<p:cSld name="Blank"><p:spTree>'
            '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
            '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
        ))
        z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
            '</Relationships>'
        ))
        z.writestr("ppt/theme/theme1.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Sinabro">'
            '<a:themeElements>'
            '<a:clrScheme name="Sinabro">'
            '<a:dk1><a:srgbClr val="182230"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>'
            '<a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>'
            '<a:accent1><a:srgbClr val="1E64C8"/></a:accent1><a:accent2><a:srgbClr val="0F8A70"/></a:accent2>'
            '<a:accent3><a:srgbClr val="C4452B"/></a:accent3><a:accent4><a:srgbClr val="7C3AED"/></a:accent4>'
            '<a:accent5><a:srgbClr val="D97706"/></a:accent5><a:accent6><a:srgbClr val="0284C7"/></a:accent6>'
            '<a:hlink><a:srgbClr val="1E64C8"/></a:hlink><a:folHlink><a:srgbClr val="6D28D9"/></a:folHlink>'
            '</a:clrScheme>'
            '<a:fontScheme name="Sinabro">'
            '<a:majorFont><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Malgun Gothic"/></a:majorFont>'
            '<a:minorFont><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Malgun Gothic"/></a:minorFont>'
            '</a:fontScheme>'
            '<a:fmtScheme name="Sinabro"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
            '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
            '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
            '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>'
            '</a:themeElements></a:theme>'
        ))
        slide_rel = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
            '</Relationships>'
        )
        for i, sxml in enumerate(slides_xml, start=1):
            z.writestr(f"ppt/slides/slide{i}.xml", sxml)
            z.writestr(f"ppt/slides/_rels/slide{i}.xml.rels", slide_rel)
    return buf.getvalue()
