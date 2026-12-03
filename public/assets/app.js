// 시나브로 문서 공방 — 첫 화면(도구 목록)과 도구 화면을 그린다.
import { h, icon } from './lib.js';
import { GROUPS, TOOLS, mountTool } from './tools.js';

const m = /^\/t\/([a-z0-9]+)$/.exec(location.pathname);
if (m) {
  const tool = TOOLS.find((t) => t.id === m[1]);
  const root = document.getElementById('tool-root');
  if (tool && root) {
    const group = GROUPS.find((g) => g.id === tool.group);
    document.title = tool.name + ' · 시나브로 문서 공방';
    root.append(
      h('a', { class: 'back', href: '/' }, icon('M15 6l-6 6 6 6', 16), ' 모든 도구'),
      h('header', { class: 'tool-head' },
        h('h1', { text: tool.name }),
        h('p', { class: 'k-lead', text: tool.desc }),
        h('p', { class: 'where' }, h('span', { class: 'k-badge k-badge--success', text: group.name }), tool.group === 'ai' ? '로컬 AI가 메모리에서만 처리하며, 입력 내용과 결과는 서버에 저장·기록되지 않아요.' : tool.group === 'server' ? '학교 서버 임시 폴더에서만 변환하고 응답 직후 파일을 즉시 삭제합니다.' : '파일이 서버로 올라가지 않아요. 이 탭을 닫으면 사라집니다.')));
    mountTool(tool, root);
    root.dataset.ready = tool.id;
  }
} else {
  const box = document.getElementById('tool-groups');
  if (box) {
    const CATS = [
      { id: 'all', label: `전체 (${TOOLS.length})` },
      { id: 'browser', label: `PDF 정리·편집·서명 (${TOOLS.filter((t) => t.group === 'browser').length})` },
      { id: 'convert', label: 'Office ↔ PDF · 그림 변환' },
      { id: 'security', label: '암호 · 서명 · 가리기 · 복구 · OCR' },
      { id: 'ai', label: `로컬 AI · PPT · 수업 (${TOOLS.filter((t) => t.group === 'ai').length})` },
    ];
    const isCat = (t, c) => {
      if (c === 'all') return true;
      if (c === 'browser') return t.group === 'browser';
      if (c === 'ai') return t.group === 'ai';
      if (c === 'convert') return ['office2pdf', 'pdf2word', 'pdf2ppt', 'pdf2excel', 'img2pdf', 'pdf2img', 'pdf2text'].includes(t.id);
      if (c === 'security') return ['protect', 'unlock', 'sign', 'redact', 'metadata', 'repair', 'ocrpdf', 'watermark'].includes(t.id);
      return true;
    };
    const bar = h('nav', { class: 'cat-bar', 'aria-label': '도구 분류' });
    const listWrap = h('div', { class: 'k-stack k-stack--l' });
    let active = 'all';
    function draw() {
      bar.innerHTML = '';
      for (const c of CATS) {
        const b = h('button', { type: 'button', class: 'cat-pill' + (active === c.id ? ' on' : ''), text: c.label });
        b.onclick = () => { active = c.id; draw(); };
        bar.append(b);
      }
      listWrap.innerHTML = '';
      for (const g of GROUPS) {
        const items = TOOLS.filter((t) => t.group === g.id && isCat(t, active));
        if (!items.length) continue;
        listWrap.append(h('section', { class: 'k-stack', 'aria-labelledby': 'g-' + g.id },
          h('div', { class: 'group-head' }, h('h2', { id: 'g-' + g.id, text: g.name }), h('span', { class: 'k-meta', text: g.note })),
          h('ul', { class: 'tools' }, items.map((t) => h('li', { class: 'k-card k-card--interactive tool-card' },
            h('span', { class: 'ticon ticon-' + g.id }, icon(t.icon, 26)),
            h('h3', {}, h('a', { href: '/t/' + t.id, text: t.name })),
            h('p', { text: t.desc }))))));
      }
    }
    draw();
    box.append(bar, listWrap);
    box.dataset.ready = String(TOOLS.length);
  }
}
