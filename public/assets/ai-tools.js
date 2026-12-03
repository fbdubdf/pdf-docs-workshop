// 시나브로 문서 공방 — 로컬 AI 문서·수업·PPT 도구 (기록·파일 저장 0건)
import { h, icon, IC, toast, fmtSize, download, openJs, PdfError } from './lib.js';

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function mdToHtml(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  let out = [], inUl = false, inOl = false, inTable = false, tblHead = false;
  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
    if (inTable) { out.push('</tbody></table></div>'); inTable = false; tblHead = false; }
  };
  const inline = (t) => escHtml(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { closeLists(); continue; }
    if (/^\|.+\|$/.test(line)) {
      const cells = line.slice(1, -1).split('|').map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) { tblHead = true; continue; }
      if (!inTable) {
        closeLists();
        const nextSep = lines[i + 1] && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim());
        out.push('<div class="ai-tbl-wrap"><table class="ai-tbl">');
        if (nextSep) {
          out.push('<thead><tr>' + cells.map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>');
          inTable = true; tblHead = true;
          continue;
        }
        out.push('<tbody>');
        inTable = true;
      }
      out.push('<tr>' + cells.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>');
      continue;
    }
    if (inTable) closeLists();
    const hm = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hm) { closeLists(); const lv = Math.min(4, hm[1].length + 1); out.push(`<h${lv}>${inline(hm[2])}</h${lv}>`); continue; }
    if (/^[-*•]\s+/.test(line)) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push('<li>' + inline(line.replace(/^[-*•]\s+/, '')) + '</li>');
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push('<li>' + inline(line.replace(/^\d+[.)]\s+/, '')) + '</li>');
      continue;
    }
    closeLists();
    out.push('<p>' + inline(line) + '</p>');
  }
  closeLists();
  return out.join('\n');
}

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function wordHtmlBlob(title, mdText) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escHtml(title)}</title>
<style>body{font-family:"Malgun Gothic",sans-serif;line-height:1.65;color:#182230;max-width:820px;margin:24px auto}
h2,h3,h4{color:#0f2744;margin-top:1.3em}table{border-collapse:collapse;width:100%;margin:12px 0}
th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left}th{background:#f1f5f9}</style></head>
<body><h1>${escHtml(title)}</h1>${mdToHtml(mdText)}</body></html>`;
  return new Blob(['\ufeff' + html], { type: 'application/msword;charset=utf-8' });
}

async function extractPdfToText(file, onProgress) {
  const { doc } = await openJs(file);
  const pages = Math.min(doc.numPages, 60);
  const parts = [];
  for (let p = 1; p <= pages; p++) {
    if (onProgress) onProgress(`PDF 글자 읽는 중… (${p}/${pages}쪽)`);
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    const txt = tc.items.map((it) => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
    if (txt) parts.push(`[${p}쪽]\n${txt}`);
    if (parts.join('\n\n').length > 35000) break;
  }
  return { text: parts.join('\n\n').slice(0, 35000), pages: doc.numPages, readPages: pages };
}

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `서버 응답 오류 (${res.status})`);
  return data;
}

function pdfAttachRow(textarea, setStatus) {
  const fileIn = h('input', { type: 'file', accept: '.pdf,.txt,.md,application/pdf,text/plain', class: 'ai-hidden-file' });
  const btn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm' }, icon('M12 16V4M7 9l5-5 5 5M4 20h16', 16), ' PDF·TXT에서 글자 불러오기');
  const note = h('span', { class: 'k-meta', text: 'PDF 파일은 브라우저 안에서 글자만 뽑아 텍스트 칸에 넣습니다.' });
  btn.onclick = () => fileIn.click();
  fileIn.onchange = async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    try {
      if (f.name.toLowerCase().endsWith('.pdf')) {
        setStatus('PDF를 브라우저에서 읽는 중…', 'busy');
        const r = await extractPdfToText(f, (m) => setStatus(m, 'busy'));
        if (!r.text.trim()) throw new Error('이 PDF는 글자 레이어가 없는 스캔본 같아요. 텍스트를 직접 붙여 넣어 주세요.');
        textarea.value = r.text;
        setStatus(`"${f.name}"에서 ${r.text.length.toLocaleString()}자를 불러왔어요 (${r.readPages}/${r.pages}쪽).`, 'info');
      } else {
        const txt = (await f.text()).slice(0, 35000);
        textarea.value = txt;
        setStatus(`"${f.name}"에서 ${txt.length.toLocaleString()}자를 불러왔어요.`, 'info');
      }
    } catch (e) {
      setStatus(e instanceof PdfError || /[가-힣]/.test(e.message) ? e.message : '파일을 읽지 못했어요.', 'error');
    }
  };
  return h('div', { class: 'k-cluster ai-attach' }, fileIn, btn, note);
}

function makeField(label, el, hint) {
  return h('div', { class: 'k-field' },
    h('label', { class: 'k-label', text: label }),
    el,
    hint ? h('p', { class: 'k-hint', text: hint }) : null);
}

function makeOutputBox(titlePrefix) {
  const wrap = h('section', { class: 'k-card k-stack ai-outbox', hidden: true });
  const meta = h('span', { class: 'k-meta' });
  const copyBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '복사' });
  const mdBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '마크다운(.md)' });
  const docBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '워드·한글(.doc)' });
  const clearBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '화면 지우기' });
  const body = h('div', { class: 'ai-md' });
  let curMd = '', curTitle = titlePrefix;

  copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(curMd); toast('클립보드에 복사했어요.'); } catch { toast('복사에 실패했어요.'); }
  };
  mdBtn.onclick = () => download(new Blob([curMd], { type: 'text/markdown;charset=utf-8' }), `${curTitle}.md`);
  docBtn.onclick = () => download(wordHtmlBlob(curTitle, curMd), `${curTitle}.doc`);
  clearBtn.onclick = () => { curMd = ''; body.innerHTML = ''; wrap.hidden = true; };

  wrap.append(
    h('div', { class: 'ai-outhead' }, h('strong', { text: '생성 결과' }), meta, h('div', { class: 'k-cluster' }, copyBtn, mdBtn, docBtn, clearBtn)),
    body,
  );
  return {
    el: wrap,
    show(md, model, ms, title) {
      curMd = md;
      curTitle = (title || titlePrefix).replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || titlePrefix;
      meta.textContent = `${model} · ${(ms / 1000).toFixed(1)}초 · 서버 저장 안 함`;
      body.innerHTML = mdToHtml(md);
      wrap.hidden = false;
      wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
  };
}

function mountSummary(root, setStatus) {
  const ta = h('textarea', { class: 'k-input ai-ta', rows: '9', placeholder: 'PDF를 불러오거나 요약·정리할 문서 내용을 붙여 넣으세요 (최대 36,000자).' });
  const mode = h('select', { class: 'k-input' },
    h('option', { value: 'summary', text: '핵심 요약 (3줄 요약 + 구조화 + 체크포인트)' }),
    h('option', { value: 'table', text: '표 중심 정리 (항목·일정·비교표)' }),
    h('option', { value: 'terms', text: '핵심 용어·개념 정리집' }),
    h('option', { value: 'qa', text: '문서 기반 질문답변 (Q&A)' }),
  );
  const qIn = h('input', { class: 'k-input', type: 'text', placeholder: '예: 이 공문에서 교사가 챙겨야 할 마감일과 제출 서류는?' });
  const qWrap = makeField('질문 (Q&A 모드일 때)', qIn);
  qWrap.hidden = true;
  mode.onchange = () => { qWrap.hidden = mode.value !== 'qa'; };

  const deepCb = h('input', { type: 'checkbox' });
  const deepLbl = h('label', { class: 'ai-check' }, deepCb, h('span', { text: '꼼꼼하게 분석하기 (조금 더 걸릴 수 있어요)' }));
  const runBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '로컬 AI로 문서 분석하기' });
  const out = makeOutputBox('문서요약');

  runBtn.onclick = async () => {
    const text = ta.value.trim();
    if (text.length < 20) return setStatus('문서 내용을 20자 이상 입력하거나 PDF를 불러와 주세요.', 'error');
    runBtn.disabled = true;
    setStatus('로컬 AI가 문서를 정리하고 있어요…', 'busy');
    try {
      const r = await postJson('/api/ai/summary', { text, mode: mode.value, question: qIn.value.trim(), deep: deepCb.checked });
      out.show(r.result, r.model, r.ms, '문서요약');
      setStatus(`분석 완료 (${r.model}, ${(r.ms / 1000).toFixed(1)}초). 서버에 기록을 남기지 않았어요.`, 'done');
    } catch (e) { setStatus(e.message, 'error'); } finally { runBtn.disabled = false; }
  };

  root.append(
    h('section', { class: 'k-card k-stack' },
      pdfAttachRow(ta, setStatus),
      makeField('문서 본문', ta),
      h('div', { class: 'ai-grid2' }, makeField('정리 방식', mode), h('div', { class: 'k-field ai-check-wrap' }, deepLbl)),
      qWrap,
      h('div', { class: 'k-cluster' }, runBtn),
    ),
    out.el,
  );
}

function mountPpt(root, setStatus) {
  const topic = h('input', { class: 'k-input', type: 'text', placeholder: '예: 군집 분석과 K-Means 이해하기 / AI 윤리와 데이터 편향' });
  const audience = h('select', { class: 'k-input' },
    h('option', { value: '고등학교 수업', text: '고등학교 수업' }),
    h('option', { value: '중학교 수업', text: '중학교 수업' }),
    h('option', { value: '교사 연수·발표', text: '교사 연수·발표' }),
    h('option', { value: '학생 탐구·프로젝트 발표', text: '학생 탐구·프로젝트 발표' }),
  );
  const slides = h('select', { class: 'k-input' },
    h('option', { value: '6', text: '6장 (간결한 10분 발표)' }),
    h('option', { value: '8', selected: true, text: '8장 (표준 1차시 수업)' }),
    h('option', { value: '10', text: '10장 (심화 수업·연수)' }),
    h('option', { value: '12', text: '12장 (긴 발표·특강)' }),
  );
  const theme = h('select', { class: 'k-input' },
    h('option', { value: 'navy', text: '네이비 클래식 (교육·공식)' }),
    h('option', { value: 'emerald', text: '에메랄드 모던 (과학·데이터)' }),
    h('option', { value: 'editorial', text: '웜 에디토리얼 (인문·토론)' }),
    h('option', { value: 'dark', text: '다크 테크 (IT·AI·코딩)' }),
  );
  const ta = h('textarea', { class: 'k-input ai-ta', rows: '6', placeholder: '(선택) 교과서 PDF를 불러오거나 꼭 들어가야 할 핵심 내용·활동·사례를 적어 주세요.' });
  const deepCb = h('input', { type: 'checkbox' });
  const deepLbl = h('label', { class: 'ai-check' }, deepCb, h('span', { text: '꼼꼼하게 만들기 (조금 더 걸릴 수 있어요)' }));
  const runBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: 'AI PPT 슬라이드 만들기 (.pptx)' });

  const preview = h('section', { class: 'k-card k-stack', hidden: true });
  const pMeta = h('span', { class: 'k-meta' });
  const dlBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary k-btn--sm' }, icon(IC.down2, 16), ' PPTX 내려받기');
  const reThemeSel = h('select', { class: 'k-input k-input--sm ai-inline-sel' },
    h('option', { value: 'navy', text: '네이비' }),
    h('option', { value: 'emerald', text: '에메랄드' }),
    h('option', { value: 'editorial', text: '에디토리얼' }),
    h('option', { value: 'dark', text: '다크' }),
  );
  const reBuildBtn = h('button', { type: 'button', class: 'k-btn k-btn--ghost k-btn--sm', text: '테마 바꿔 다시 받기' });
  const grid = h('div', { class: 'ppt-grid' });
  let curDeck = null, curBlob = null, curName = 'presentation.pptx';

  dlBtn.onclick = () => curBlob && download(curBlob, curName);
  reBuildBtn.onclick = async () => {
    if (!curDeck) return;
    reBuildBtn.disabled = true;
    try {
      const r = await postJson('/api/ai/ppt-build', { deck: curDeck, theme: reThemeSel.value });
      curBlob = b64ToBlob(r.pptx_b64, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      curName = r.filename;
      download(curBlob, curName);
      toast(`"${curName}" 테마를 바꿔 내려받았어요.`);
    } catch (e) { setStatus(e.message, 'error'); } finally { reBuildBtn.disabled = false; }
  };

  function renderDeck(deck, themeName) {
    grid.innerHTML = '';
    grid.dataset.theme = themeName;
    // Title slide preview
    grid.append(h('article', { class: 'ppt-card ppt-hero' },
      h('span', { class: 'ppt-num', text: '1 · 표지' }),
      h('p', { class: 'ppt-eyebrow', text: deck.eyebrow || '' }),
      h('h3', { text: deck.title || '' }),
      h('p', { class: 'ppt-sub', text: deck.subtitle || '' }),
    ));
    (deck.slides || []).forEach((sl, idx) => {
      const body = sl.layout === 'two_col' && (sl.left_bullets || sl.right_bullets)
        ? h('div', { class: 'ppt-cols' },
          h('div', {}, h('strong', { text: sl.left_title || '' }), h('ul', {}, ...(sl.left_bullets || []).map((b) => h('li', { text: b })))),
          h('div', {}, h('strong', { text: sl.right_title || '' }), h('ul', {}, ...(sl.right_bullets || []).map((b) => h('li', { text: b })))),
        )
        : h('ul', {}, ...(sl.bullets || []).map((b) => h('li', { text: b })));
      grid.append(h('article', { class: 'ppt-card' },
        h('span', { class: 'ppt-num', text: `${idx + 2} / ${(deck.slides || []).length + 1}` }),
        h('h4', { text: sl.title || '' }),
        sl.subtitle ? h('p', { class: 'ppt-sub', text: sl.subtitle }) : null,
        body,
        sl.key_takeaway ? h('p', { class: 'ppt-take', text: '핵심: ' + sl.key_takeaway }) : null,
      ));
    });
  }

  preview.append(
    h('div', { class: 'ai-outhead' }, h('strong', { text: '슬라이드 미리보기 (16:9)' }), pMeta, h('div', { class: 'k-cluster' }, dlBtn, reThemeSel, reBuildBtn)),
    grid,
  );

  runBtn.onclick = async () => {
    if (!topic.value.trim() && ta.value.trim().length < 20) return setStatus('발표 주제나 참고 자료를 입력해 주세요.', 'error');
    runBtn.disabled = true;
    setStatus('로컬 AI가 슬라이드 구성과 .pptx 파일을 만들고 있어요 (10~25초)…', 'busy');
    try {
      const r = await postJson('/api/ai/ppt', {
        topic: topic.value.trim(), source_text: ta.value.trim(),
        audience: audience.value, slides: Number(slides.value), theme: theme.value, deep: deepCb.checked,
      });
      curDeck = r.deck;
      curName = r.filename;
      curBlob = b64ToBlob(r.pptx_b64, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      reThemeSel.value = r.theme;
      pMeta.textContent = `${r.model} · ${(r.ms / 1000).toFixed(1)}초 · ${fmtSize(curBlob.size)} · ${(r.deck.slides || []).length + 1}장`;
      renderDeck(r.deck, r.theme);
      preview.hidden = false;
      download(curBlob, curName);
      setStatus(`"${curName}" (${fmtSize(curBlob.size)}) 생성 완료! 내려받기가 시작됩니다.`, 'done');
      preview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) { setStatus(e.message, 'error'); } finally { runBtn.disabled = false; }
  };

  root.append(
    h('section', { class: 'k-card k-stack' },
      makeField('발표·수업 주제', topic),
      h('div', { class: 'ai-grid3' }, makeField('대상', audience), makeField('슬라이드 수', slides), makeField('디자인 테마', theme)),
      pdfAttachRow(ta, setStatus),
      makeField('참고 자료·핵심 내용 (선택)', ta),
      h('div', { class: 'k-cluster' }, runBtn, deepLbl),
    ),
    preview,
  );
}

function mountLesson(root, setStatus) {
  const subject = h('input', { class: 'k-input', type: 'text', value: '정보', placeholder: '예: 정보, 통합사회, 생명과학, 국어' });
  const grade = h('input', { class: 'k-input', type: 'text', value: '고등학교 2학년', placeholder: '예: 고등학교 1학년' });
  const topic = h('input', { class: 'k-input', type: 'text', placeholder: '예: 비지도학습 군집 분석과 데이터 윤리' });
  const mode = h('select', { class: 'k-input' },
    h('option', { value: 'all', text: '전체 패키지 (50분 지도안 + 학생 활동지 + 형성평가)' }),
    h('option', { value: 'plan', text: '50분 교수·학습 과정안만' }),
    h('option', { value: 'worksheet', text: '학생 탐구 활동지만' }),
    h('option', { value: 'quiz', text: '형성평가 5문항 + 정답·서술형 채점기준표' }),
  );
  const ta = h('textarea', { class: 'k-input ai-ta', rows: '6', placeholder: '(선택) 교과서·학습지 PDF를 불러오거나 성취기준·수업 조건을 적어 주세요.' });
  const deepCb = h('input', { type: 'checkbox' });
  const deepLbl = h('label', { class: 'ai-check' }, deepCb, h('span', { text: '꼼꼼하게 만들기 (조금 더 걸릴 수 있어요)' }));
  const runBtn = h('button', { type: 'button', class: 'k-btn k-btn--primary', text: '로컬 AI로 수업자료 만들기' });
  const out = makeOutputBox('수업자료');

  runBtn.onclick = async () => {
    if (!topic.value.trim() && ta.value.trim().length < 20) return setStatus('수업 주제나 참고 자료를 입력해 주세요.', 'error');
    runBtn.disabled = true;
    setStatus('로컬 AI가 수업 지도안·활동지를 설계하고 있어요…', 'busy');
    try {
      const r = await postJson('/api/ai/lesson', {
        subject: subject.value.trim(), grade: grade.value.trim(), topic: topic.value.trim(),
        source_text: ta.value.trim(), mode: mode.value, deep: deepCb.checked,
      });
      out.show(r.result, r.model, r.ms, `${subject.value.trim() || '수업'}_${topic.value.trim() || '자료'}`);
      setStatus(`생성 완료 (${r.model}, ${(r.ms / 1000).toFixed(1)}초). 서버에 기록을 남기지 않았어요.`, 'done');
    } catch (e) { setStatus(e.message, 'error'); } finally { runBtn.disabled = false; }
  };

  root.append(
    h('section', { class: 'k-card k-stack' },
      h('div', { class: 'ai-grid2' }, makeField('과목', subject), makeField('대상 학년', grade)),
      h('div', { class: 'ai-grid2' }, makeField('단원·수업 주제', topic), makeField('생성 범위', mode)),
      pdfAttachRow(ta, setStatus),
      makeField('교과서·성취기준·참고자료 (선택)', ta),
      h('div', { class: 'k-cluster' }, runBtn, deepLbl),
    ),
    out.el,
  );
}

export const AI_TOOLS = [
  { id: 'aisummary', group: 'ai', name: 'AI 문서 요약 · Q&A', desc: 'PDF나 긴 글을 로컬 AI로 핵심 요약·표 정리·질문답변합니다. 기록은 남지 않습니다.', icon: ['M6 3h12v18H6z', 'M9 8h6M9 12h6M9 16h4'], mount: mountSummary },
  { id: 'aippt', group: 'ai', name: 'AI 발표 · 수업 PPT 만들기', desc: '주제나 PDF 자료를 넣으면 16:9 슬라이드를 설계하고 바로 쓸 수 있는 .pptx 파일로 내려받습니다.', icon: ['M3 4h18v12H3z', 'M12 16v4M8 20h8M7 9h5M7 12h10'], mount: mountPpt },
  { id: 'ailesson', group: 'ai', name: 'AI 수업 지도안 · 활동지', desc: '50분 교수·학습 과정안, 학생 탐구 활동지, 형성평가와 채점기준표를 한 번에 만듭니다.', icon: ['M4 4h16v16H4z', 'M8 9h8M8 13h8M8 17h5'], mount: mountLesson },
];

export function mountAiTool(tool, root) {
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite', id: 'status' });
  const setStatus = (msg, state = 'info') => { status.textContent = msg; status.dataset.state = state; };
  root.append(status);
  tool.mount(root, setStatus);
}
