// 시나브로 문서 공방 — 공용 도우미(브라우저 안 처리). 파일은 이 탭의 메모리에서만 다룬다.
export const V = document.documentElement.dataset.v || '';
const q = V ? '?v=' + V : '';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
export function icon(d, size = 20) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  for (const part of [].concat(d)) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', part);
    s.append(p);
  }
  return s;
}

// 뜻이 분명한 단추: 아이콘 + aria-label + title
export function iconBtn(d, label, onclick, cls = '') {
  return h('button', { type: 'button', class: 'k-icon-btn ' + cls, 'aria-label': label, title: label, onclick }, icon(d, 18));
}

export const IC = {
  left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
  x: 'M6 6l12 12M18 6 6 18', undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  rotR: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5', rotL: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  down2: 'M12 4v12M7 11l5 5 5-5M4 20h16', copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'], plus: 'M12 5v14M5 12h14',
};

export function toast(msg, type) {
  if (window.Kit && window.Kit.toast) window.Kit.toast(msg, { type });
  else console.log(msg);
}

export function fmtSize(n) {
  if (n < 1024) return n + 'B';
  if (n < 1048576) return (n / 1024).toFixed(0) + 'KB';
  return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + 'MB';
}

export function baseName(name) {
  return String(name || '문서').replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 120) || '문서';
}

export async function readFile(file) {
  return new Uint8Array(await file.arrayBuffer());
}

// "1-3, 5, 8-" → [1,2,3,5,8,…,max] (1부터, 오름차순, 겹침 없음). 잘못 쓰면 한국어 오류.
export function parseRanges(text, max) {
  const out = new Set();
  const s = String(text || '').replace(/\s+/g, '').replace(/[~–—]/g, '-');
  if (!s) throw new Error('쪽 번호를 적어 주세요. 예: 1-3, 5');
  for (const part of s.split(',')) {
    if (!part) continue;
    const m = /^(\d{1,6})?(-)?(\d{1,6})?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error('"' + part.slice(0, 20) + '" 는 읽을 수 없어요. 예: 1-3, 5, 8-');
    let a = m[1] ? +m[1] : 1;
    let b = m[2] ? (m[3] ? +m[3] : max) : a;
    if (!m[1] && m[2]) a = 1;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || b > max) throw new Error('쪽 번호는 1부터 ' + max + '까지예요.');
    for (let i = a; i <= b; i++) out.add(i);
  }
  if (!out.size) throw new Error('쪽 번호를 적어 주세요. 예: 1-3, 5');
  return [...out].sort((x, y) => x - y);
}

export function toRanges(list) {
  const a = [...list].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(i === j ? '' + a[i] : a[i] + '-' + a[j]);
    i = j;
  }
  return out.join(', ');
}

export function download(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 30000);
  return blob.size;
}

// ---------- zip(압축 없이 묶기만, 한글 이름은 UTF-8 표시) ----------
let CRC;
function crc32(u8) {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function makeZip(files) {
  if (files.length > 60000) throw new Error('한 번에 묶을 수 있는 파일 수를 넘었어요.');
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.bytes), size = f.bytes.length;
    if (offset + size > 0xf0000000) throw new Error('묶음이 너무 커요(4GB 미만만).');
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, f.bytes);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + size;
  }
  let csize = 0;
  for (const c of central) csize += c.byteLength;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

// ---------- PDF 라이브러리(사이트 안에 넣어 둔 것만) ----------
let pdfLibP, pdfJsP;
export function loadPdfLib() {
  pdfLibP = pdfLibP || new Promise((res, rej) => {
    const s = h('script', { src: '/vendor/pdf-lib/pdf-lib.min.js' + q });
    s.onload = () => res(window.PDFLib);
    s.onerror = () => rej(new Error('도구 파일을 불러오지 못했어요. 새로 고친 뒤 다시 해 보세요.'));
    document.head.append(s);
  });
  return pdfLibP;
}

export function loadPdfJs() {
  pdfJsP = pdfJsP || import('/vendor/pdfjs/pdf.min.mjs' + q).then((m) => {
    m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs' + q;
    return m;
  });
  return pdfJsP;
}

export class PdfError extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}

// pdf-lib 로 열기: 암호 걸린 파일·깨진 파일을 구별해 알려 준다
export async function openLib(bytes) {
  const L = await loadPdfLib();
  try {
    const doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
    if (!doc.getPageCount()) throw new Error('empty');
    return doc;
  } catch (e) {
    if (/encrypt/i.test(String(e && e.message))) throw new PdfError('encrypted', '암호가 걸린 PDF예요. 암호를 푼 파일로 다시 해 주세요.');
    throw new PdfError('broken', 'PDF 파일이 아니거나 깨진 파일이에요.');
  }
}

// pdf.js 로 열기(미리 보기·그림·글 뽑기). askPassword 가 있으면 암호를 물어 연다.
export async function openJs(bytes, askPassword) {
  const J = await loadPdfJs();
  const task = J.getDocument({
    data: bytes.slice(), cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
    wasmUrl: '/vendor/pdfjs/wasm/', enableXfa: false, isEvalSupported: false, stopAtErrors: false,
  });
  let tries = 0, asked = false, quit = false;
  task.onPassword = (update, reason) => {
    asked = true;
    if (!askPassword || tries >= 3) { task.destroy(); return; }
    tries++;
    askPassword(reason === 2).then((pw) => { if (pw == null) { quit = true; task.destroy(); } else update(pw); }, () => { quit = true; task.destroy(); });
  };
  try {
    return await task.promise;
  } catch (e) {
    if (asked || String(e && e.name) === 'PasswordException') {
      throw new PdfError('encrypted', !askPassword ? '암호가 걸린 PDF예요. 암호를 푼 파일로 다시 해 주세요.' : quit ? '암호 입력을 그만두었어요.' : '암호가 세 번 맞지 않았어요. 암호를 확인해 주세요.');
    }
    throw new PdfError('broken', 'PDF 파일이 아니거나 깨진 파일이에요.');
  }
}

// 쪽 하나를 캔버스에 그린다. maxPixels 를 넘으면 배율을 낮춘다(아주 큰 쪽 대비).
export async function renderPage(pdf, num, scale, maxPixels = 25e6, extraRot = 0) {
  const page = await pdf.getPage(num);
  let vp = page.getViewport({ scale, rotation: (page.rotate + extraRot) % 360 });
  const px = vp.width * vp.height;
  if (px > maxPixels) vp = page.getViewport({ scale: scale * Math.sqrt(maxPixels / px), rotation: (page.rotate + extraRot) % 360 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport: vp, intent: 'print' }).promise;
  page.cleanup();
  return canvas;
}

export function canvasBlob(canvas, type, quality) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('그림을 만들지 못했어요.'))), type, quality));
}

// 쪽이 돌아가 있어도(Rotate 90·180·270) 눈에 보이는 방향 기준으로 그리게 해 주는 좌표 변환
export function visual(page) {
  const box = page.getCropBox ? page.getCropBox() : page.getMediaBox();
  const r = ((page.getRotation().angle % 360) + 360) % 360;
  const W = box.width, H = box.height;
  const vw = r === 90 || r === 270 ? H : W, vh = r === 90 || r === 270 ? W : H;
  const map = (vx, vy) => {
    let ux, uy;
    if (r === 90) { ux = W - vy; uy = vx; } else if (r === 180) { ux = W - vx; uy = H - vy; } else if (r === 270) { ux = vy; uy = H - vx; } else { ux = vx; uy = vy; }
    return { x: box.x + ux, y: box.y + uy };
  };
  return { width: vw, height: vh, angle: r, map };
}

// 눈에 보이는 좌표 (cx, cy) 를 가운데로, 눈에 보이는 각도 deg(반시계) 로 놓을 때의 왼쪽 아래 점과 실제 각도
export function placeCentered(vis, cx, cy, w, hgt, deg) {
  const A = ((deg + vis.angle) * Math.PI) / 180, c = Math.cos(A), s = Math.sin(A);
  const p = vis.map(cx, cy);
  return { x: p.x - ((w / 2) * c - (hgt / 2) * s), y: p.y - ((w / 2) * s + (hgt / 2) * c), angle: deg + vis.angle };
}
