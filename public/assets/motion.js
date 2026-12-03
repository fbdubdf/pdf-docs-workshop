/* web-design-kit · motion.js — 의존성 없는 점진적 향상 스크립트 (약 6KB)
   JS가 없어도 내용은 다 보인다. 움직임은 prefers-reduced-motion을 존중한다.
   샌드박스 iframe 대비: localStorage는 try/catch, alert/confirm 사용 안 함, form 제출 대신 버튼 클릭.
   공개 API: window.Kit = { toast, openDialog, closeDialog, busy, setTheme } */
(function () {
  'use strict';
  var doc = document, root = doc.documentElement;
  root.classList.add('k-js');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); };
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* 저장 불가 환경 */ } }
  };

  /* ── 테마 ─────────────────────────────────────────── */
  function currentTheme() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function setTheme(t) {
    root.setAttribute('data-theme', t); store.set('k-theme', t);
    $$('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(t === 'dark'));
      b.setAttribute('aria-label', t === 'dark' ? '밝은 화면으로 바꾸기' : '어두운 화면으로 바꾸기');
    });
  }
  var saved = store.get('k-theme'); if (saved === 'light' || saved === 'dark') setTheme(saved);

  /* ── 등장 효과 ───────────────────────────────────── */
  function initReveal() {
    var items = $$('[data-reveal]');
    $$('[data-reveal-group]').forEach(function (g) {
      $$('[data-reveal]', g).forEach(function (el, i) { el.style.setProperty('--k-delay', Math.min(i * 70, 420) + 'ms'); });
    });
    if (reduce || !('IntersectionObserver' in window)) { items.forEach(function (el) { el.classList.add('is-visible'); }); return; }
    var fired = false;
    var io = new IntersectionObserver(function (entries) {
      fired = true;
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(function (el) { io.observe(el); });
    // 안전장치: 관찰자가 응답하지 않는 환경(일부 웹뷰·샌드박스·헤드리스)에서 내용이 숨겨진 채 남지 않게
    setTimeout(function () { if (!fired) items.forEach(function (el) { el.classList.add('is-visible'); }); }, 1500);
  }

  /* ── 숫자 세기: <span data-count="1280" data-suffix="명"> ─ */
  function fmt(n, dec) { return Number(n).toLocaleString('ko-KR', { minimumFractionDigits: dec, maximumFractionDigits: dec }); }
  function runCount(el) {
    var target = parseFloat(el.getAttribute('data-count')), dec = parseInt(el.getAttribute('data-decimals') || '0', 10);
    var suffix = el.getAttribute('data-suffix') || '';
    if (isNaN(target)) return;
    if (reduce) { el.textContent = fmt(target, dec) + suffix; return; }
    var start = performance.now(), dur = 1200;
    (function tick(now) {
      var p = Math.min((now - start) / dur, 1), eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(target * eased, dec) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    })(start);
  }
  function initCounters() {
    var els = $$('[data-count]');
    if (!('IntersectionObserver' in window)) { els.forEach(runCount); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { runCount(e.target); io.unobserve(e.target); } });
    }, { threshold: 0.4 });
    els.forEach(function (el) { io.observe(el); });
  }

  /* ── 시계: <time data-clock> / data-clock="date" ─── */
  function initClock() {
    var els = $$('[data-clock]'); if (!els.length) return;
    var tz = 'Asia/Seoul';
    function render() {
      var d = new Date();
      els.forEach(function (el) {
        var mode = el.getAttribute('data-clock');
        el.textContent = mode === 'date'
          ? d.toLocaleDateString('ko-KR', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
          : d.toLocaleTimeString('ko-KR', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        el.setAttribute('datetime', d.toISOString());
      });
    }
    render(); setInterval(render, 1000);
  }

  /* ── 내비: 스크롤 테두리, 모바일 메뉴 ────────────── */
  function initNav() {
    var navs = $$('.k-nav');
    var onScroll = function () { navs.forEach(function (n) { n.setAttribute('data-scrolled', String(window.scrollY > 8)); }); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
    $$('[data-menu-toggle]').forEach(function (btn) {
      var nav = btn.closest('.k-nav'); if (!nav) return;
      var set = function (open) { nav.setAttribute('data-open', String(open)); btn.setAttribute('aria-expanded', String(open)); };
      btn.addEventListener('click', function () { set(nav.getAttribute('data-open') !== 'true'); });
      $$('.k-nav__links a', nav).forEach(function (a) { a.addEventListener('click', function () { set(false); }); });
      doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
    });
    $$('[data-sidebar-toggle]').forEach(function (btn) {
      var app = btn.closest('.k-app'); if (!app) return;
      btn.addEventListener('click', function () {
        var open = app.getAttribute('data-nav-open') !== 'true';
        app.setAttribute('data-nav-open', String(open)); btn.setAttribute('aria-expanded', String(open));
      });
      doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') app.setAttribute('data-nav-open', 'false'); });
    });
    $$('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(currentTheme() === 'dark'));
      b.addEventListener('click', function () { setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); });
    });
  }

  /* ── 대화상자: data-dialog-open="id", data-dialog-close ─ */
  var lastOpener = null;
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  function openDialog(id, opener) {
    var wrap = doc.getElementById(id); if (!wrap) return;
    lastOpener = opener || doc.activeElement; wrap.hidden = false;
    var first = $$(FOCUSABLE, wrap)[0]; if (first) first.focus();
  }
  function closeDialog(wrap) {
    if (typeof wrap === 'string') wrap = doc.getElementById(wrap);
    if (!wrap) return; wrap.hidden = true;
    if (lastOpener && lastOpener.focus) lastOpener.focus();
  }
  function initDialogs() {
    doc.addEventListener('click', function (e) {
      var o = e.target.closest('[data-dialog-open]'); if (o) { openDialog(o.getAttribute('data-dialog-open'), o); return; }
      var c = e.target.closest('[data-dialog-close]'); if (c) { closeDialog(c.closest('.k-dialog-backdrop')); return; }
      if (e.target.classList && e.target.classList.contains('k-dialog-backdrop')) closeDialog(e.target);
    });
    doc.addEventListener('keydown', function (e) {
      var open = $$('.k-dialog-backdrop').filter(function (w) { return !w.hidden; }).pop(); if (!open) return;
      if (e.key === 'Escape') { closeDialog(open); return; }
      if (e.key === 'Tab') { // 간단한 포커스 가두기
        var f = $$(FOCUSABLE, open); if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && doc.activeElement === first) { last.focus(); e.preventDefault(); }
        else if (!e.shiftKey && doc.activeElement === last) { first.focus(); e.preventDefault(); }
      }
    });
  }

  /* ── 탭: role=tablist / tab / tabpanel ───────────── */
  function initTabs() {
    $$('[role="tablist"]').forEach(function (list) {
      var tabs = $$('[role="tab"]', list);
      function select(tab, focus) {
        tabs.forEach(function (t) {
          var on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
          var p = doc.getElementById(t.getAttribute('aria-controls')); if (p) p.hidden = true;
        });
        // 여러 탭이 한 패널을 공유해도(거르기 탭) 선택한 탭의 패널은 항상 보이게
        var sp = doc.getElementById(tab.getAttribute('aria-controls'));
        if (sp) { sp.hidden = false; if (tab.id) sp.setAttribute('aria-labelledby', tab.id); }
        if (focus) tab.focus();
        list.dispatchEvent(new CustomEvent('k-tab-change', { detail: { tab: tab }, bubbles: true }));
      }
      tabs.forEach(function (t, i) {
        t.addEventListener('click', function () { select(t, false); });
        t.addEventListener('keydown', function (e) {
          var k = e.key, n = tabs.length, j = null;
          if (k === 'ArrowRight') j = (i + 1) % n; else if (k === 'ArrowLeft') j = (i - 1 + n) % n;
          else if (k === 'Home') j = 0; else if (k === 'End') j = n - 1;
          if (j !== null) { e.preventDefault(); select(tabs[j], true); }
        });
      });
    });
  }

  /* ── 토스트 ──────────────────────────────────────── */
  function toast(message, opts) {
    opts = opts || {};
    var region = doc.querySelector('.k-toast-region');
    if (!region) { region = doc.createElement('div'); region.className = 'k-toast-region'; region.setAttribute('role', 'status'); region.setAttribute('aria-live', 'polite'); doc.body.appendChild(region); }
    var t = doc.createElement('div'); t.className = 'k-toast' + (opts.type ? ' k-toast--' + opts.type : '');
    t.textContent = message; region.appendChild(t);
    setTimeout(function () { t.setAttribute('data-leaving', 'true'); setTimeout(function () { t.remove(); }, 260); }, opts.timeout || 3200);
    return t;
  }

  /* ── 처리 중 버튼: Kit.busy(btn, promise) ─────────── */
  function busy(btn, promise) {
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
    return Promise.resolve(promise).finally(function () { btn.removeAttribute('aria-busy'); btn.disabled = false; });
  }

  /* ── 폼 보조: 글자 수, 파일 놓기, 토글 칩 ────────── */
  function initForms() {
    $$('[data-counter]').forEach(function (el) {
      var out = doc.getElementById(el.getAttribute('data-counter')); if (!out) return;
      var max = el.getAttribute('maxlength');
      var upd = function () { out.textContent = el.value.length + (max ? ' / ' + max : '') + '자'; };
      el.addEventListener('input', upd); upd();
    });
    $$('.k-dropzone').forEach(function (z) {
      var input = z.querySelector('input[type="file"]'), list = doc.getElementById(z.getAttribute('data-list') || '');
      ['dragenter', 'dragover'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.setAttribute('data-over', 'true'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { z.addEventListener(ev, function () { z.removeAttribute('data-over'); }); });
      z.addEventListener('drop', function (e) { e.preventDefault(); if (input && e.dataTransfer) { input.files = e.dataTransfer.files; input.dispatchEvent(new Event('change')); } });
      if (input && list) input.addEventListener('change', function () {
        list.textContent = Array.prototype.map.call(input.files, function (f) { return f.name; }).join(', ') || '선택한 파일 없음';
      });
    });
    $$('[data-toggle]').forEach(function (b) {
      b.addEventListener('click', function () { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
    });
  }

  /* ── 티커: 내용을 한 번 복제해 끊김 없이 흐르게 ──── */
  function initTicker() {
    $$('.k-ticker__track').forEach(function (track) {
      if (track.getAttribute('data-cloned')) return;
      $$(':scope > *', track).forEach(function (n) { var c = n.cloneNode(true); c.setAttribute('aria-hidden', 'true'); track.appendChild(c); });
      track.setAttribute('data-cloned', 'true');
    });
  }

  function init() { initReveal(); initCounters(); initClock(); initNav(); initDialogs(); initTabs(); initForms(); initTicker(); }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
  window.Kit = { toast: toast, openDialog: openDialog, closeDialog: closeDialog, busy: busy, setTheme: setTheme };
})();
