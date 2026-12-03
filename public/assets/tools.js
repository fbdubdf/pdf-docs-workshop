// 시나브로 문서 공방 — 브라우저 안 도구. 여기 있는 도구는 파일을 서버로 보내지 않는다(네트워크 요청 없음).
import {
  h, icon, iconBtn, IC, toast, fmtSize, baseName, readFile, parseRanges, toRanges, download, makeZip,
  loadPdfLib, loadPdfJs, openLib, openJs, renderPage, canvasBlob, visual, placeCentered, PdfError,
} from './lib.js';
import { AI_TOOLS, mountAiTool } from './ai-tools.js';
import { ILOVE_BROWSER_TOOLS, ILOVE_SERVER_TOOLS, mountCustomTool } from './ilove-tools.js';

const MAX_FILE = 300 * 1048576;      // 파일 하나 300MB 까지(탭 메모리 보호)
const MAX_PAGES = 5000;              // 쪽 수 한도
const MAX_IMG_PIXELS = 100e6;        // 그림 한 장 1억 화소까지
const IMG_WORK_PIXELS = 16e6;        // 이보다 큰 그림은 줄여서 넣는다

export const GROUPS = [
  { id: 'browser', name: 'PDF 정리 · 편집 · 자르기 · 서명 · 비교 (브라우저 16종)', note: '파일이 서버로 올라가지 않습니다 · 100% 브라우저 안 처리' },
  { id: 'server', name: 'Office ↔ PDF 변환 · 암호 · 복구 · 스캔 OCR (8종)', note: '학교 서버 임시 메모리 처리 · 작업 직후 파일 즉시 파기' },
  { id: 'ai', name: '로컬 AI 문서 요약 · PPT 생성 · 수업지도안 (3종)', note: '로컬 AI · 대화·파일 기록 0건' },
];

// ---------- 공용 화면 조각 ----------
function field(label, control, hint) {
  const id = control.id || (control.id = 'f' + Math.random().toString(36).slice(2, 8));
  return h('div', { class: 'k-field' }, h('label', { class: 'k-label', for: id, text: label }), control, hint ? h('p', { class: 'k-hint', text: hint }) : null);
}

function segmented(name, label, options, value, wide) {
  const id = 'sg-' + name;
  const box = h('div', { class: 'k-segmented', role: 'radiogroup', 'aria-labelledby': id },
    options.map(([v, t]) => h('label', {}, h('input', { type: 'radio', name, value: v, checked: v === value }), h('span', { text: t }))));
  const wrap = h('div', { class: 'k-field' + (wide ? ' wide' : '') }, h('span', { class: 'k-label', id, text: label }), box);
  wrap.value = () => (box.querySelector('input:checked') || {}).value;
  wrap.listen = (fn) => box.addEventListener('change', fn);
  return wrap;
}

function select(options, value) {
  return h('select', { class: 'k-select' }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value), text: t })));
}

function askPassword(retry) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'password', class: 'k-input', autocomplete: 'off', id: 'pw-in' });
    const dlg = h('dialog', { class: 'pw-dialog', 'aria-labelledby': 'pw-title' },
      h('h2', { id: 'pw-title', text: '암호가 걸린 PDF예요' }),
      h('p', { class: 'k-hint', text: retry ? '암호가 맞지 않아요. 다시 적어 주세요.' : '여는 암호를 적어 주세요. 암호는 이 브라우저 안에서만 쓰입니다.' }),
      field('여는 암호', input),
      h('div', { class: 'k-cluster k-cluster--end' },
        h('button', { type: 'button', class: 'k-btn k-btn--ghost', text: '그만두기', onclick: () => done(null) }),
        h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '열기', id: 'pw-ok', onclick: () => done(input.value) })));
    function done(v) { dlg.close(); dlg.remove(); resolve(v); }
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
  });
}

// ---------- 쪽 미리 보기 격자(고르기·순서 바꾸기·지우기·돌리기) ----------
class PageGrid {
  constructor(pdf, count, caps, onChange) {
    this.pdf = pdf; this.caps = caps; this.onChange = onChange || (() => {});
    this.items = Array.from({ length: count }, (_, i) => ({ src: i + 1, rot: 0, removed: false, selected: false }));
    this.el = h('div', { class: 'pages', role: 'list' });
    this.queue = []; this.working = false; this.last = null;
    this.io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) { this.io.unobserve(e.target); this.want(e.target._item); }
    }, { rootMargin: '300px' }) : null;
    this.items.forEach((it) => this.build(it));
    this.order();
  }

  build(it) {
    const c = this.caps;
    it.ph = h('span', { class: 'ph' });
    it.thumb = h('button', {
      type: 'button', class: 'thumb', 'aria-pressed': c.select ? 'false' : null,
      'aria-label': it.src + '쪽' + (c.select ? ' 고르기' : ''), title: it.src + '쪽',
      onclick: (e) => { if (c.select) this.toggle(it, e.shiftKey); },
    }, it.ph);
    it.num = h('span', { class: 'k-meta pnum', text: String(it.src) });
    const tools = h('span', { class: 'ptools' },
      c.reorder ? iconBtn(IC.left, '앞으로 옮기기', () => this.move(it, -1), 'sm') : null,
      c.reorder ? iconBtn(IC.right, '뒤로 옮기기', () => this.move(it, 1), 'sm') : null,
      c.rotate ? iconBtn(IC.rotR, '오른쪽으로 돌리기', () => this.rotate(it, 90), 'sm') : null,
      c.remove ? (it.del = iconBtn(IC.x, '이 쪽 지우기', () => this.remove(it), 'sm')) : null);
    it.el = h('div', { class: 'ptile', role: 'listitem', draggable: c.reorder ? 'true' : null }, it.thumb, h('span', { class: 'pfoot' }, it.num, tools));
    it.el._item = it;
    if (c.reorder) {
      it.el.addEventListener('dragstart', (e) => { this.drag = it; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(it.src)); });
      it.el.addEventListener('dragover', (e) => { if (this.drag && this.drag !== it) e.preventDefault(); });
      it.el.addEventListener('drop', (e) => {
        e.preventDefault();
        if (!this.drag || this.drag === it) return;
        const from = this.items.indexOf(this.drag), to = this.items.indexOf(it);
        this.items.splice(to, 0, this.items.splice(from, 1)[0]);
        this.drag = null; this.order(); this.onChange();
      });
    }
    if (this.io && this.pdf) this.io.observe(it.el);
    else if (this.pdf) this.want(it);
  }

  order() { this.el.append(...this.items.map((it) => it.el)); }

  want(it) { this.queue.push(it); this.pump(); }

  async pump() {
    if (this.working) return;
    this.working = true;
    while (this.queue.length) {
      const it = this.queue.shift();
      try {
        const page = await this.pdf.getPage(it.src);
        const rotation = (page.rotate + it.rot) % 360;
        const base = page.getViewport({ scale: 1, rotation });
        const target = 150 * Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: target / Math.max(base.width, 1), rotation });
        const canvas = h('canvas', { width: Math.max(1, Math.floor(vp.width)), height: Math.max(1, Math.min(4000, Math.floor(vp.height))) });
        const cx = canvas.getContext('2d', { alpha: false });
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: cx, canvas, viewport: vp }).promise;
        page.cleanup();
        it.ph.replaceChildren(canvas);
        it.ph.classList.add('ready');
      } catch (e) { it.ph.classList.add('failed'); }
    }
    this.working = false;
  }

  toggle(it, range) {
    const on = !it.selected;
    if (range && this.last && this.last !== it) {
      const a = this.items.indexOf(this.last), b = this.items.indexOf(it);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.mark(this.items[i], on);
    } else this.mark(it, on);
    this.last = it; this.onChange();
  }

  mark(it, on) { it.selected = on; it.thumb.setAttribute('aria-pressed', String(on)); }

  setSelected(list) { const s = new Set(list); this.items.forEach((it) => this.mark(it, s.has(it.src))); this.onChange(); }

  selected() { return this.items.filter((it) => it.selected).map((it) => it.src); }

  move(it, d) {
    const i = this.items.indexOf(it), j = i + d;
    if (j < 0 || j >= this.items.length) return;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    this.order(); this.onChange();
    const btn = it.el.querySelector(d < 0 ? '[aria-label="앞으로 옮기기"]' : '[aria-label="뒤로 옮기기"]');
    if (btn) btn.focus();
  }

  rotate(it, deg) {
    it.rot = (it.rot + deg + 360) % 360;
    it.ph.classList.remove('ready');
    if (this.pdf) this.want(it);
    it.el.dataset.rot = it.rot;
    this.onChange();
  }

  rotateAll(deg) { this.items.forEach((it) => this.rotate(it, deg)); }

  remove(it) {
    it.removed = !it.removed;
    it.el.classList.toggle('removed', it.removed);
    const label = it.removed ? '이 쪽 되살리기' : '이 쪽 지우기';
    it.del.setAttribute('aria-label', label); it.del.title = label;
    it.del.replaceChildren(icon(it.removed ? IC.undo : IC.x, 18));
    this.onChange();
  }
}

// pdf-lib 문서에서 쪽을 골라 새 PDF 바이트로
async function buildPdf(src, pages) {
  const L = await loadPdfLib();
  const out = await L.PDFDocument.create();
  const copied = await out.copyPages(src, pages.map((p) => p.src - 1));
  copied.forEach((pg, i) => {
    const rot = pages[i].rot || 0;
    if (rot) pg.setRotation(L.degrees((pg.getRotation().angle + rot) % 360));
    out.addPage(pg);
  });
  return out.save();
}

async function openBoth(ctx, file) {
  if (file.size > MAX_FILE) throw new Error('파일이 너무 커요(' + fmtSize(MAX_FILE) + '까지).');
  ctx.say('파일을 읽는 중…');
  const bytes = await readFile(file);
  const lib = await openLib(bytes);
  const count = lib.getPageCount();
  if (count > MAX_PAGES) throw new Error('쪽이 너무 많아요(' + MAX_PAGES + '쪽까지).');
  let js = null;
  try { js = await openJs(bytes); } catch (e) { /* 미리 보기 없이 계속 */ }
  return { bytes, lib, js, count, name: file.name, base: baseName(file.name) };
}

function summary(doc) {
  return h('p', { class: 'k-meta fileline' }, h('strong', { text: doc.name }), ' · ' + doc.count + '쪽 · ' + fmtSize(doc.bytes.length));
}

// ---------- 1. 합치기 ----------
function mergeTool(ctx) {
  const files = [];
  const list = h('ol', { class: 'flist' });
  const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '합치기', id: 'run' });
  ctx.work.append(list, h('p', { class: 'k-hint', text: '위에서부터 차례로 이어 붙입니다. 화살표로 순서를 바꾸세요. 파일을 더 넣으려면 위 칸에 다시 놓으면 됩니다.' }), h('div', { class: 'k-cluster' }, btn));
  function draw() {
    list.replaceChildren(...files.map((f, i) => h('li', { class: 'frow' },
      h('span', { class: 'fname' }, h('strong', { text: f.name }), h('span', { class: 'k-meta', text: f.count + '쪽 · ' + fmtSize(f.bytes.length) })),
      h('span', { class: 'ptools' },
        iconBtn(IC.up, '위로 옮기기', () => { if (i) { [files[i - 1], files[i]] = [files[i], files[i - 1]]; draw(); } }, 'sm'),
        iconBtn(IC.down, '아래로 옮기기', () => { if (i < files.length - 1) { [files[i + 1], files[i]] = [files[i], files[i + 1]]; draw(); } }, 'sm'),
        iconBtn(IC.x, '목록에서 빼기', () => { files.splice(i, 1); draw(); }, 'sm')))));
    ctx.work.hidden = !files.length;
    btn.disabled = files.length < 2;
    btn.title = files.length < 2 ? 'PDF를 두 개 이상 넣어 주세요' : '';
  }
  btn.onclick = () => ctx.run(btn, async () => {
    const L = await loadPdfLib();
    const out = await L.PDFDocument.create();
    let n = 0;
    for (const f of files) {
      ctx.say('합치는 중… ' + (++n) + ' / ' + files.length);
      const src = await openLib(f.bytes);
      (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
      if (out.getPageCount() > MAX_PAGES * 2) throw new Error('합친 쪽 수가 너무 많아요.');
    }
    return { bytes: await out.save(), name: baseName(files[0].name) + '-합침.pdf', type: 'application/pdf' };
  });
  return {
    async add(list2) {
      for (const file of list2) {
        if (file.size > MAX_FILE) throw new Error('"' + file.name + '" 파일이 너무 커요(' + fmtSize(MAX_FILE) + '까지).');
        if (files.length >= 100) throw new Error('한 번에 100개까지 합칠 수 있어요.');
        ctx.say('"' + file.name + '" 읽는 중…');
        const bytes = await readFile(file);
        try {
          const doc = await openLib(bytes);
          files.push({ name: file.name, bytes, count: doc.getPageCount() });
        } catch (e) { draw(); throw new Error('"' + file.name + '": ' + e.message); }
      }
      draw(); ctx.say(files.length + '개 파일이 준비됐어요.');
    },
  };
}

// ---------- 2. 나누기·쪽 뽑기 ----------
function splitTool(ctx) {
  return {
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const range = h('input', { type: 'text', class: 'k-input', inputmode: 'text', placeholder: '예: 1-3, 5, 8-', id: 'range' });
      const mode = segmented('mode', '나누는 방법', [['one', '고른 쪽을 한 파일로'], ['each', '고른 쪽을 한 쪽씩'], ['every', '몇 쪽씩 끊기']], 'one', true);
      const every = h('input', { type: 'number', class: 'k-input', min: 1, max: doc.count, value: Math.min(2, doc.count), id: 'every' });
      const everyField = field('몇 쪽씩', every);
      everyField.hidden = true;
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '나누기', id: 'run' });
      const grid = new PageGrid(doc.js, doc.count, { select: true }, () => { range.value = toRanges(grid.selected()); });
      range.addEventListener('change', () => {
        try { grid.setSelected(range.value.trim() ? parseRanges(range.value, doc.count) : []); } catch (e) { ctx.fail(e); }
      });
      mode.listen(() => { everyField.hidden = mode.value() !== 'every'; });
      const pad = (n) => String(n).padStart(String(doc.count).length, '0');
      btn.onclick = () => ctx.run(btn, async () => {
        const m = mode.value();
        if (m === 'every') {
          const n = Math.floor(+every.value);
          if (!(n >= 1 && n <= doc.count)) throw new Error('몇 쪽씩 끊을지 1부터 ' + doc.count + ' 사이로 적어 주세요.');
          const outs = [];
          for (let a = 1; a <= doc.count; a += n) {
            const b = Math.min(doc.count, a + n - 1);
            ctx.say('나누는 중… ' + b + ' / ' + doc.count);
            const pages = []; for (let i = a; i <= b; i++) pages.push({ src: i });
            outs.push({ name: doc.base + '-' + pad(a) + (b > a ? '~' + pad(b) : '') + '.pdf', bytes: await buildPdf(doc.lib, pages) });
          }
          return outs.length === 1 ? { ...outs[0], type: 'application/pdf' } : { blob: makeZip(outs), name: doc.base + '-나눔.zip', count: outs.length };
        }
        const sel = range.value.trim() ? parseRanges(range.value, doc.count) : grid.selected();
        if (!sel.length) throw new Error('뽑을 쪽을 눌러 고르거나 쪽 번호를 적어 주세요.');
        if (m === 'one' || sel.length === 1) {
          return { bytes: await buildPdf(doc.lib, sel.map((s) => ({ src: s }))), name: doc.base + '-' + (sel.length === 1 ? pad(sel[0]) + '쪽' : '뽑음') + '.pdf', type: 'application/pdf' };
        }
        const outs = [];
        for (const s of sel) {
          ctx.say('나누는 중… ' + (outs.length + 1) + ' / ' + sel.length);
          outs.push({ name: doc.base + '-' + pad(s) + '.pdf', bytes: await buildPdf(doc.lib, [{ src: s }]) });
        }
        return { blob: makeZip(outs), name: doc.base + '-나눔.zip', count: outs.length };
      });
      ctx.work.replaceChildren(summary(doc),
        h('div', { class: 'opts' }, mode, field('쪽 번호', range, '쪽 그림을 눌러 골라도 됩니다(Shift 를 누른 채 누르면 사이를 한꺼번에).'), everyField),
        h('div', { class: 'k-cluster' }, btn,
          h('button', { type: 'button', class: 'k-btn k-btn--ghost', text: '모두 고르기', onclick: () => grid.setSelected(grid.items.map((i) => i.src)) }),
          h('button', { type: 'button', class: 'k-btn k-btn--quiet', text: '모두 풀기', onclick: () => grid.setSelected([]) })),
        grid.el);
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 3·4. 쪽 정리(순서·지우기) / 돌리기 ----------
function gridTool(caps, suffix, verb) {
  return (ctx) => ({
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: verb, id: 'run' });
      const grid = new PageGrid(doc.js, doc.count, caps, () => {
        const left = grid.items.filter((i) => !i.removed).length;
        info.textContent = caps.remove ? '남는 쪽 ' + left + ' / ' + doc.count : '';
      });
      const info = h('span', { class: 'k-meta', text: '' });
      btn.onclick = () => ctx.run(btn, async () => {
        const pages = grid.items.filter((i) => !i.removed);
        if (!pages.length) throw new Error('쪽이 하나는 남아 있어야 해요.');
        return { bytes: await buildPdf(doc.lib, pages), name: doc.base + '-' + suffix + '.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('p', { class: 'k-hint', text: caps.reorder ? '쪽을 끌어서 옮기거나, 쪽 아래 단추로 옮기기·돌리기·지우기를 하세요.' : '쪽 아래 단추로 한 쪽씩 돌리거나, 아래 단추로 모두 돌리세요.' }),
        h('div', { class: 'k-cluster' }, btn,
          caps.reorder ? null : h('button', { type: 'button', class: 'k-btn k-btn--ghost', id: 'all-left', onclick: () => grid.rotateAll(-90) }, icon(IC.rotL, 18), ' 모두 왼쪽으로'),
          caps.reorder ? null : h('button', { type: 'button', class: 'k-btn k-btn--ghost', id: 'all-right', onclick: () => grid.rotateAll(90) }, icon(IC.rotR, 18), ' 모두 오른쪽으로'),
          info),
        grid.el);
      ctx.grid = grid;
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  });
}

// ---------- 5. 쪽 번호 넣기 ----------
function numberTool(ctx) {
  return {
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const vpos = segmented('vpos', '세로 위치', [['bottom', '아래'], ['top', '위']], 'bottom');
      const hpos = segmented('hpos', '가로 위치', [['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']], 'center');
      const fmt = select([['n', '1'], ['n/t', '1 / ' + doc.count], ['-n-', '- 1 -']], 'n');
      const size = select([[9, '작게'], [11, '보통'], [14, '크게']], 11);
      const start = h('input', { type: 'number', class: 'k-input', min: 0, max: 99999, value: 1, id: 'start' });
      const from = h('input', { type: 'number', class: 'k-input', min: 1, max: doc.count, value: 1, id: 'from' });
      fmt.id = 'fmt';
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '쪽 번호 넣기', id: 'run' });
      btn.onclick = () => ctx.run(btn, async () => {
        const L = await loadPdfLib();
        const s0 = Math.floor(+start.value), f0 = Math.floor(+from.value);
        if (!(s0 >= 0 && s0 <= 99999)) throw new Error('시작 번호는 0부터 99999 사이로 적어 주세요.');
        if (!(f0 >= 1 && f0 <= doc.count)) throw new Error('몇 쪽부터 넣을지 1부터 ' + doc.count + ' 사이로 적어 주세요.');
        const out = await L.PDFDocument.load(doc.bytes, { updateMetadata: false });
        const font = await out.embedFont(L.StandardFonts.Helvetica);
        const fs = +size.value, margin = 28, total = doc.count - f0 + s0;
        out.getPages().forEach((page, i) => {
          if (i + 1 < f0) return;
          const n = i + 1 - f0 + s0;
          const text = fmt.value === 'n/t' ? n + ' / ' + total : fmt.value === '-n-' ? '- ' + n + ' -' : String(n);
          const vis = visual(page), tw = font.widthOfTextAtSize(text, fs);
          const cx = hpos.value() === 'left' ? margin + tw / 2 : hpos.value() === 'right' ? vis.width - margin - tw / 2 : vis.width / 2;
          const cy = vpos.value() === 'top' ? vis.height - margin : margin;
          const p = placeCentered(vis, cx, cy, tw, fs * 0.7, 0);
          page.drawText(text, { x: p.x, y: p.y, size: fs, font, color: L.rgb(0.13, 0.13, 0.13), rotate: L.degrees(p.angle) });
        });
        return { bytes: await out.save(), name: doc.base + '-쪽번호.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('div', { class: 'opts' }, vpos, hpos, field('모양', fmt), field('글자 크기', size), field('시작 번호', start), field('몇 쪽부터 넣을까요', from, '표지를 빼려면 2를 적으세요.')),
        h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 6. 워터마크 ----------
async function textPng(text, color) {
  const px = 120, font = '700 ' + px + 'px "Pretendard","Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif';
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width) + 24, hgt = Math.ceil(px * 1.45);
  const canvas = h('canvas', { width: Math.min(w, 6000), height: hgt });
  const cx = canvas.getContext('2d');
  cx.font = font; cx.fillStyle = color; cx.textBaseline = 'middle';
  cx.fillText(text, 12, hgt / 2, canvas.width - 24);
  const blob = await canvasBlob(canvas, 'image/png');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ratio: canvas.width / hgt };
}

function watermarkTool(ctx) {
  return {
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const text = h('input', { type: 'text', class: 'k-input', maxlength: 40, value: '견본', id: 'wm-text' });
      const size = segmented('wsize', '크기', [['0.3', '작게'], ['0.5', '보통'], ['0.75', '크게']], '0.5');
      const alpha = segmented('walpha', '진하기', [['0.12', '연하게'], ['0.22', '보통'], ['0.4', '진하게']], '0.22');
      const angle = segmented('wangle', '방향', [['45', '비스듬히'], ['0', '가로']], '45');
      const place = segmented('wplace', '놓는 곳', [['center', '가운데 하나'], ['tile', '여러 개 깔기']], 'center');
      const color = segmented('wcolor', '색', [['#555555', '회색'], ['#c62828', '빨강'], ['#1b4f9c', '파랑']], '#555555');
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '워터마크 넣기', id: 'run' });
      btn.onclick = () => ctx.run(btn, async () => {
        const t = text.value.trim();
        if (!t) throw new Error('워터마크로 넣을 글자를 적어 주세요.');
        const L = await loadPdfLib();
        const out = await L.PDFDocument.load(doc.bytes, { updateMetadata: false });
        const png = await textPng(t, color.value());
        const img = await out.embedPng(png.bytes);
        const deg = +angle.value(), op = +alpha.value(), frac = +size.value();
        for (const page of out.getPages()) {
          const vis = visual(page);
          const w = Math.min(vis.width, vis.height) * frac * (place.value() === 'tile' ? 0.6 : 1.2), hh = w / png.ratio;
          const spots = [];
          if (place.value() === 'tile') {
            const stepX = w * 1.5, stepY = Math.max(hh * 4, w * 0.9);
            for (let y = stepY / 2, row = 0; y < vis.height + stepY / 2; y += stepY, row++) {
              for (let x = (row % 2 ? stepX / 2 : 0); x < vis.width + stepX / 2; x += stepX) spots.push([x, y]);
            }
          } else spots.push([vis.width / 2, vis.height / 2]);
          for (const [cx, cy] of spots.slice(0, 200)) {
            const p = placeCentered(vis, cx, cy, w, hh, deg);
            page.drawImage(img, { x: p.x, y: p.y, width: w, height: hh, rotate: L.degrees(p.angle), opacity: op });
          }
        }
        return { bytes: await out.save(), name: doc.base + '-워터마크.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('div', { class: 'opts' }, field('넣을 글자', text, '한글·영문 40자까지'), size, alpha, angle, place, color),
        h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 7. 그림 → PDF ----------
function imageSize(b) {   // 그림을 풀기 전에 머리글만 읽어 크기를 안다(아주 큰 그림 막기)
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return [v.getUint32(16), v.getUint32(20)];
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return [v.getUint16(6, true), v.getUint16(8, true)];
  if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) return [Math.abs(v.getInt32(18, true)), Math.abs(v.getInt32(22, true))];
  if (b.length > 30 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const tag = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (tag === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
    if (tag === 'VP8 ') return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    if (tag === 'VP8L') { const n = v.getUint32(21, true); return [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)]; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(i + 7), v.getUint16(i + 5)];
      if (m === 0xff || (m >= 0xd0 && m <= 0xd9) || m === 0x01) { i += 2; continue; }
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}

function img2pdfTool(ctx) {
  const items = [];
  const list = h('ol', { class: 'ilist' });
  const paper = select([['auto', 'A4 (그림 방향에 맞춤)'], ['a4p', 'A4 세로'], ['a4l', 'A4 가로'], ['fit', '그림 크기 그대로']], 'auto');
  const margin = select([[0, '없음'], [24, '보통'], [48, '넓게']], 24);
  paper.id = 'paper'; margin.id = 'margin';
  const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: 'PDF 만들기', id: 'run' });
  ctx.work.append(h('div', { class: 'opts' }, field('종이', paper), field('여백', margin)), h('div', { class: 'k-cluster' }, btn), list);
  function draw() {
    list.replaceChildren(...items.map((it, i) => h('li', { class: 'irow' },
      h('img', { src: it.url, alt: '', class: 'ithumb' }),
      h('span', { class: 'fname' }, h('strong', { text: it.name }), h('span', { class: 'k-meta', text: it.w + '×' + it.h + ' · ' + fmtSize(it.size) })),
      h('span', { class: 'ptools' },
        iconBtn(IC.up, '위로 옮기기', () => { if (i) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); } }, 'sm'),
        iconBtn(IC.down, '아래로 옮기기', () => { if (i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); } }, 'sm'),
        iconBtn(IC.x, '목록에서 빼기', () => { URL.revokeObjectURL(it.url); items.splice(i, 1); draw(); }, 'sm')))));
    ctx.work.hidden = !items.length;
  }
  btn.onclick = () => ctx.run(btn, async () => {
    const L = await loadPdfLib();
    const out = await L.PDFDocument.create();
    const mg = +margin.value;
    let n = 0;
    for (const it of items) {
      ctx.say('그림을 넣는 중… ' + (++n) + ' / ' + items.length);
      const scale = Math.min(1, Math.sqrt(IMG_WORK_PIXELS / (it.w * it.h)));
      const bmp = await createImageBitmap(it.file, scale < 1 ? { resizeWidth: Math.round(it.w * scale), resizeHeight: Math.round(it.h * scale), resizeQuality: 'high' } : undefined);
      const canvas = h('canvas', { width: bmp.width, height: bmp.height });
      const cx = canvas.getContext('2d');
      const jpeg = it.file.type === 'image/jpeg';
      if (jpeg) { cx.fillStyle = '#fff'; cx.fillRect(0, 0, canvas.width, canvas.height); }
      cx.drawImage(bmp, 0, 0);
      bmp.close();
      let blob = await canvasBlob(canvas, jpeg ? 'image/jpeg' : 'image/png', 0.92);
      let asJpeg = jpeg;
      if (!jpeg && blob.size > 8 * 1048576) {   // 아주 큰 PNG 는 흰 바탕 JPG 로
        const c2 = h('canvas', { width: canvas.width, height: canvas.height }), x2 = c2.getContext('2d');
        x2.fillStyle = '#fff'; x2.fillRect(0, 0, c2.width, c2.height); x2.drawImage(canvas, 0, 0);
        blob = await canvasBlob(c2, 'image/jpeg', 0.9); asJpeg = true;
      }
      const data = new Uint8Array(await blob.arrayBuffer());
      const img = asJpeg ? await out.embedJpg(data) : await out.embedPng(data);
      const iw = canvas.width, ih = canvas.height;
      let pw, ph;
      if (paper.value === 'fit') { pw = iw * 0.75 + mg * 2; ph = ih * 0.75 + mg * 2; }   // 96dpi 기준 1px = 0.75pt
      else {
        const land = paper.value === 'a4l' || (paper.value === 'auto' && iw > ih);
        [pw, ph] = land ? [841.89, 595.28] : [595.28, 841.89];
      }
      const k = Math.min((pw - mg * 2) / iw, (ph - mg * 2) / ih);
      const dw = iw * k, dh = ih * k;
      out.addPage([pw, ph]).drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    }
    return { bytes: await out.save(), name: baseName(items[0].name) + (items.length > 1 ? '-그림모음' : '') + '.pdf', type: 'application/pdf' };
  });
  return {
    async add(files) {
      for (const file of files) {
        if (items.length >= 200) throw new Error('그림은 한 번에 200장까지 넣을 수 있어요.');
        if (file.size > 80 * 1048576) throw new Error('"' + file.name + '" 그림 파일이 너무 커요(80MB까지).');
        const head = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
        const dim = imageSize(head);
        if (!dim || !(dim[0] > 0 && dim[1] > 0)) throw new Error('"' + file.name + '" 은(는) 읽을 수 있는 그림이 아니에요(JPG·PNG·WebP·GIF·BMP).');
        if (dim[0] * dim[1] > MAX_IMG_PIXELS) throw new Error('"' + file.name + '" 그림이 너무 커요(' + dim[0] + '×' + dim[1] + '). 1억 화소 이하만 넣을 수 있어요.');
        try { (await createImageBitmap(file, { resizeWidth: 8, resizeHeight: 8 })).close(); } catch (e) { throw new Error('"' + file.name + '" 그림이 깨졌거나 열 수 없어요.'); }
        items.push({ file, name: file.name, size: file.size, w: dim[0], h: dim[1], url: URL.createObjectURL(file) });
      }
      draw(); ctx.say('그림 ' + items.length + '장이 준비됐어요.');
    },
  };
}

// ---------- 8. PDF → 그림 ----------
async function openForRead(ctx, file) {
  if (file.size > MAX_FILE) throw new Error('파일이 너무 커요(' + fmtSize(MAX_FILE) + '까지).');
  ctx.say('파일을 읽는 중…');
  const bytes = await readFile(file);
  const js = await openJs(bytes, askPassword);
  if (js.numPages > MAX_PAGES) throw new Error('쪽이 너무 많아요(' + MAX_PAGES + '쪽까지).');
  return { bytes, js, count: js.numPages, name: file.name, base: baseName(file.name) };
}

function pdf2imgTool(ctx) {
  return {
    async add([file]) {
      const doc = await openForRead(ctx, file);
      const type = segmented('itype', '그림 형식', [['jpg', 'JPG'], ['png', 'PNG']], 'jpg');
      const dpi = segmented('dpi', '선명도', [['96', '화면용'], ['150', '보통'], ['300', '인쇄용']], '150');
      const range = h('input', { type: 'text', class: 'k-input', placeholder: '비워 두면 모든 쪽', id: 'range' });
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '그림으로 바꾸기', id: 'run' });
      btn.onclick = () => ctx.run(btn, async () => {
        const sel = range.value.trim() ? parseRanges(range.value, doc.count) : Array.from({ length: doc.count }, (_, i) => i + 1);
        if (sel.length > 500) throw new Error('한 번에 500쪽까지 바꿀 수 있어요. 쪽 번호로 나눠서 해 주세요.');
        const png = type.value() === 'png', outs = [], pad = (n) => String(n).padStart(String(doc.count).length, '0');
        for (const n of sel) {
          ctx.say('그리는 중… ' + (outs.length + 1) + ' / ' + sel.length);
          const canvas = await renderPage(doc.js, n, +dpi.value() / 72);
          const blob = await canvasBlob(canvas, png ? 'image/png' : 'image/jpeg', 0.9);
          canvas.width = canvas.height = 0;
          outs.push({ name: doc.base + '-' + pad(n) + (png ? '.png' : '.jpg'), bytes: new Uint8Array(await blob.arrayBuffer()) });
        }
        return outs.length === 1 ? { bytes: outs[0].bytes, name: outs[0].name, type: png ? 'image/png' : 'image/jpeg' } : { blob: makeZip(outs), name: doc.base + '-그림.zip', count: outs.length };
      });
      ctx.work.replaceChildren(summary(doc), h('div', { class: 'opts' }, type, dpi, field('쪽 번호', range, '예: 1-3, 5')), h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 9. PDF → 글 ----------
function pdf2textTool(ctx) {
  return {
    async add([file]) {
      const doc = await openForRead(ctx, file);
      const pages = [];
      for (let n = 1; n <= doc.count; n++) {
        if (n % 5 === 1) ctx.say('글을 뽑는 중… ' + n + ' / ' + doc.count);
        const page = await doc.js.getPage(n);
        const tc = await page.getTextContent();
        let s = '';
        for (const it of tc.items) if (typeof it.str === 'string') s += it.str + (it.hasEOL ? '\n' : '');
        pages.push(s.replace(/[ \t]+\n/g, '\n').trim());
        page.cleanup();
      }
      const chars = pages.reduce((a, p) => a + p.replace(/\s/g, '').length, 0);
      const sep = h('input', { type: 'checkbox', checked: true, id: 'sep' });
      const area = h('textarea', { class: 'k-textarea out', readonly: true, rows: 16, id: 'text-out', 'aria-label': '뽑은 글' });
      const text = () => pages.map((p, i) => (sep.checked ? '── ' + (i + 1) + '쪽 ──\n' : '') + p).join('\n\n');
      const fill = () => { area.value = text(); };
      sep.addEventListener('change', fill); fill();
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', id: 'run' }, icon(IC.down2, 18), ' 글 파일(.txt) 받기');
      btn.onclick = () => ctx.run(btn, async () => ({ bytes: new TextEncoder().encode(text()), name: doc.base + '.txt', type: 'text/plain;charset=utf-8' }));
      const copy = h('button', { type: 'button', class: 'k-btn k-btn--ghost', id: 'copy', onclick: async () => {
        try { await navigator.clipboard.writeText(text()); toast('복사했어요', 'success'); } catch (e) { area.select(); toast('글 칸을 골라 두었어요. Ctrl+C 로 복사하세요.'); }
      } }, icon(IC.copy, 18), ' 복사');
      ctx.work.replaceChildren(summary(doc),
        chars ? null : h('p', { class: 'k-badge k-badge--warning notice', text: '글자 정보가 없는 PDF예요(스캔한 문서로 보여요). 이 도구로는 글을 뽑을 수 없어요.' }),
        h('label', { class: 'k-check' }, sep, h('span', { text: '쪽마다 구분선 넣기' })),
        area, h('div', { class: 'k-cluster' }, btn, copy));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽에서 글자 ' + chars.toLocaleString('ko-KR') + '자를 뽑았어요.');
      ctx.root.dataset.chars = chars;
    },
  };
}

// ---------- 10. PDF 용량 줄이기 ----------
function compressTool(ctx) {
  return {
    async add([file]) {
      const doc = await openForRead(ctx, file);
      const level = segmented('clevel', '줄이는 정도', [['light', '가볍게 (메일·첨부)'], ['medium', '보통 (균형)'], ['high', '선명하게 (인쇄)']], 'medium', true);
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '용량 줄이기', id: 'run' });
      const PRESET = { light: [96, 0.6], medium: [130, 0.75], high: [180, 0.86] };
      btn.onclick = () => ctx.run(btn, async () => {
        if (doc.count > 300) throw new Error('한 번에 300쪽까지 줄일 수 있어요. 나누기 도구로 나눠서 해 주세요.');
        const [dpi, q] = PRESET[level.value()] || PRESET.medium;
        const L = await loadPdfLib();
        const out = await L.PDFDocument.create();
        for (let n = 1; n <= doc.count; n++) {
          ctx.say('줄이는 중… ' + n + ' / ' + doc.count);
          const page = await doc.js.getPage(n);
          const vp1 = page.getViewport({ scale: 1 });
          page.cleanup();
          const canvas = await renderPage(doc.js, n, dpi / 72, 12e6);
          const blob = await canvasBlob(canvas, 'image/jpeg', q);
          canvas.width = canvas.height = 0;
          const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
          out.addPage([vp1.width, vp1.height]).drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        }
        const bytes = await out.save();
        const pct = Math.round((1 - bytes.length / Math.max(doc.bytes.length, 1)) * 100);
        const note = pct > 0 ? fmtSize(doc.bytes.length) + ' → ' + fmtSize(bytes.length) + ' (' + pct + '% 줄임)' : '원본(' + fmtSize(doc.bytes.length) + ')이 이미 더 작아 더 줄이지 못했어요';
        return { bytes, name: doc.base + '-용량줄임.pdf', type: 'application/pdf', extra: note };
      });
      ctx.work.replaceChildren(summary(doc),
        h('p', { class: 'k-hint', text: '사진·스캔이 많은 PDF에서 용량이 크게 줄어듭니다. 글자를 그림으로 다시 저장하므로 원본 파일은 따로 보관하세요.' }),
        h('div', { class: 'opts' }, level),
        h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 11. 한 장에 여러 쪽 모으기 (모아찍기) ----------
function nupTool(ctx) {
  return {
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const per = segmented('nup', '한 장에 넣을 쪽 수', [['2', '2쪽 (가로 A4)'], ['4', '4쪽 (세로 A4)'], ['6', '6쪽 (가로 A4)']], '2', true);
      const margin = select([[12, '좁게'], [24, '보통'], [36, '넓게']], 24);
      margin.id = 'nup-margin';
      const border = h('input', { type: 'checkbox', checked: true, id: 'nup-border' });
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '모아찍기 PDF 만들기', id: 'run' });
      btn.onclick = () => ctx.run(btn, async () => {
        const L = await loadPdfLib();
        const mode = +per.value();
        const [cols, rows, pw, ph] = mode === 4 ? [2, 2, 595.28, 841.89] : mode === 6 ? [3, 2, 841.89, 595.28] : [2, 1, 841.89, 595.28];
        const mg = +margin.value, gap = Math.max(8, mg * 0.5);
        const cellW = (pw - mg * 2 - gap * (cols - 1)) / cols;
        const cellH = (ph - mg * 2 - gap * (rows - 1)) / rows;
        const src = await openLib(doc.bytes);
        const out = await L.PDFDocument.create();
        const embedded = await out.embedPages(src.getPages());
        const step = cols * rows;
        for (let i = 0; i < embedded.length; i += step) {
          ctx.say('모으는 중… ' + Math.min(i + step, embedded.length) + ' / ' + embedded.length);
          const pg = out.addPage([pw, ph]);
          for (let j = 0; j < step && i + j < embedded.length; j++) {
            const ep = embedded[i + j];
            const col = j % cols, row = Math.floor(j / cols);
            const cx = mg + col * (cellW + gap);
            const cy = ph - mg - (row + 1) * cellH - row * gap;
            const k = Math.min(cellW / Math.max(ep.width, 1), cellH / Math.max(ep.height, 1));
            const dw = ep.width * k, dh = ep.height * k;
            const dx = cx + (cellW - dw) / 2, dy = cy + (cellH - dh) / 2;
            pg.drawPage(ep, { x: dx, y: dy, width: dw, height: dh });
            if (border.checked) pg.drawRectangle({ x: dx, y: dy, width: dw, height: dh, borderColor: L.rgb(0.75, 0.75, 0.75), borderWidth: 0.6 });
          }
        }
        return { bytes: await out.save(), name: doc.base + '-' + mode + '쪽모아찍기.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('div', { class: 'opts' }, per, field('여백', margin)),
        h('label', { class: 'k-check' }, border, h('span', { text: '쪽마다 얇은 테두리 그리기' })),
        h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽을 불러왔어요.');
    },
  };
}

// ---------- 12. 민감 정보 가리기 (영구 마스킹) ----------
function redactTool(ctx) {
  return {
    async add([file]) {
      const doc = await openForRead(ctx, file);
      let libDoc = null;
      try { libDoc = await openLib(doc.bytes); } catch (e) { /* 암호 PDF 등은 전체 그림 저장 */ }
      let cur = 1;
      const boxes = new Map();   // pageNum -> [{x,y,w,h,color}] (0..1 정규화 좌표)
      const listOf = (n) => { if (!boxes.has(n)) boxes.set(n, []); return boxes.get(n); };
      const color = segmented('rcolor', '가림 색', [['#111111', '검정'], ['#ffffff', '흰색']], '#111111');
      const prev = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', id: 'r-prev', text: '← 이전 쪽' });
      const next = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', id: 'r-next', text: '다음 쪽 →' });
      const pageLbl = h('span', { class: 'k-meta', id: 'r-page', text: '1 / ' + doc.count + '쪽' });
      const countLbl = h('span', { class: 'k-meta', id: 'r-count', text: '가린 영역 0개' });
      const undo = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', id: 'r-undo', text: '마지막 취소' });
      const clr = h('button', { type: 'button', class: 'k-btn k-btn--quiet k-btn--sm', id: 'r-clear', text: '이 쪽 지우기' });
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '가린 PDF 저장', id: 'run' });
      const canvas = h('canvas', { class: 'redact-canvas', id: 'r-canvas' });
      const stage = h('div', { class: 'redact-stage' }, canvas);
      let bg = null, drag = null;

      function updateMeta() {
        let total = 0, pgs = 0;
        for (const arr of boxes.values()) if (arr.length) { total += arr.length; pgs++; }
        pageLbl.textContent = cur + ' / ' + doc.count + '쪽';
        countLbl.textContent = '가린 영역 ' + total + '개' + (pgs ? ' (' + pgs + '개 쪽)' : '');
        prev.disabled = cur <= 1; next.disabled = cur >= doc.count;
        undo.disabled = !listOf(cur).length; clr.disabled = !listOf(cur).length;
      }
      function repaint() {
        if (!bg) return;
        const cx = canvas.getContext('2d');
        cx.clearRect(0, 0, canvas.width, canvas.height);
        cx.drawImage(bg, 0, 0);
        for (const b of listOf(cur)) {
          cx.fillStyle = b.color;
          cx.fillRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height);
          if (b.color === '#ffffff') { cx.strokeStyle = '#94a3b8'; cx.lineWidth = 1; cx.strokeRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height); }
        }
        if (drag) {
          const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
          const w = Math.abs(drag.x1 - drag.x0), hh = Math.abs(drag.y1 - drag.y0);
          cx.fillStyle = color.value() === '#ffffff' ? 'rgba(255,255,255,0.85)' : 'rgba(17,17,17,0.65)';
          cx.fillRect(x * canvas.width, y * canvas.height, w * canvas.width, hh * canvas.height);
          cx.strokeStyle = '#2563eb'; cx.lineWidth = 2; cx.strokeRect(x * canvas.width, y * canvas.height, w * canvas.width, hh * canvas.height);
        }
        updateMeta();
      }
      async function showPage(n) {
        cur = Math.max(1, Math.min(doc.count, n));
        bg = await renderPage(doc.js, cur, 1.5, 4e6);
        canvas.width = bg.width; canvas.height = bg.height;
        repaint();
      }
      function pt(e) {
        const r = canvas.getBoundingClientRect();
        return [Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(r.width, 1))), Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(r.height, 1)))];
      }
      canvas.addEventListener('pointerdown', (e) => {
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        const [x, y] = pt(e); drag = { x0: x, y0: y, x1: x, y1: y }; repaint();
      });
      canvas.addEventListener('pointermove', (e) => { if (!drag) return; const [x, y] = pt(e); drag.x1 = x; drag.y1 = y; repaint(); });
      canvas.addEventListener('pointerup', () => {
        if (!drag) return;
        const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
        const w = Math.abs(drag.x1 - drag.x0), hh = Math.abs(drag.y1 - drag.y0);
        drag = null;
        if (w > 0.005 && hh > 0.005) listOf(cur).push({ x, y, w, h: hh, color: color.value() });
        repaint();
      });
      prev.onclick = () => showPage(cur - 1);
      next.onclick = () => showPage(cur + 1);
      undo.onclick = () => { listOf(cur).pop(); repaint(); };
      clr.onclick = () => { boxes.set(cur, []); repaint(); };

      btn.onclick = () => ctx.run(btn, async () => {
        let total = 0; for (const arr of boxes.values()) total += arr.length;
        if (!total) throw new Error('가릴 영역을 화면에서 끌어 그려 주세요.');
        const L = await loadPdfLib();
        const out = await L.PDFDocument.create();
        for (let n = 1; n <= doc.count; n++) {
          const arr = boxes.get(n) || [];
          if (!arr.length && libDoc) {
            const [cp] = await out.copyPages(libDoc, [n - 1]);
            out.addPage(cp);
          } else {
            ctx.say('영구 가림 처리 중… ' + n + ' / ' + doc.count);
            const page = await doc.js.getPage(n);
            const vp1 = page.getViewport({ scale: 1 });
            page.cleanup();
            const c = await renderPage(doc.js, n, 180 / 72, 16e6);
            const cx = c.getContext('2d');
            for (const b of arr) { cx.fillStyle = b.color; cx.fillRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height); }
            const blob = await canvasBlob(c, 'image/jpeg', 0.9);
            c.width = c.height = 0;
            const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
            out.addPage([vp1.width, vp1.height]).drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
          }
        }
        return { bytes: await out.save(), name: doc.base + '-가림.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('p', { class: 'k-hint', text: '가릴 이름·학번·연락처 위를 마우스나 손가락으로 끌어 덮으세요. 가린 쪽은 그림으로 굳혀 아래 글자가 복사되지 않게 영구 삭제됩니다.' }),
        h('div', { class: 'opts' }, color),
        h('div', { class: 'redact-nav' }, prev, pageLbl, next, undo, clr, countLbl),
        stage,
        h('div', { class: 'k-cluster' }, btn));
      ctx.work.hidden = false;
      await showPage(1);
      ctx.say(doc.count + '쪽을 불러왔어요. 가릴 부분을 끌어 덮으세요.');
    },
  };
}

// ---------- 13. PDF 정보 정리·삭제 (메타데이터) ----------
function metadataTool(ctx) {
  return {
    async add([file]) {
      const doc = await openBoth(ctx, file);
      const tIn = h('input', { type: 'text', class: 'k-input', id: 'm-title', value: doc.lib.getTitle() || '' });
      const aIn = h('input', { type: 'text', class: 'k-input', id: 'm-author', value: doc.lib.getAuthor() || '' });
      const sIn = h('input', { type: 'text', class: 'k-input', id: 'm-subject', value: doc.lib.getSubject() || '' });
      const kIn = h('input', { type: 'text', class: 'k-input', id: 'm-keywords', value: doc.lib.getKeywords() || '' });
      const curProg = [doc.lib.getCreator(), doc.lib.getProducer()].filter(Boolean).join(' / ') || '(없음)';
      const stripProg = h('input', { type: 'checkbox', checked: true, id: 'm-strip' });
      const clearBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost', id: 'm-clear', text: '모든 정보 비우기', onclick: () => { tIn.value = ''; aIn.value = ''; sIn.value = ''; kIn.value = ''; stripProg.checked = true; toast('입력 칸을 모두 비웠어요. 저장을 누르면 반영됩니다.'); } });
      const btn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '정보 저장하기', id: 'run' });
      btn.onclick = () => ctx.run(btn, async () => {
        const L = await loadPdfLib();
        const out = await L.PDFDocument.load(doc.bytes, { updateMetadata: false });
        out.setTitle(tIn.value.trim());
        out.setAuthor(aIn.value.trim());
        out.setSubject(sIn.value.trim());
        const kw = kIn.value.split(',').map((x) => x.trim()).filter(Boolean);
        out.setKeywords(kw);
        if (stripProg.checked) { out.setCreator(''); out.setProducer(''); }
        return { bytes: await out.save(), name: doc.base + '-정보정리.pdf', type: 'application/pdf' };
      });
      ctx.work.replaceChildren(summary(doc),
        h('p', { class: 'k-hint', text: '현재 문서에 기록된 제작 프로그램 정보: ' + curProg }),
        h('div', { class: 'meta-grid' }, field('제목', tIn), field('작성자', aIn), field('주제', sIn), field('키워드 (쉼표 구분)', kIn)),
        h('label', { class: 'k-check' }, stripProg, h('span', { text: '제작 프로그램·변환 도구 흔적(Creator·Producer) 지우기' })),
        h('div', { class: 'k-cluster' }, btn, clearBtn));
      ctx.work.hidden = false; ctx.say(doc.count + '쪽의 문서 정보를 불러왔어요.');
    },
  };
}

const PDF = { ext: ['.pdf'], mime: 'application/pdf', hint: 'PDF · ' + fmtSize(MAX_FILE) + '까지' };
const IMG = { ext: ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'], mime: 'image/jpeg,image/png,image/webp,image/gif,image/bmp', hint: 'JPG · PNG · WebP · GIF · BMP, 200장까지' };

export const TOOLS = [
  { id: 'merge', group: 'browser', name: 'PDF 합치기', desc: '여러 PDF를 원하는 순서로 이어 한 파일로 만듭니다.', icon: ['M5 4h7v9H5z', 'M12 11h7v9h-7z', 'M8.5 16v4M6.5 18h4'], multiple: true, ...PDF, setup: mergeTool },
  { id: 'split', group: 'browser', name: 'PDF 나누기·쪽 뽑기', desc: '필요한 쪽만 뽑거나, 여러 파일로 나눕니다.', icon: ['M6 3h12v7H6z', 'M6 14h12v7H6z', 'M3 12h2M8 12h2M14 12h2M19 12h2'], ...PDF, setup: splitTool },
  { id: 'organize', group: 'browser', name: '쪽 순서 바꾸기·지우기', desc: '쪽을 끌어 순서를 바꾸고 필요 없는 쪽을 뺍니다.', icon: ['M4 4h6v7H4z', 'M14 4h6v7h-6z', 'M4 14h6v6H4z', 'M14 17h6M17.5 14.5 20 17l-2.5 2.5'], ...PDF, setup: gridTool({ reorder: true, remove: true, rotate: true }, '정리', '이대로 저장') },
  { id: 'rotate', group: 'browser', name: 'PDF 돌리기', desc: '누운 쪽을 바로 세웁니다. 한 쪽씩 또는 한꺼번에.', icon: ['M7 9h10v11H7z', 'M19 6a7 7 0 0 0-12-1M7 2v3h3'], ...PDF, setup: gridTool({ rotate: true }, '돌림', '이대로 저장') },
  { id: 'number', group: 'browser', name: '쪽 번호 넣기', desc: '쪽마다 번호를 넣습니다. 위치·모양·시작 번호를 고릅니다.', icon: ['M6 3h12v18H6z', 'M10.5 17h3M9 7h6M9 10h6'], ...PDF, setup: numberTool },
  { id: 'watermark', group: 'browser', name: '워터마크 넣기', desc: '"견본"·학교 이름 같은 글자를 쪽에 옅게 깝니다.', icon: ['M6 3h12v18H6z', 'M8.5 16.5l7-9M9 9h.01M15 15h.01'], ...PDF, setup: watermarkTool },
  { id: 'img2pdf', group: 'browser', name: '그림 → PDF', desc: '사진·그림 여러 장을 한 PDF로 묶습니다.', icon: ['M3 5h10v9H3z', 'M5 12l2.5-3 2 2.5L11 10l2 2', 'M15 10h6v10h-9v-3', 'M16 8l2 2-2 2'], multiple: true, ...IMG, setup: img2pdfTool },
  { id: 'pdf2img', group: 'browser', name: 'PDF → 그림', desc: '쪽을 JPG·PNG 그림으로 바꿉니다.', icon: ['M4 3h9v12H4z', 'M11 12h9v9h-9z', 'M13 19l2.5-3 2 2 1-1 1.5 2'], ...PDF, setup: pdf2imgTool },
  { id: 'pdf2text', group: 'browser', name: 'PDF → 글', desc: 'PDF 안의 글자를 뽑아 복사하거나 글 파일로 받습니다.', icon: ['M6 3h12v18H6z', 'M9 8h6M12 8v8'], ...PDF, setup: pdf2textTool },
  { id: 'compress', group: 'browser', name: 'PDF 용량 줄이기', desc: '사진·스캔이 많은 PDF의 용량을 줄여 메일·첨부에 맞춥니다.', icon: ['M6 3h12v18H6z', 'M12 7v5m-2.5-2.5L12 12l2.5-2.5', 'M9 16h6'], ...PDF, setup: compressTool },
  { id: 'nup', group: 'browser', name: '한 장에 여러 쪽 모으기', desc: '2쪽·4쪽·6쪽을 A4 한 장에 모아 인쇄용 유인물로 만듭니다.', icon: ['M3 5h18v14H3z', 'M12 5v14', 'M6 9h3M6 12h3M15 9h3M15 12h3'], ...PDF, setup: nupTool },
  { id: 'redact', group: 'browser', name: '민감 정보 가리기', desc: '이름·학번·연락처를 끌어 덮어 복사되지 않게 영구 삭제합니다.', icon: ['M6 3h12v18H6z', 'M8 9h8v3H8z', 'M9 15h6'], ...PDF, setup: redactTool },
  { id: 'metadata', group: 'browser', name: 'PDF 정보 정리·삭제', desc: '문서에 숨어 있는 작성자·제목·제작 프로그램 흔적을 고치거나 지웁니다.', icon: ['M6 3h12v18H6z', 'M12 9h.01M12 12v4'], ...PDF, setup: metadataTool },
  ...ILOVE_BROWSER_TOOLS,
  ...ILOVE_SERVER_TOOLS,
  ...AI_TOOLS,
];

// ---------- 도구 화면 틀 ----------
export function mountTool(tool, root) {
  if (tool.group === 'ai') return mountAiTool(tool, root);
  if (tool.mount) return mountCustomTool(tool, root);
  const input = h('input', { type: 'file', accept: tool.ext.join(',') + ',' + tool.mime, multiple: !!tool.multiple, id: 'file-input' });
  const dz = h('label', { class: 'dz', for: 'file-input' }, input, icon('M12 16V4M7 9l5-5 5 5M4 20h16', 28),
    h('span', {}, h('strong', { text: tool.multiple ? '파일들을 끌어다 놓거나' : '파일을 끌어다 놓거나' }), ' 눌러서 고르세요'),
    h('span', { class: 'k-meta', text: tool.hint }));
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite', id: 'status' });
  const work = h('section', { class: 'k-stack work', hidden: true, id: 'work', 'aria-label': '작업' });
  const again = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', hidden: true, id: 'again' }, icon(IC.down2, 16), ' 다시 받기');
  let last = null;
  const ctx = {
    tool, root, work,
    say(msg) { status.textContent = msg; status.dataset.state = 'info'; },
    fail(e) {
      const msg = e instanceof PdfError || (e && e.message && /[가-힣]/.test(e.message)) ? e.message : '처리하지 못했어요. 파일을 확인하고 다시 해 보세요.';
      status.textContent = msg; status.dataset.state = 'error';
      if (!(e instanceof PdfError) && !/[가-힣]/.test(String(e && e.message))) console.error(e);
    },
    async run(btn, fn) {
      if (btn.getAttribute('aria-busy') === 'true') return;
      btn.setAttribute('aria-busy', 'true'); btn.disabled = true; again.hidden = true;
      status.dataset.state = 'busy'; status.textContent = '처리하는 중…';
      const t0 = performance.now();
      try {
        const r = await fn();
        const blob = r.blob || new Blob([r.bytes], { type: r.type });
        last = { blob, name: r.name };
        download(blob, r.name);
        status.textContent = '"' + r.name + '" (' + fmtSize(blob.size) + (r.count ? ', 파일 ' + r.count + '개 묶음' : '') + (r.extra ? ' · ' + r.extra : '') + ') 을(를) 만들었어요. 내려받기가 시작됩니다.';
        status.dataset.state = 'done';
        status.dataset.ms = Math.round(performance.now() - t0);
        again.hidden = false;
      } catch (e) { ctx.fail(e); } finally { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    },
  };
  again.onclick = () => last && download(last.blob, last.name);
  const api = tool.setup(ctx);
  let taking = false;
  async function take(files) {
    if (taking || !files.length) return;
    const ok = files.filter((f) => tool.ext.some((x) => f.name.toLowerCase().endsWith(x)));
    if (!ok.length) return ctx.fail(new Error('이 도구는 ' + tool.ext.join(' · ') + ' 파일만 다뤄요.'));
    taking = true; dz.setAttribute('aria-busy', 'true');
    try { await api.add(tool.multiple ? ok : ok.slice(0, 1)); } catch (e) { ctx.fail(e); } finally { taking = false; dz.removeAttribute('aria-busy'); }
  }
  input.addEventListener('change', () => { const f = [...input.files]; input.value = ''; take(f); });
  for (const ev of ['dragenter', 'dragover']) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.dataset.over = 'true'; });
  for (const ev of ['dragleave', 'drop']) dz.addEventListener(ev, () => { delete dz.dataset.over; });
  dz.addEventListener('drop', (e) => { e.preventDefault(); take([...(e.dataTransfer ? e.dataTransfer.files : [])]); });
  // 칸 밖에 떨어뜨려도 브라우저가 파일을 열어 버리지 않게
  for (const ev of ['dragover', 'drop']) window.addEventListener(ev, (e) => { if (!dz.contains(e.target)) e.preventDefault(); });
  root.append(dz, h('div', { class: 'k-cluster statusline' }, status, again), work);
}
