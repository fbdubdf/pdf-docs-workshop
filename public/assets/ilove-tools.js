// 시나브로 문서 공방 — iLovePDF 확장 도구 11종 (브라우저 3종: 자르기·서명·비교 + 서버 임시처리 8종: 암호·복구·Office↔PDF·OCR)
import {
  h, icon, IC, toast, fmtSize, baseName, download, openLib, openJs, renderPage, visual, PdfError,
} from './lib.js';

const MAX_SERVER_FILE = 40 * 1048576;

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function makeField(label, el, hint) {
  return h('div', { class: 'k-field' },
    h('label', { class: 'k-label', text: label }),
    el,
    hint ? h('p', { class: 'k-hint', text: hint }) : null);
}

// ---------- 1) 브라우저 PDF 자르기 (Crop PDF) ----------
function mountCrop(root, setStatus) {
  const fileIn = h('input', { type: 'file', accept: '.pdf,application/pdf', id: 'crop-file' });
  const dz = h('label', { class: 'dz', for: 'crop-file' }, fileIn, icon('M12 16V4M7 9l5-5 5 5M4 20h16', 28),
    h('span', {}, h('strong', { text: '자를 PDF 파일을 끌어다 놓거나' }), ' 눌러서 고르세요'),
    h('span', { class: 'k-meta', text: '브라우저 안에서 처리 · 파일이 서버로 올라가지 않아요' }));

  const work = h('section', { class: 'k-card k-stack', hidden: true });
  const prevBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '← 이전 쪽' });
  const nextBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '다음 쪽 →' });
  const pInfo = h('span', { class: 'k-meta' });
  const scopeSel = h('select', { class: 'k-input k-input--sm ai-inline-sel' },
    h('option', { value: 'all', text: '모든 쪽에 같은 영역 자르기' }),
    h('option', { value: 'cur', text: '지금 보는 쪽만 자르기' }),
  );
  const resetBoxBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '영역 초기화' });
  const saveBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '자른 PDF 내려받기' });

  const canvas = h('canvas', { class: 'redact-canvas' });
  const stage = h('div', { class: 'redact-stage' }, canvas);
  const boxInfo = h('span', { class: 'k-meta', text: '페이지 위에서 마우스로 남길 영역을 드래그하세요.' });

  let curFile = null, jsDoc = null, pageNo = 1, baseImg = null;
  let rect = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }; // normalized [0..1]
  let dragging = false, sx = 0, sy = 0;

  function drawOverlay() {
    if (!baseImg) return;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(baseImg, 0, 0);
    const rx = rect.x * canvas.width, ry = rect.y * canvas.height;
    const rw = rect.w * canvas.width, rh = rect.h * canvas.height;
    ctx.save();
    ctx.fillStyle = 'rgba(15, 39, 68, 0.42)';
    ctx.fillRect(0, 0, canvas.width, ry);
    ctx.fillRect(0, ry + rh, canvas.width, canvas.height - (ry + rh));
    ctx.fillRect(0, ry, rx, rh);
    ctx.fillRect(rx + rw, ry, canvas.width - (rx + rw), rh);
    ctx.strokeStyle = '#1e64c8';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
    boxInfo.textContent = `남길 영역: 가로 ${Math.round(rect.w * 100)}% × 세로 ${Math.round(rect.h * 100)}%`;
  }

  async function showPage(n) {
    pageNo = Math.max(1, Math.min(jsDoc.numPages, n));
    pInfo.textContent = `${pageNo} / ${jsDoc.numPages}쪽`;
    prevBtn.disabled = pageNo <= 1;
    nextBtn.disabled = pageNo >= jsDoc.numPages;
    const pg = await jsDoc.getPage(pageNo);
    const vp1 = pg.getViewport({ scale: 1 });
    const scale = Math.min(1.6, 720 / vp1.width);
    await renderPage(pg, canvas, scale);
    baseImg = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    drawOverlay();
  }

  function ptOf(e) {
    const r = canvas.getBoundingClientRect();
    const cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const cy = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
    return [Math.max(0, Math.min(1, cx / r.width)), Math.max(0, Math.min(1, cy / r.height))];
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    dragging = true;
    [sx, sy] = ptOf(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const [ex, ey] = ptOf(e);
    rect = { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.max(0.05, Math.abs(ex - sx)), h: Math.max(0.05, Math.abs(ey - sy)) };
    drawOverlay();
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });

  prevBtn.onclick = () => showPage(pageNo - 1);
  nextBtn.onclick = () => showPage(pageNo + 1);
  resetBoxBtn.onclick = () => { rect = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }; drawOverlay(); };

  saveBtn.onclick = async () => {
    if (!curFile) return;
    saveBtn.disabled = true;
    setStatus('PDF 영역을 자르는 중…', 'busy');
    try {
      const { doc } = await openLib(curFile);
      const idxs = scopeSel.value === 'cur' ? [pageNo - 1] : Array.from({ length: doc.getPageCount() }, (_, i) => i);
      for (const idx of idxs) {
        const pg = doc.getPage(idx);
        const vis = visual(pg);
        // Convert top-left normalized rect to bottom-left visual coords, then to raw page coords
        const vx1 = rect.x * vis.width, vy1 = (1 - (rect.y + rect.h)) * vis.height;
        const vx2 = (rect.x + rect.w) * vis.width, vy2 = (1 - rect.y) * vis.height;
        const p1 = vis.map(vx1, vy1), p2 = vis.map(vx2, vy2);
        const x = Math.min(p1.x, p2.x), y = Math.min(p1.y, p2.y);
        const w = Math.max(20, Math.abs(p2.x - p1.x)), hh = Math.max(20, Math.abs(p2.y - p1.y));
        pg.setCropBox(x, y, w, hh);
        pg.setMediaBox(x, y, w, hh);
      }
      const bytes = await doc.save();
      const name = baseName(curFile.name) + '_자르기.pdf';
      download(new Blob([bytes], { type: 'application/pdf' }), name);
      setStatus(`"${name}" (${fmtSize(bytes.length)}) 저장 완료!`, 'done');
    } catch (e) { setStatus(e.message || '자르기에 실패했어요.', 'error'); } finally { saveBtn.disabled = false; }
  };

  async function take(f) {
    if (!f || !f.name.toLowerCase().endsWith('.pdf')) return setStatus('PDF 파일만 올려 주세요.', 'error');
    setStatus('PDF 여는 중…', 'busy');
    try {
      const opened = await openJs(f);
      curFile = f; jsDoc = opened.doc;
      work.hidden = false;
      await showPage(1);
      setStatus(`"${f.name}" (${jsDoc.numPages}쪽) — 남길 영역을 드래그한 뒤 내려받으세요.`, 'info');
    } catch (e) { setStatus(e instanceof PdfError ? e.message : 'PDF를 열지 못했어요.', 'error'); }
  }
  fileIn.onchange = () => { const f = fileIn.files?.[0]; fileIn.value = ''; take(f); };
  for (const ev of ['dragenter', 'dragover']) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.dataset.over = 'true'; });
  for (const ev of ['dragleave', 'drop']) dz.addEventListener(ev, () => { delete dz.dataset.over; });
  dz.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer?.files?.[0]); });

  work.append(
    h('div', { class: 'redact-nav' }, prevBtn, pInfo, nextBtn, scopeSel, resetBoxBtn),
    boxInfo,
    stage,
    h('div', { class: 'k-cluster' }, saveBtn),
  );
  root.append(dz, work);
}

// ---------- 2) 브라우저 PDF 서명 · 도장 넣기 (Sign PDF) ----------
function mountSign(root, setStatus) {
  const fileIn = h('input', { type: 'file', accept: '.pdf,application/pdf', id: 'sign-file' });
  const dz = h('label', { class: 'dz', for: 'sign-file' }, fileIn, icon('M12 16V4M7 9l5-5 5 5M4 20h16', 28),
    h('span', {}, h('strong', { text: '서명할 PDF 파일을 끌어다 놓거나' }), ' 눌러서 고르세요'),
    h('span', { class: 'k-meta', text: '손글씨 서명 또는 도장 PNG를 브라우저 안에서 PDF에 영구 삽입합니다' }));

  const work = h('section', { class: 'k-card k-stack', hidden: true });
  const pad = h('canvas', { class: 'sign-pad', width: '440', height: '140' });
  const inkSel = h('select', { class: 'k-input k-input--sm ai-inline-sel' },
    h('option', { value: '#111827', text: '검정 펜' }),
    h('option', { value: '#1d4ed8', text: '파랑 펜' }),
    h('option', { value: '#b91c1c', text: '빨강 도장색' }),
  );
  const clearPadBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '서명 지우기' });
  const stampIn = h('input', { type: 'file', accept: '.png,.jpg,.jpeg,image/png,image/jpeg', class: 'ai-hidden-file' });
  const stampBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '도장·서명 이미지 불러오기' });
  const sizeSlider = h('input', { type: 'range', min: '10', max: '50', value: '24' });
  const sizeVal = h('span', { class: 'k-meta', text: '크기 24%' });
  const prevBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '← 이전 쪽' });
  const nextBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '다음 쪽 →' });
  const pInfo = h('span', { class: 'k-meta' });
  const saveBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '서명된 PDF 내려받기' });

  const pdfCanvas = h('canvas', { class: 'redact-canvas' });
  const stage = h('div', { class: 'redact-stage' }, pdfCanvas);

  let curFile = null, jsDoc = null, pageNo = 1, baseImg = null;
  let pos = { x: 0.72, y: 0.85 }; // center normalized
  let customStampImg = null, hasDrawn = false, drawing = false;

  const pctx = pad.getContext('2d');
  pctx.lineCap = 'round'; pctx.lineJoin = 'round'; pctx.lineWidth = 3.2;

  function padPt(e) {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height)];
  }
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    drawing = true; hasDrawn = true; customStampImg = null;
    pctx.strokeStyle = inkSel.value;
    const [x, y] = padPt(e);
    pctx.beginPath(); pctx.moveTo(x, y);
  });
  pad.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const [x, y] = padPt(e);
    pctx.lineTo(x, y); pctx.stroke();
  });
  pad.addEventListener('pointerup', () => { drawing = false; drawPreview(); });

  clearPadBtn.onclick = () => { pctx.clearRect(0, 0, pad.width, pad.height); hasDrawn = false; customStampImg = null; drawPreview(); };
  stampBtn.onclick = () => stampIn.click();
  stampIn.onchange = async () => {
    const f = stampIn.files?.[0]; stampIn.value = '';
    if (!f) return;
    const img = new Image();
    img.onload = () => { customStampImg = img; hasDrawn = false; drawPreview(); toast(`"${f.name}" 이미지를 불러왔어요.`); };
    img.src = URL.createObjectURL(f);
  };
  sizeSlider.oninput = () => { sizeVal.textContent = `크기 ${sizeSlider.value}%`; drawPreview(); };

  function sigSource() {
    if (customStampImg) return customStampImg;
    if (hasDrawn) return pad;
    return null;
  }

  function drawPreview() {
    if (!baseImg) return;
    const ctx = pdfCanvas.getContext('2d');
    ctx.putImageData(baseImg, 0, 0);
    const src = sigSource();
    const wFrac = Number(sizeSlider.value) / 100;
    const sw = pdfCanvas.width * wFrac;
    const aspect = src ? (src.height / Math.max(1, src.width)) : (140 / 440);
    const sh = sw * aspect;
    const cx = pos.x * pdfCanvas.width, cy = pos.y * pdfCanvas.height;
    const x = cx - sw / 2, y = cy - sh / 2;
    ctx.save();
    if (src) ctx.drawImage(src, x, y, sw, sh);
    ctx.strokeStyle = '#1e64c8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x, y, sw, sh);
    ctx.restore();
  }

  pdfCanvas.addEventListener('pointerdown', (e) => {
    const r = pdfCanvas.getBoundingClientRect();
    pos = {
      x: Math.max(0.05, Math.min(0.95, (e.clientX - r.left) / r.width)),
      y: Math.max(0.05, Math.min(0.95, (e.clientY - r.top) / r.height)),
    };
    drawPreview();
  });

  async function showPage(n) {
    pageNo = Math.max(1, Math.min(jsDoc.numPages, n));
    pInfo.textContent = `${pageNo} / ${jsDoc.numPages}쪽`;
    prevBtn.disabled = pageNo <= 1; nextBtn.disabled = pageNo >= jsDoc.numPages;
    const pg = await jsDoc.getPage(pageNo);
    const vp1 = pg.getViewport({ scale: 1 });
    await renderPage(pg, pdfCanvas, Math.min(1.6, 720 / vp1.width));
    baseImg = pdfCanvas.getContext('2d').getImageData(0, 0, pdfCanvas.width, pdfCanvas.height);
    drawPreview();
  }
  prevBtn.onclick = () => showPage(pageNo - 1);
  nextBtn.onclick = () => showPage(pageNo + 1);

  saveBtn.onclick = async () => {
    const src = sigSource();
    if (!curFile || !src) return setStatus('먼저 위 서명 칸에 서명을 그리거나 도장 이미지를 올려 주세요.', 'error');
    saveBtn.disabled = true;
    setStatus('PDF에 서명을 삽입하는 중…', 'busy');
    try {
      const tmp = document.createElement('canvas');
      tmp.width = src.width; tmp.height = src.height;
      tmp.getContext('2d').drawImage(src, 0, 0);
      const pngBytes = await new Promise((res) => tmp.toBlob((b) => b.arrayBuffer().then(res), 'image/png'));

      const { doc } = await openLib(curFile);
      const img = await doc.embedPng(pngBytes);
      const pg = doc.getPage(pageNo - 1);
      const vis = visual(pg);
      const wFrac = Number(sizeSlider.value) / 100;
      const w = vis.width * wFrac;
      const hh = w * (src.height / Math.max(1, src.width));
      const vx = pos.x * vis.width - w / 2;
      const vy = (1 - pos.y) * vis.height - hh / 2;
      const pt = vis.map(vx, vy);
      pg.drawImage(img, { x: pt.x, y: pt.y, width: w, height: hh });
      const bytes = await doc.save();
      const name = baseName(curFile.name) + '_서명.pdf';
      download(new Blob([bytes], { type: 'application/pdf' }), name);
      setStatus(`"${name}" (${fmtSize(bytes.length)}) 저장 완료!`, 'done');
    } catch (e) { setStatus(e.message || '서명 저장에 실패했어요.', 'error'); } finally { saveBtn.disabled = false; }
  };

  async function take(f) {
    if (!f || !f.name.toLowerCase().endsWith('.pdf')) return setStatus('PDF 파일만 올려 주세요.', 'error');
    setStatus('PDF 여는 중…', 'busy');
    try {
      const opened = await openJs(f);
      curFile = f; jsDoc = opened.doc;
      work.hidden = false;
      await showPage(jsDoc.numPages); // 서명은 보통 마지막 쪽!
      setStatus(`"${f.name}" — 서명을 그린 뒤 PDF 위 원하는 위치를 클릭해 배치하세요.`, 'info');
    } catch (e) { setStatus(e instanceof PdfError ? e.message : 'PDF를 열지 못했어요.', 'error'); }
  }
  fileIn.onchange = () => { const f = fileIn.files?.[0]; fileIn.value = ''; take(f); };
  for (const ev of ['dragenter', 'dragover']) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.dataset.over = 'true'; });
  for (const ev of ['dragleave', 'drop']) dz.addEventListener(ev, () => { delete dz.dataset.over; });
  dz.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer?.files?.[0]); });

  work.append(
    h('div', { class: 'k-stack' },
      h('strong', { text: '1단계 · 서명 그리기 또는 도장 이미지 올리기' }),
      h('div', { class: 'k-cluster' }, inkSel, clearPadBtn, stampIn, stampBtn, sizeSlider, sizeVal),
      pad,
    ),
    h('div', { class: 'k-stack' },
      h('strong', { text: '2단계 · PDF에서 서명 놓을 위치 클릭' }),
      h('div', { class: 'redact-nav' }, prevBtn, pInfo, nextBtn),
      stage,
    ),
    h('div', { class: 'k-cluster' }, saveBtn),
  );
  root.append(dz, work);
}

// ---------- 3) 브라우저 PDF 비교하기 (Compare PDF) ----------
function mountCompare(root, setStatus) {
  const inA = h('input', { type: 'file', accept: '.pdf,application/pdf', class: 'ai-hidden-file' });
  const inB = h('input', { type: 'file', accept: '.pdf,application/pdf', class: 'ai-hidden-file' });
  const btnA = h('button', { type: 'button', class: 'k-btn k-btn--ghost', text: '원본 PDF (A) 선택' });
  const btnB = h('button', { type: 'button', class: 'k-btn k-btn--ghost', text: '수정본 PDF (B) 선택' });
  const lblA = h('span', { class: 'k-meta', text: '선택 안 됨' });
  const lblB = h('span', { class: 'k-meta', text: '선택 안 됨' });
  btnA.onclick = () => inA.click();
  btnB.onclick = () => inB.click();

  const work = h('section', { class: 'k-card k-stack', hidden: true });
  const prevBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '← 이전 쪽' });
  const nextBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '다음 쪽 →' });
  const pInfo = h('span', { class: 'k-meta' });
  const diffStat = h('span', { class: 'k-badge k-badge--success' });
  const cA = h('canvas', { class: 'cmp-canvas' });
  const cB = h('canvas', { class: 'cmp-canvas' });
  const cD = h('canvas', { class: 'cmp-canvas' });
  const textDiffBox = h('div', { class: 'cmp-text' });

  let docA = null, docB = null, pageNo = 1;

  async function renderCompare(n) {
    if (!docA || !docB) return;
    const maxP = Math.max(docA.numPages, docB.numPages);
    pageNo = Math.max(1, Math.min(maxP, n));
    pInfo.textContent = `${pageNo} / ${maxP}쪽 (A: ${docA.numPages}쪽 · B: ${docB.numPages}쪽)`;
    prevBtn.disabled = pageNo <= 1; nextBtn.disabled = pageNo >= maxP;

    const scale = 1.1;
    let tA = '', tB = '';
    if (pageNo <= docA.numPages) {
      const pgA = await docA.getPage(pageNo);
      await renderPage(pgA, cA, scale);
      tA = (await pgA.getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' ').trim();
    } else { cA.width = 400; cA.height = 560; }
    if (pageNo <= docB.numPages) {
      const pgB = await docB.getPage(pageNo);
      await renderPage(pgB, cB, scale);
      tB = (await pgB.getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' ').trim();
    } else { cB.width = 400; cB.height = 560; }

    // Visual pixel diff canvas
    const w = Math.max(cA.width, cB.width), hh = Math.max(cA.height, cB.height);
    cD.width = w; cD.height = hh;
    const ctxD = cD.getContext('2d');
    const tmpA = document.createElement('canvas'); tmpA.width = w; tmpA.height = hh;
    tmpA.getContext('2d').fillStyle = '#fff'; tmpA.getContext('2d').fillRect(0, 0, w, hh); tmpA.getContext('2d').drawImage(cA, 0, 0);
    const tmpB = document.createElement('canvas'); tmpB.width = w; tmpB.height = hh;
    tmpB.getContext('2d').fillStyle = '#fff'; tmpB.getContext('2d').fillRect(0, 0, w, hh); tmpB.getContext('2d').drawImage(cB, 0, 0);
    const dA = tmpA.getContext('2d').getImageData(0, 0, w, hh).data;
    const dB = tmpB.getContext('2d').getImageData(0, 0, w, hh).data;
    const out = ctxD.createImageData(w, hh);
    let diffPx = 0;
    for (let i = 0; i < dA.length; i += 4) {
      const dr = Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]);
      if (dr > 45) {
        diffPx++;
        out.data[i] = 225; out.data[i + 1] = 29; out.data[i + 2] = 72; out.data[i + 3] = 255;
      } else {
        const g = Math.round((dB[i] + dB[i + 1] + dB[i + 2]) / 3 * 0.35 + 165);
        out.data[i] = g; out.data[i + 1] = g; out.data[i + 2] = g; out.data[i + 3] = 255;
      }
    }
    ctxD.putImageData(out, 0, 0);
    const pct = (diffPx / (w * hh) * 100).toFixed(2);
    diffStat.textContent = diffPx === 0 ? '시각적으로 완전 동일' : `차이 픽셀 ${pct}% (빨간색 표시)`;

    // Simple word-level text comparison
    const wA = new Set(tA.split(/\s+/).filter(Boolean));
    const wB = new Set(tB.split(/\s+/).filter(Boolean));
    const removed = [...wA].filter((x) => !wB.has(x)).slice(0, 30);
    const added = [...wB].filter((x) => !wA.has(x)).slice(0, 30);
    textDiffBox.innerHTML = '';
    if (!removed.length && !added.length) {
      textDiffBox.append(h('p', { class: 'k-meta', text: '이 쪽의 텍스트 단어 구성이 동일합니다.' }));
    } else {
      if (removed.length) textDiffBox.append(h('p', { class: 'cmp-rem', text: '원본(A)에만 있는 단어: ' + removed.join(', ') }));
      if (added.length) textDiffBox.append(h('p', { class: 'cmp-add', text: '수정본(B)에 추가된 단어: ' + added.join(', ') }));
    }
  }

  async function tryReady() {
    if (docA && docB) {
      work.hidden = false;
      setStatus('두 PDF를 비교하고 있어요…', 'busy');
      await renderCompare(1);
      setStatus('비교 완료! 빨간색으로 표시된 부분이 두 문서의 시각적 차이입니다.', 'done');
    }
  }
  inA.onchange = async () => {
    const f = inA.files?.[0]; inA.value = ''; if (!f) return;
    try { docA = (await openJs(f)).doc; lblA.textContent = `${f.name} (${docA.numPages}쪽)`; await tryReady(); }
    catch (e) { setStatus(e.message || '원본 PDF를 열지 못했어요.', 'error'); }
  };
  inB.onchange = async () => {
    const f = inB.files?.[0]; inB.value = ''; if (!f) return;
    try { docB = (await openJs(f)).doc; lblB.textContent = `${f.name} (${docB.numPages}쪽)`; await tryReady(); }
    catch (e) { setStatus(e.message || '수정본 PDF를 열지 못했어요.', 'error'); }
  };
  prevBtn.onclick = () => renderCompare(pageNo - 1);
  nextBtn.onclick = () => renderCompare(pageNo + 1);

  work.append(
    h('div', { class: 'redact-nav' }, prevBtn, pInfo, nextBtn, diffStat),
    h('div', { class: 'cmp-grid' },
      h('div', { class: 'cmp-col' }, h('strong', { text: '원본 (A)' }), cA),
      h('div', { class: 'cmp-col' }, h('strong', { text: '수정본 (B)' }), cB),
      h('div', { class: 'cmp-col' }, h('strong', { text: '차이점 강조 (빨강)' }), cD),
    ),
    textDiffBox,
  );
  root.append(
    h('section', { class: 'k-card ai-grid2' },
      h('div', { class: 'k-stack' }, inA, btnA, lblA),
      h('div', { class: 'k-stack' }, inB, btnB, lblB),
    ),
    work,
  );
}

// ---------- 4) 서버 임시 처리 8종 공통 빌더 ----------
function makeServerTool(cfg) {
  return (root, setStatus) => {
    const fileIn = h('input', { type: 'file', accept: cfg.accept, id: 'srv-file' });
    const dz = h('label', { class: 'dz', for: 'srv-file' }, fileIn, icon('M12 16V4M7 9l5-5 5 5M4 20h16', 28),
      h('span', {}, h('strong', { text: cfg.dropLabel }), ' 눌러서 고르세요'),
      h('span', { class: 'k-meta', text: `${cfg.extHint} · 최대 40MB · 학교 서버 임시 처리 후 즉시 삭제` }));

    const picked = h('p', { class: 'k-meta', text: '' });
    const optsBox = h('div', { class: 'k-stack' });
    const getParams = cfg.buildOptions ? cfg.buildOptions(optsBox) : () => ({});
    const runBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: cfg.btnLabel, disabled: true });
    const againBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', hidden: true, text: '다시 내려받기' });

    const ocrOutBox = h('section', { class: 'k-card k-stack', hidden: true });
    const ocrTa = h('textarea', { class: 'out', readonly: true });
    const copyOcrBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '추출 텍스트 복사' });
    copyOcrBtn.onclick = async () => { try { await navigator.clipboard.writeText(ocrTa.value); toast('추출된 글자를 복사했어요.'); } catch {} };
    ocrOutBox.append(h('div', { class: 'ai-outhead' }, h('strong', { text: 'OCR로 추출된 글자 (PDF 안에도 검색 레이어로 삽입됨)' }), copyOcrBtn), ocrTa);

    let curFile = null, lastBlob = null, lastName = '';

    function take(f) {
      if (!f) return;
      if (f.size > MAX_SERVER_FILE) return setStatus('파일 크기는 최대 40MB까지 지원해요.', 'error');
      const ok = cfg.exts.some((ext) => f.name.toLowerCase().endsWith(ext));
      if (!ok) return setStatus(`지원 형식(${cfg.exts.join(', ')}) 파일만 올려 주세요.`, 'error');
      curFile = f;
      picked.textContent = `선택한 파일: ${f.name} (${fmtSize(f.size)})`;
      runBtn.disabled = false;
      setStatus('옵션을 확인한 뒤 아래 버튼을 눌러 주세요.', 'info');
    }

    fileIn.onchange = () => { const f = fileIn.files?.[0]; fileIn.value = ''; take(f); };
    for (const ev of ['dragenter', 'dragover']) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.dataset.over = 'true'; });
    for (const ev of ['dragleave', 'drop']) dz.addEventListener(ev, () => { delete dz.dataset.over; });
    dz.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer?.files?.[0]); });

    againBtn.onclick = () => lastBlob && download(lastBlob, lastName);

    runBtn.onclick = async () => {
      if (!curFile) return;
      let params;
      try { params = getParams(); } catch (e) { return setStatus(e.message, 'error'); }
      runBtn.disabled = true; againBtn.hidden = true; ocrOutBox.hidden = true;
      setStatus(cfg.busyMsg || '학교 서버에서 변환하는 중… (완료 즉시 임시 파일 삭제)', 'busy');
      try {
        const res = await fetch('/api/convert/' + cfg.op, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(curFile.name),
            'X-Params': encodeURIComponent(JSON.stringify(params || {})),
          },
          body: curFile,
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `변환 실패 (${res.status})`);
        }
        if (cfg.op === 'ocrpdf') {
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || 'OCR 실패');
          lastBlob = b64ToBlob(data.pdf_b64, 'application/pdf');
          lastName = data.filename;
          download(lastBlob, lastName);
          ocrTa.value = data.text || '';
          ocrOutBox.hidden = false;
          againBtn.hidden = false;
          setStatus(`"${lastName}" (${fmtSize(lastBlob.size)} · ${data.note}) 완료!`, 'done');
        } else {
          lastBlob = await res.blob();
          lastName = decodeURIComponent(res.headers.get('X-Out-Name') || cfg.defaultOut);
          const note = decodeURIComponent(res.headers.get('X-Convert-Note') || '');
          download(lastBlob, lastName);
          againBtn.hidden = false;
          setStatus(`"${lastName}" (${fmtSize(lastBlob.size)}${note ? ' · ' + note : ''}) 완료! 내려받기가 시작됩니다.`, 'done');
        }
      } catch (e) {
        setStatus(e.message || '처리에 실패했어요.', 'error');
      } finally {
        runBtn.disabled = false;
      }
    };

    root.append(
      dz,
      h('section', { class: 'k-card k-stack' },
        picked,
        optsBox,
        h('div', { class: 'k-cluster' }, runBtn, againBtn),
      ),
      ocrOutBox,
    );
  };
}

export const ILOVE_BROWSER_TOOLS = [
  { id: 'crop', group: 'browser', cat: 'edit', name: 'PDF 자르기', desc: '페이지 여백이나 원하는 영역을 마우스로 드래그해 깔끔하게 잘라냅니다.', icon: ['M6 2v14a2 2 0 0 0 2 2h14', 'M18 22V8a2 2 0 0 0-2-2H2'], mount: mountCrop },
  { id: 'sign', group: 'browser', cat: 'security', name: 'PDF 서명 · 도장 넣기', desc: '손글씨 서명을 직접 그리거나 도장 이미지를 올려 PDF 원하는 위치에 넣습니다.', icon: ['M3 17l6-6 4 4 8-8', 'M3 21h18'], mount: mountSign },
  { id: 'compare', group: 'browser', cat: 'edit', name: 'PDF 비교하기', desc: '두 PDF를 나란히 띄워 시각적 차이(빨간 하이라이트)와 글자 변화를 한눈에 비교합니다.', icon: ['M4 4h7v16H4z', 'M13 4h7v16h-7z'], mount: mountCompare },
];

export const ILOVE_SERVER_TOOLS = [
  {
    id: 'office2pdf', group: 'server', cat: 'convert', name: 'Word · PPT · Excel → PDF',
    desc: 'DOCX·PPTX·XLSX·ODT 등 오피스 문서를 한글 글꼴 깨짐 없이 PDF로 바꿉니다.',
    icon: ['M6 3h9l4 4v14H6z', 'M9 12h6M9 16h4'],
    mount: makeServerTool({
      op: 'office2pdf', accept: '.docx,.doc,.pptx,.ppt,.xlsx,.xls,.odt,.odp,.ods,.rtf,.txt',
      exts: ['.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls', '.odt', '.odp', '.ods', '.rtf', '.txt'],
      dropLabel: 'Word·PPT·Excel 파일을 끌어다 놓거나', extHint: 'DOCX · PPTX · XLSX · ODT 등',
      btnLabel: 'PDF로 변환하기', defaultOut: 'converted.pdf',
      busyMsg: 'LibreOffice로 한글 폰트를 유지하며 PDF로 변환 중…',
    }),
  },
  {
    id: 'pdf2word', group: 'server', cat: 'convert', name: 'PDF → Word (.docx)',
    desc: 'PDF 문서의 레이아웃과 표를 최대한 유지해 편집 가능한 Word(.docx)로 바꿉니다.',
    icon: ['M6 3h12v18H6z', 'M8.5 9l1.5 6 2-4 2 4 1.5-6'],
    mount: makeServerTool({
      op: 'pdf2word', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: 'Word로 바꿀 PDF를 끌어다 놓거나', extHint: 'PDF (최대 60쪽)',
      btnLabel: 'Word(.docx)로 변환하기', defaultOut: 'converted.docx',
      busyMsg: 'PDF 레이아웃·표를 분석해 Word(.docx)로 변환 중…',
    }),
  },
  {
    id: 'pdf2ppt', group: 'server', cat: 'convert', name: 'PDF → PowerPoint (.pptx)',
    desc: 'PDF 각 쪽을 선명한 파워포인트 슬라이드로 옮기고 발표자 노트에 글자도 넣습니다.',
    icon: ['M3 5h18v12H3z', 'M12 17v4M8 21h8'],
    mount: makeServerTool({
      op: 'pdf2ppt', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: 'PPT로 바꿀 PDF를 끌어다 놓거나', extHint: 'PDF (최대 60쪽)',
      btnLabel: 'PowerPoint(.pptx)로 변환하기', defaultOut: 'converted.pptx',
      buildOptions(box) {
        const dpi = h('select', { class: 'k-input' },
          h('option', { value: '150', selected: true, text: '표준 선명도 (150 DPI · 빠름)' }),
          h('option', { value: '180', text: '고화질 (180 DPI · 발표용)' }),
        );
        box.append(makeField('슬라이드 화질', dpi));
        return () => ({ dpi: Number(dpi.value) });
      },
    }),
  },
  {
    id: 'pdf2excel', group: 'server', cat: 'convert', name: 'PDF → Excel (.xlsx)',
    desc: 'PDF 안의 표를 자동으로 찾아 시트별 깔끔한 엑셀(.xlsx) 파일로 뽑아냅니다.',
    icon: ['M4 4h16v16H4z', 'M4 10h16M4 15h16M10 4v16'],
    mount: makeServerTool({
      op: 'pdf2excel', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: '표를 뽑아낼 PDF를 끌어다 놓거나', extHint: 'PDF (최대 60쪽)',
      btnLabel: 'Excel(.xlsx)로 표 추출하기', defaultOut: 'tables.xlsx',
      busyMsg: 'PDF 안의 표 구조를 분석해 엑셀 시트로 만드는 중…',
    }),
  },
  {
    id: 'protect', group: 'server', cat: 'security', name: 'PDF 암호 걸기',
    desc: 'AES-256 암호화로 PDF에 비밀번호를 걸고 인쇄·복사 권한을 제어합니다.',
    icon: ['M6 11h12v10H6z', 'M9 11V7a3 3 0 0 1 6 0v4'],
    mount: makeServerTool({
      op: 'protect', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: '암호를 걸 PDF를 끌어다 놓거나', extHint: 'PDF · AES-256 표준 암호화',
      btnLabel: '비밀번호 걸어 내려받기', defaultOut: 'protected.pdf',
      buildOptions(box) {
        const pw = h('input', { type: 'password', class: 'k-input', placeholder: '열 때 입력할 비밀번호' });
        const pw2 = h('input', { type: 'password', class: 'k-input', placeholder: '비밀번호 한 번 더 입력' });
        const prt = h('input', { type: 'checkbox', checked: true });
        const cpy = h('input', { type: 'checkbox', checked: true });
        box.append(
          h('div', { class: 'ai-grid2' }, makeField('비밀번호', pw), makeField('비밀번호 확인', pw2)),
          h('div', { class: 'k-cluster' },
            h('label', { class: 'ai-check' }, prt, h('span', { text: '인쇄 허용' })),
            h('label', { class: 'ai-check' }, cpy, h('span', { text: '글자 복사 허용' })),
          ),
        );
        return () => {
          if (!pw.value.trim()) throw new Error('비밀번호를 입력해 주세요.');
          if (pw.value !== pw2.value) throw new Error('비밀번호 확인이 서로 달라요.');
          return { password: pw.value, allow_print: prt.checked, allow_copy: cpy.checked };
        };
      },
    }),
  },
  {
    id: 'unlock', group: 'server', cat: 'security', name: 'PDF 암호 풀기',
    desc: '알고 있는 비밀번호를 입력해 암호 보호가 해제된 PDF로 다시 저장합니다.',
    icon: ['M6 11h12v10H6z', 'M9 11V7a3 3 0 0 1 5.6-1.5'],
    mount: makeServerTool({
      op: 'unlock', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: '암호가 걸린 PDF를 끌어다 놓거나', extHint: '비밀번호를 알고 있는 본인 문서용',
      btnLabel: '암호 풀고 내려받기', defaultOut: 'unlocked.pdf',
      buildOptions(box) {
        const pw = h('input', { type: 'password', class: 'k-input', placeholder: '현재 PDF 비밀번호' });
        box.append(makeField('현재 비밀번호', pw));
        return () => ({ password: pw.value });
      },
    }),
  },
  {
    id: 'repair', group: 'server', cat: 'security', name: 'PDF 복구하기',
    desc: '열리지 않거나 깨진 PDF 파일의 내부 구조를 재구성해 복구를 시도합니다.',
    icon: ['M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.2 2.2-3-3 2.2-2.2z'],
    mount: makeServerTool({
      op: 'repair', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: '손상된 PDF를 끌어다 놓거나', extHint: 'Ghostscript · MuPDF 구조 재구성',
      btnLabel: 'PDF 복구 시도하기', defaultOut: 'repaired.pdf',
      busyMsg: '손상된 PDF 구조를 재구성하는 중…',
    }),
  },
  {
    id: 'ocrpdf', group: 'server', cat: 'security', name: '스캔 PDF OCR (검색 가능하게)',
    desc: '스캔 이미지 PDF를 로컬 비전 AI로 읽어 Ctrl+F 검색·복사가 되는 한글 PDF로 바꿉니다.',
    icon: ['M4 7V4h3M17 4h3v3M4 17v3h3M17 20h3v-3', 'M8 12h8M8 9h5M8 15h6'],
    mount: makeServerTool({
      op: 'ocrpdf', accept: '.pdf,application/pdf', exts: ['.pdf'],
      dropLabel: '스캔 PDF를 끌어다 놓거나', extHint: '최대 15쪽 · 로컬 비전 AI (기록 0건)',
      btnLabel: '한글 OCR 실행 → 검색 가능한 PDF 받기', defaultOut: 'ocr.pdf',
      busyMsg: '로컬 비전 AI가 스캔 페이지를 읽고 투명 한글 검색 레이어를 입히는 중… (쪽당 3~8초)',
    }),
  },
];

export function mountCustomTool(tool, root) {
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite', id: 'status' });
  const setStatus = (msg, state = 'info') => { status.textContent = msg; status.dataset.state = state; };
  root.append(status);
  tool.mount(root, setStatus);
}
