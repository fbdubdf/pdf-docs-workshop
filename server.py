#!/usr/bin/env python3
"""시나브로 문서 공방 — PDF·문서 도구 모음.

- 표준 라이브러리만 쓴다(`python3 -I server.py`). 기본은 127.0.0.1 에만 묶는다(바깥 공개는 앞단 리버스 프록시가 맡는다).
- 브라우저 안 도구(합치기·나누기 등)는 정적 파일만 내려 준다. 파일은 서버로 오지 않는다.
- 기록에는 경로 종류·상태·걸린 시간만 남긴다(파일 이름·내용·주소 줄의 값은 남기지 않는다).
"""
import base64
import gzip
import hashlib
import json
import os
import pathlib
import re
import sys
import threading
import time
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
import urllib.parse
from docslib import local_ai, pptx_builder
try:
    from docslib import converters
except Exception:
    converters = None

_RL_LOCK = threading.Lock()
_RL_BUCKETS = defaultdict(list)
MAX_AI_BODY = 262144  # 256 KB
MAX_CONVERT_BODY = 42 * 1024 * 1024  # 42 MB
AI_POST_PATHS = {'/api/ai/summary', '/api/ai/ppt', '/api/ai/ppt-build', '/api/ai/lesson'}
CONVERT_OPS = {'protect', 'unlock', 'repair', 'office2pdf', 'pdf2word', 'pdf2ppt', 'pdf2excel', 'ocrpdf'}


AI_PER_MIN = int(os.environ.get('DOCS_AI_PER_MIN', '10'))          # 분당 AI 요청 수(접속 주소별) — 운영자가 정한다
CONVERT_PER_MIN = int(os.environ.get('DOCS_CONVERT_PER_MIN', '10'))  # 분당 서버 변환 요청 수(접속 주소별)


def _rate_ok(ip, limit, window=60.0):
    now = time.monotonic()
    with _RL_LOCK:
        arr = [t for t in _RL_BUCKETS[ip] if now - t < window]
        if len(arr) >= limit:
            _RL_BUCKETS[ip] = arr
            return False
        arr.append(now)
        if len(_RL_BUCKETS) > 2000:
            _RL_BUCKETS.clear()
        _RL_BUCKETS[ip] = arr
        return True
PUBLIC = ROOT / 'public'
HOST = os.environ.get('HOST', '127.0.0.1')
PORT = int(os.environ.get('PORT', '8000'))
PUBLIC_URL = os.environ.get('DOCS_PUBLIC_URL', '').rstrip('/')

TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream',
    '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon',
}
GZIP_EXT = {'.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.wasm'}
# 도구 주소(/t/<이름>) — public/assets/tools.js 의 목록과 같아야 한다(시험이 확인한다)
TOOLS = ('merge', 'split', 'organize', 'rotate', 'number', 'watermark', 'img2pdf', 'pdf2img', 'pdf2text', 'compress', 'nup', 'redact', 'metadata', 'crop', 'sign', 'compare', 'protect', 'unlock', 'repair', 'office2pdf', 'pdf2word', 'pdf2ppt', 'pdf2excel', 'ocrpdf', 'aisummary', 'aippt', 'ailesson')
PAGES = {'/': 'index.html', '/privacy': 'privacy.html', '/licenses': 'licenses.html'}

CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; "
       "font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; "
       "form-action 'none'; frame-ancestors 'none'")


class Static:
    """public/ 아래 파일을 시작할 때 한 번 읽어 둔다(주소 → 파일은 이 표에 있는 것만 → 경로 조작 불가)."""

    def __init__(self):
        self.files = {}
        self.load()

    def load(self):
        files = {}
        for p in sorted(PUBLIC.rglob('*')):
            if not p.is_file() or p.is_symlink() or p.suffix not in TYPES or any(x.startswith('_') for x in p.relative_to(PUBLIC).parts):
                continue
            raw = p.read_bytes()
            rel = '/' + p.relative_to(PUBLIC).as_posix()
            gz = gzip.compress(raw, 6) if p.suffix in GZIP_EXT and len(raw) > 600 else None
            files[rel] = (raw, gz if gz and len(gz) < len(raw) else None, TYPES[p.suffix],
                          '"' + hashlib.sha256(raw).hexdigest()[:20] + '"')
        self.files = files
        # 화면 파일 판 번호: 내용이 바뀌면 주소(?v=)가 바뀌어 4시간 브라우저 캐시에 걸리지 않는다
        h = hashlib.sha256()
        for rel in sorted(files):
            if rel.startswith(('/assets/', '/vendor/')):
                h.update(rel.encode() + files[rel][3].encode())
        self.version = h.hexdigest()[:10]
        ver = self.version.encode()
        for rel in list(files):   # 모듈이 서로 불러오는 주소에도 판 번호(app.js → tools.js → lib.js 가 같은 판으로 묶이게)
            if rel.startswith('/assets/') and rel.endswith('.js'):
                raw = re.sub(rb"(from\s+')(\./[a-z0-9-]+\.js)(')", rb"\1\2?v=" + ver + rb"\3", files[rel][0])
                files[rel] = (raw, gzip.compress(raw, 6), files[rel][2], '"' + hashlib.sha256(raw).hexdigest()[:20] + '"')
        for rel in list(files):
            if rel.endswith('.html'):
                raw = files[rel][0]
                for name in ('nav', 'foot'):   # 공통 머리·바닥(public/_partials/)
                    raw = raw.replace(b'<!--' + name.upper().encode() + b'-->', (PUBLIC / '_partials' / (name + '.html')).read_bytes())
                raw = raw.replace(b'__V__', self.version.encode())
                gz = gzip.compress(raw, 6)
                files[rel] = (raw, gz, files[rel][2], '"' + hashlib.sha256(raw).hexdigest()[:20] + '"')


STATIC = Static()


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'docs-tools'
    sys_version = ''
    timeout = 120

    def log_message(self, fmt, *args):   # 기본 접근 기록 끔(주소 줄이 남지 않게)
        pass

    def note(self, kind, status, started, **extra):
        rec = {'t': int(time.time()), 'kind': kind, 'status': status, 'ms': int((time.monotonic() - started) * 1000), **extra}
        sys.stdout.write(json.dumps(rec, ensure_ascii=False) + '\n')
        sys.stdout.flush()

    def common_headers(self, html=False):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
        self.send_header('Strict-Transport-Security', 'max-age=31536000')
        self.send_header('Content-Security-Policy', CSP)

    def send_bytes(self, status, body, ctype, cache='no-store', etag=None, gz=None, head=False):
        if gz is not None and 'gzip' in (self.headers.get('Accept-Encoding') or ''):
            body = gz
            enc = True
        else:
            enc = False
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        if enc:
            self.send_header('Content-Encoding', 'gzip')
        if gz is not None:
            self.send_header('Vary', 'Accept-Encoding')
        if etag:
            self.send_header('ETag', etag)
        self.common_headers()
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def send_json(self, status, obj, headers=()):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for k, v in headers:
            self.send_header(k, v)
        self.common_headers()
        self.end_headers()
        self.wfile.write(body)

    def static(self, rel, head=False, status=200):
        item = STATIC.files.get(rel)
        if not item:
            return self.send_bytes(404, b'Not found\n', 'text/plain; charset=utf-8', head=head)
        raw, gz, ctype, etag = item
        if rel.endswith('.html'):
            cache = 'no-cache, no-transform'   # 앞단 CDN 이 스크립트를 끼워 넣지 못하게(CSP 와 충돌)
        else:
            cache = 'public, max-age=86400, no-transform' if 'v=' in (self.path.partition('?')[2]) else 'public, max-age=300, no-transform'
        if self.headers.get('If-None-Match') == etag:
            self.send_response(304)
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', cache)
            self.send_header('Content-Length', '0')
            self.common_headers()
            self.end_headers()
            return
        self.send_bytes(status, raw, ctype, cache, etag, gz, head)

    def route_get(self, head=False):
        path = self.path.split('?', 1)[0]
        if len(self.path) > 2000 or '\x00' in path:
            return self.send_bytes(414, b'', 'text/plain', head=head)
        # Cloudflare 가 http:// 로 받은 요청은 https 공개 주소로 넘긴다
        if PUBLIC_URL and (self.headers.get('X-Forwarded-Proto') or '').lower() == 'http' and self.headers.get('CF-Ray'):
            self.send_response(308)
            self.send_header('Location', PUBLIC_URL + (path if path in PAGES or path.startswith('/t/') else '/'))
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path == '/healthz':
            return self.send_json(200, {'ok': True, 'version': STATIC.version})
        if path in PAGES:
            return self.static('/' + PAGES[path], head)
        if path.startswith('/t/'):
            return self.static('/tool.html', head) if path[3:] in TOOLS else self.static('/404.html', head, 404)
        if path == '/robots.txt':
            return self.send_bytes(200, b'User-agent: *\nAllow: /\nDisallow: /api/\n', 'text/plain; charset=utf-8', 'public, max-age=3600', head=head)
        if path in ('/favicon.ico', '/favicon.svg'):
            return self.static('/assets/favicon.svg', head)
        if path.startswith(('/assets/', '/vendor/')):
            return self.static(path, head)
        return self.static('/404.html', head, 404)

    def do_GET(self):
        self.route_get()

    def do_HEAD(self):
        self.route_get(head=True)

    def _client_ip(self):
        return (self.headers.get('CF-Connecting-IP') or self.headers.get('X-Forwarded-For') or self.client_address[0] or 'local').split(',')[0].strip()

    def _same_origin_ok(self):
        sfs = (self.headers.get('Sec-Fetch-Site') or '').lower()
        if sfs and sfs not in ('same-origin', 'none'):
            return False
        origin = (self.headers.get('Origin') or '').rstrip('/')
        if origin and origin not in (PUBLIC_URL, f'http://{HOST}:{PORT}', f'http://localhost:{PORT}'):
            return False
        return True

    def _read_json(self):
        try:
            cl = int(self.headers.get('Content-Length') or '0')
        except ValueError:
            raise ValueError('요청 길이가 올바르지 않아요.')
        if cl <= 0 or cl > MAX_AI_BODY:
            raise ValueError('요청 크기가 너무 크거나 비어 있어요(최대 256KB).')
        raw = self.rfile.read(cl)
        try:
            obj = json.loads(raw.decode('utf-8'))
        except Exception:
            raise ValueError('JSON 형식이 올바르지 않아요.')
        if not isinstance(obj, dict):
            raise ValueError('요청 본문은 객체여야 해요.')
        return obj

    def _handle_convert(self, op, started):
        if converters is None:
            return self.send_json(503, {'error': '변환 엔진이 준비되지 않았어요.'})
        if not self._same_origin_ok():
            self.note('conv_block', 403, started)
            return self.send_json(403, {'error': '허용되지 않은 출처 요청입니다.'})
        if not _rate_ok('conv:' + self._client_ip(), limit=CONVERT_PER_MIN):
            self.note('conv_rl', 429, started)
            return self.send_json(429, {'error': '잠시 후 다시 시도해 주세요(분당 요청 한도 초과).'})
        try:
            cl = int(self.headers.get('Content-Length') or '0')
        except ValueError:
            return self.send_json(400, {'error': '요청 길이가 올바르지 않아요.'})
        if cl <= 0 or cl > MAX_CONVERT_BODY:
            return self.send_json(413, {'error': '파일이 비어 있거나 너무 커요(최대 40MB).'})
        raw = self.rfile.read(cl)
        fname = urllib.parse.unquote(self.headers.get('X-File-Name') or 'document.pdf')
        stem = re.sub(r'[\\/:*?"<>|\r\n]+', '_', pathlib.Path(fname).stem).strip()[:60] or 'document'
        try:
            params = json.loads(urllib.parse.unquote(self.headers.get('X-Params') or '{}'))
            if not isinstance(params, dict):
                params = {}
        except Exception:
            params = {}

        try:
            if op == 'protect':
                out_bytes, note = converters.protect_pdf(
                    raw, params.get('password', ''), params.get('owner_password', ''),
                    bool(params.get('allow_print', True)), bool(params.get('allow_copy', True)),
                )
                out_name, ctype = f'{stem}_암호.pdf', 'application/pdf'
            elif op == 'unlock':
                out_bytes, note = converters.unlock_pdf(raw, params.get('password', ''))
                out_name, ctype = f'{stem}_암호해제.pdf', 'application/pdf'
            elif op == 'repair':
                out_bytes, note = converters.repair_pdf(raw)
                out_name, ctype = f'{stem}_복구.pdf', 'application/pdf'
            elif op == 'office2pdf':
                out_bytes, note = converters.office_to_pdf(raw, fname)
                out_name, ctype = f'{stem}.pdf', 'application/pdf'
            elif op == 'pdf2word':
                out_bytes, note = converters.pdf_to_word(raw)
                out_name, ctype = f'{stem}.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            elif op == 'pdf2ppt':
                out_bytes, note = converters.pdf_to_ppt(raw, params.get('dpi', 150))
                out_name, ctype = f'{stem}.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            elif op == 'pdf2excel':
                out_bytes, note = converters.pdf_to_excel(raw)
                out_name, ctype = f'{stem}.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            elif op == 'ocrpdf':
                out_bytes, full_text, note = converters.ocr_pdf(raw)
                self.note('conv_' + op, 200, started)
                return self.send_json(200, {
                    'ok': True, 'filename': f'{stem}_OCR.pdf', 'note': note, 'text': full_text,
                    'pdf_b64': base64.b64encode(out_bytes).decode('ascii'),
                })
            else:
                return self.send_json(404, {'error': '알 수 없는 변환 기능이에요.'})

            self.note('conv_' + op, 200, started)
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(out_bytes)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Convert-Note', urllib.parse.quote(note, safe=''))
            self.send_header('X-Out-Name', urllib.parse.quote(out_name, safe=''))
            self.common_headers()
            self.end_headers()
            self.wfile.write(out_bytes)
        except ValueError as e:
            self.note('conv_bad_' + op, 400, started)
            return self.send_json(400, {'error': str(e)[:220]})
        except Exception as e:
            self.note('conv_err_' + op, 500, started)
            return self.send_json(500, {'error': f'변환 중 오류가 났어요: {str(e)[:140]}'})

    def do_POST(self):
        started = time.monotonic()
        path = self.path.split('?', 1)[0]
        if path.startswith('/api/convert/') and path[13:] in CONVERT_OPS:
            return self._handle_convert(path[13:], started)
        if path not in AI_POST_PATHS:
            return self.refuse()
        if not self._same_origin_ok():
            self.note('ai_block', 403, started)
            return self.send_json(403, {'error': '허용되지 않은 출처 요청입니다.'})
        if not _rate_ok(self._client_ip(), limit=AI_PER_MIN):
            self.note('ai_rl', 429, started)
            return self.send_json(429, {'error': '잠시 후 다시 시도해 주세요(분당 요청 한도 초과).'})
        try:
            body = self._read_json()
        except ValueError as e:
            self.note('ai_bad', 400, started)
            return self.send_json(400, {'error': str(e)})

        try:
            if path == '/api/ai/summary':
                text = str(body.get('text') or '').strip()[:36000]
                if len(text) < 20:
                    return self.send_json(400, {'error': '분석할 문서 내용(20자 이상)을 입력하거나 PDF를 올려 주세요.'})
                mode = str(body.get('mode') or 'summary')
                question = str(body.get('question') or '').strip()[:500]
                deep = bool(body.get('deep'))
                mode_inst = {
                    'summary': '문서의 핵심 내용을 (1) 3줄 핵심 요약 (2) 주요 내용 구조화 (3) 핵심 시사점·체크포인트 순으로 깔끔한 마크다운으로 정리하세요.',
                    'table': '문서의 핵심 항목·수치·일정·비교 대상을 마크다운 표(Table) 중심으로 한눈에 보이게 정리하고, 아래에 핵심 요약을 붙이세요.',
                    'terms': '문서에 등장하는 핵심 용어·개념을 학생·교사가 이해하기 쉽게 용어집 형태로 정리하고 핵심 관계를 설명하세요.',
                    'qa': f'문서에 근거하여 다음 질문에 정확하게 답하세요. 문서에 없는 내용은 추측하지 말고 문서에 없다고 밝히세요.\n질문: {question or "이 문서의 가장 중요한 핵심과 주의할 점은 무엇인가요?"}',
                }.get(mode, '문서의 핵심 내용을 체계적인 한국어 마크다운으로 요약하세요.')
                msgs = [
                    {'role': 'system', 'content': '당신은 한국 학교 교사·학생을 돕는 정확하고 간결한 로컬 문서 분석 AI입니다. 원문에 없는 사실을 지어내지 말고, 깔끔한 한국어 마크다운으로 답하세요.'},
                    {'role': 'user', 'content': f'{mode_inst}\n\n--- 문서 본문 ---\n{text}'},
                ]
                out, model_lbl = local_ai.chat(msgs, deep=deep, max_tokens=6000, temperature=0.25)   # 11/29 fixes3: 2200→6000(잘리면 이어 쓰기·잘림 알림은 local_ai)
                self.note('ai_summary', 200, started, model=model_lbl)
                return self.send_json(200, {'ok': True, 'result': out, 'model': model_lbl, 'ms': int((time.monotonic() - started) * 1000)})

            if path == '/api/ai/ppt':
                topic = str(body.get('topic') or '').strip()[:200]
                src = str(body.get('source_text') or '').strip()[:28000]
                if not topic and len(src) < 20:
                    return self.send_json(400, {'error': '발표 주제나 참고 자료를 입력해 주세요.'})
                audience = str(body.get('audience') or '고등학생 수업')[:60]
                n_slides = max(4, min(14, int(body.get('slides') or 8)))
                theme = str(body.get('theme') or 'navy')
                if theme not in pptx_builder.THEMES:
                    theme = 'navy'
                deep = bool(body.get('deep'))
                prompt = (
                    f'대상: {audience}\n주제: {topic or "참고 자료 기반 발표"}\n본문 슬라이드 수: {n_slides - 1}장 (표지 1장 별도, 총 {n_slides}장)\n'
                    '반드시 아래 JSON 스키마로만 응답하세요(설명 문구 금지):\n'
                    '{"eyebrow":"짧은 분류(예: 고등학교 정보 수업)","title":"프레젠테이션 제목","subtitle":"한 줄 부제","audience":"대상/과목 표기",'
                    '"slides":[{"layout":"bullets 또는 two_col","title":"슬라이드 제목(22자 이내)","subtitle":"한 줄 보조 설명(선택)",'
                    '"bullets":["구체적이고 간결한 핵심 문장 3~5개(각 45자 이내)"],"left_title":"two_col일 때 왼쪽 제목","left_bullets":["항목 2~4개"],'
                    '"right_title":"two_col일 때 오른쪽 제목","right_bullets":["항목 2~4개"],"key_takeaway":"하단 한 줄 핵심 정리(선택)"}]}\n'
                    '규칙: bullets와 two_col 레이아웃을 적절히 섞어 가독성 높게 구성하고, 한국어로 작성하세요.'
                )
                if src:
                    prompt += f'\n\n--- 참고 문서 ---\n{src}'
                msgs = [
                    {'role': 'system', 'content': '당신은 학교 수업·연수용 프레젠테이션을 설계하는 전문 교육 디자이너입니다. 요청된 순수 JSON만 출력하세요.'},
                    {'role': 'user', 'content': prompt},
                ]
                raw_out, model_lbl = local_ai.chat(msgs, deep=deep, max_tokens=6000, temperature=0.35, json_mode=True)   # 11/29 fixes3: 3200→6000
                deck = local_ai.extract_json(raw_out)
                if not isinstance(deck.get('slides'), list) or not deck['slides']:
                    raise RuntimeError('슬라이드 구성을 만들지 못했어요. 다시 시도해 주세요.')
                deck['slides'] = deck['slides'][:15]
                pptx_bytes = pptx_builder.build_pptx(deck, theme)
                safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', '_', str(deck.get('title') or topic or '프레젠테이션')).strip()[:48] or '프레젠테이션'
                self.note('ai_ppt', 200, started, model=model_lbl, slides=len(deck['slides']) + 1)
                return self.send_json(200, {
                    'ok': True, 'deck': deck, 'theme': theme, 'filename': f'{safe_name}.pptx',
                    'pptx_b64': base64.b64encode(pptx_bytes).decode('ascii'),
                    'model': model_lbl, 'ms': int((time.monotonic() - started) * 1000),
                })

            if path == '/api/ai/ppt-build':
                deck = body.get('deck')
                if not isinstance(deck, dict) or not isinstance(deck.get('slides'), list):
                    return self.send_json(400, {'error': '슬라이드 데이터가 올바르지 않아요.'})
                theme = str(body.get('theme') or 'navy')
                if theme not in pptx_builder.THEMES:
                    theme = 'navy'
                deck['slides'] = deck['slides'][:15]
                pptx_bytes = pptx_builder.build_pptx(deck, theme)
                safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', '_', str(deck.get('title') or '프레젠테이션')).strip()[:48] or '프레젠테이션'
                self.note('ai_ppt_build', 200, started, slides=len(deck['slides']) + 1)
                return self.send_json(200, {
                    'ok': True, 'filename': f'{safe_name}.pptx',
                    'pptx_b64': base64.b64encode(pptx_bytes).decode('ascii'),
                })

            if path == '/api/ai/lesson':
                subject = str(body.get('subject') or '정보')[:60]
                grade = str(body.get('grade') or '고등학교 2학년')[:60]
                topic = str(body.get('topic') or '').strip()[:200]
                src = str(body.get('source_text') or '').strip()[:28000]
                if not topic and len(src) < 20:
                    return self.send_json(400, {'error': '수업 주제나 참고 자료를 입력해 주세요.'})
                mode = str(body.get('mode') or 'all')
                deep = bool(body.get('deep'))
                mode_desc = {
                    'plan': '1차시(50분) 교수·학습 과정안(학습목표, 도입 8분 · 전개 32분 · 정리 10분 표, 교사 발문, 유의점)',
                    'worksheet': '학생용 탐구 활동지(핵심 개념 빈칸/정리, 단계별 탐구 과제 2~3개, 모둠 토의 질문, 자기평가 체크리스트)',
                    'quiz': '형성평가 5문항(객관식 3문항 + 서답형/서술형 2문항)과 정답·해설·서술형 채점 기준표(상/중/하)',
                    'all': '(1) 50분 수업 지도안(도입·전개·정리 표) (2) 학생 탐구 활동지 (3) 형성평가 4문항 + 정답·채점기준표를 모두 포함한 완성형 수업 패키지',
                }.get(mode, '50분 수업 지도안과 활동지')
                prompt = f'과목: {subject}\n대상: {grade}\n주제/단원: {topic or "참고 자료 기반"}\n작성 항목: {mode_desc}\n현장 교사가 바로 출력해 수업에 쓸 수 있게 구체적이고 실용적인 한국어 마크다운으로 작성하세요.'
                if src:
                    prompt += f'\n\n--- 교과서·참고 자료 ---\n{src}'
                msgs = [
                    {'role': 'system', 'content': '당신은 한국 중·고등학교 교육과정과 성취기준에 능통한 수석교사 수준의 수업 설계 AI입니다. 구체적이고 바로 활용 가능한 수업 자료를 작성하세요.'},
                    {'role': 'user', 'content': prompt},
                ]
                out, model_lbl = local_ai.chat(msgs, deep=deep, max_tokens=7000, temperature=0.35)   # 11/29 fixes3: 2800→7000(수업 자료 끝 잘림)
                self.note('ai_lesson', 200, started, model=model_lbl)
                return self.send_json(200, {'ok': True, 'result': out, 'model': model_lbl, 'ms': int((time.monotonic() - started) * 1000)})
        except Exception as e:
            self.note('ai_err', 502, started)
            return self.send_json(502, {'error': str(e)[:200]})

    def refuse(self):
        self.close_connection = True
        self.send_json(405, {'error': '허용되지 않은 요청 방식입니다.'}, (('Allow', 'GET, HEAD, POST'), ('Connection', 'close')))

    do_PUT = do_PATCH = do_DELETE = do_OPTIONS = refuse


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    sys.stdout.write(json.dumps({'t': int(time.time()), 'kind': 'start', 'host': HOST, 'port': PORT, 'files': len(STATIC.files), 'version': STATIC.version}) + '\n')
    sys.stdout.flush()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
