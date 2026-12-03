// 브라우저 안 도구 자동 시험(크롬). 사용: node tests/browser.test.cjs (puppeteer-core 필요, CHROME=크롬 경로, 서버를 먼저 띄운다)
// 환경: DOCS_URL(기본 http://127.0.0.1:8000), SHOTS(사진 폴더), RESULT(결과 JSON 경로)
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const { createRequire } = require('module');
const puppeteer = createRequire(process.env.PUPPETEER_FROM || __filename)('puppeteer-core');
const { PDFDocument } = require('../public/vendor/pdf-lib/pdf-lib.min.js');
const BASE = process.env.DOCS_URL || 'http://127.0.0.1:8000';
const F = path.join(__dirname, 'fixtures');
const SHOTS = process.env.SHOTS || '';
const DL = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'docs-test-'));
const PROFILE = path.join(DL, 'chrome-profile');
const results = [], errors = [], external = [], nonGet = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail: String(detail).slice(0, 200) }); console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  · ' + String(detail).slice(0, 160) : '')); }
const fx = (n) => path.join(F, n);
async function info(file) {
  const d = await PDFDocument.load(fs.readFileSync(file));
  return { pages: d.getPageCount(), sizes: d.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]), rots: d.getPages().map((p) => p.getRotation().angle) };
}
const text = (file, n) => cp.execFileSync('pdftotext', ['-f', String(n), '-l', String(n), file, '-'], { encoding: 'utf8' }).trim();
function ink(file, n, box) {   // 쪽을 그림으로 그려 상자 안의 흰색 아닌 점 수를 센다(눈에 보이는 방향 기준)
  const pre = path.join(DL, 'ink' + Date.now());
  cp.execFileSync('pdftoppm', ['-r', '40', '-f', String(n), '-l', String(n), '-png', '-singlefile', file, pre]);
  const out = cp.execFileSync('python3', ['-I', '-c', 'import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("L");w,h=im.size\nb=[float(x) for x in sys.argv[2].split(",")]\nc=im.crop((int(b[0]*w),int(b[1]*h),int(b[2]*w),int(b[3]*h)))\nprint(sum(1 for p in c.getdata() if p<235))', pre + '.png', box.join(',')], { encoding: 'utf8' });
  fs.unlinkSync(pre + '.png');
  return +out.trim();
}
const zipList = (file) => JSON.parse(cp.execFileSync('python3', ['-I', '-c', 'import sys,json,zipfile\nz=zipfile.ZipFile(sys.argv[1]);print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]) if z.testzip() is None else "[]")', file], { encoding: 'utf8' }));
const unzipOne = (file, name) => { const out = path.join(DL, 'x-' + Date.now() + path.extname(name)); cp.execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nopen(sys.argv[3],"wb").write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', file, name, out]); return out; };
function clearDL() { for (const f of fs.readdirSync(DL)) if (f !== 'chrome-profile') fs.rmSync(path.join(DL, f), { recursive: true, force: true }); }

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', userDataDir: PROFILE, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  if (process.env.RESULT) fs.writeFileSync(process.env.RESULT + '.chromepid', String(browser.process().pid));
  const watchdog = setTimeout(async () => { console.log('FAIL 시험이 너무 오래 걸려 끝냄'); try { await browser.close(); } catch (e) {} process.exit(2); }, 280000);
  try {
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: false });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => errors.push('pageerror ' + String(e).slice(0, 200)));
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u.slice(0, 120)); if (r.method() !== 'GET') nonGet.push(r.method() + ' ' + u.slice(0, 120)); });
    const shot = async (name) => { await page.evaluate(() => window.scrollTo(0, 0)); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }); };
    const open = async (id) => { await page.goto(BASE + '/t/' + id, { waitUntil: 'load' }); await page.waitForSelector('#tool-root[data-ready]', { timeout: 15000 }); };
    const idle = () => page.waitForFunction(() => !document.querySelector('.dz[aria-busy]') && document.querySelector('#status').textContent, { timeout: 90000 });
    const upload = async (...names) => { const inp = await page.$('#file-input'); await inp.uploadFile(...names.map(fx)); await sleep(50); await idle(); };
    const status = () => page.$eval('#status', (e) => ({ text: e.textContent, state: e.dataset.state, ms: +e.dataset.ms || 0 }));
    const setVal = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    const pick = (name, v) => page.$eval(`input[name="${name}"][value="${v}"]`, (el) => { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); });
    const run = async () => {
      clearDL();
      await page.$eval('#status', (e) => { e.dataset.state = ''; });
      await page.click('#run');
      await page.waitForFunction(() => ['done', 'error'].includes(document.querySelector('#status').dataset.state), { timeout: 120000 });
      const st = await status();
      if (st.state !== 'done') return { st, file: null };
      for (let i = 0; i < 200; i++) { const fsn = fs.readdirSync(DL).filter((f) => !f.endsWith('.crdownload') && !f.startsWith('ink') && !f.startsWith('x-') && f !== 'chrome-profile'); if (fsn.length) return { st, file: path.join(DL, fsn[0]), name: fsn[0] }; await sleep(100); }
      return { st, file: null };
    };
    let r, i, z, t0, scanPdf;
    const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
    const section = async (name, fn) => {
      if (ONLY.length && !ONLY.includes(name)) return;
      try { await page.setViewport({ width: 1280, height: 900 }); await fn(); } catch (e) { check(name + ' 갈래 도중 예외', false, String(e && e.message || e).slice(0, 240)); }
    };
    const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

    await section('index', async () => {
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForSelector('#tool-groups[data-ready]');
    const cards = await page.$$eval('.tool-card a', (a) => a.map((x) => x.getAttribute('href')));
    // 11/29: 도구가 늘어 고정 개수(13) 대신 서버 표와 같은 개수·같은 묶음인지 본다(화면은 갈래별로 줄을 바꿔 보여 줌).
    const srvCount = (fs.readFileSync(path.join(__dirname, '..', 'server.py'), 'utf8').match(/TOOLS = \(([^)]*)\)/)[1].match(/[a-z0-9]+/g) || []).length;
    check('첫 화면 도구 카드 = 서버 도구 수(' + srvCount + ')', cards.length === srvCount, cards.join(' '));
    const srv = fs.readFileSync(path.join(__dirname, '..', 'server.py'), 'utf8').match(/TOOLS = \(([^)]*)\)/)[1].match(/[a-z0-9]+/g);
    check('서버 도구 목록 = 화면 도구 목록', [...cards.map((c) => c.slice(3))].sort().join() === [...srv].sort().join());
    await shot('01-index-1280');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForSelector('#tool-groups[data-ready]');
    check('첫 화면 390 가로 스크롤 없음', await noScroll());
    await shot('01-index-390');
    await page.setViewport({ width: 1280, height: 900 });

    });
    await section('merge', async () => {
    await open('merge');
    await upload('a3.pdf', 'b2.pdf', '한글 파일 이름 시험.pdf');
    r = await run();
    i = r.file && await info(r.file);
    check('합치기 3개 → 10쪽', i && i.pages === 10, r.st.text);
    check('합치기 쪽 순서(A-1, B-1, K-5)', r.file && text(r.file, 1) === 'A-1' && text(r.file, 4) === 'B-1' && text(r.file, 10) === 'K-5');
    check('합치기 결과 이름', r.name === 'a3-합침.pdf', r.name);
    await page.click('.frow:nth-child(3) [aria-label="위로 옮기기"]');      // a3, 한글, b2
    await page.click('.frow:nth-child(2) [aria-label="위로 옮기기"]');      // 한글, a3, b2
    r = await run();
    check('합치기 순서 바꾼 뒤(한글 이름 파일이 맨 앞)', r.file && text(r.file, 1) === 'K-1' && r.name === '한글 파일 이름 시험-합침.pdf', r.name);
    await shot('02-merge-1280');
    await upload('enc-user.pdf');
    check('합치기: 암호 걸린 PDF 는 알림', /암호/.test((await status()).text), (await status()).text);
    await upload('broken.pdf');
    check('합치기: 깨진 PDF 는 알림', /깨진/.test((await status()).text), (await status()).text);
    await upload('notpdf.pdf');
    check('합치기: PDF 아닌 파일은 알림', /깨진|아니/.test((await status()).text));
    t0 = Date.now();
    await upload('big40mb.pdf');
    r = await run();
    i = r.file && await info(r.file);
    check('합치기: 큰 파일(40MB) 포함', i && i.pages === 12, 'pages=' + (i && i.pages) + ' ' + (Date.now() - t0) + 'ms');

    });
    await section('split', async () => {
    await open('split');
    await upload('한글 파일 이름 시험.pdf');
    await page.waitForFunction(() => document.querySelectorAll('.ph.ready').length >= 5, { timeout: 30000 });
    await page.click('.ptile:nth-child(1) .thumb'); await page.click('.ptile:nth-child(4) .thumb');
    check('나누기: 쪽 그림을 눌러 고르면 쪽 번호 칸에 반영', (await page.$eval('#range', (e) => e.value)) === '1, 4');
    await setVal('#range', '2-3,5');
    check('나누기: 쪽 번호를 적으면 그림에 반영', (await page.$$eval('.thumb[aria-pressed="true"]', (e) => e.length)) === 3);
    await shot('03-split-1280');
    r = await run(); i = r.file && await info(r.file);
    check('나누기: 고른 쪽을 한 파일로(2-3,5 → 3쪽)', i && i.pages === 3 && text(r.file, 3) === 'K-5', r.name);
    await pick('mode', 'each'); r = await run();
    z = r.file ? zipList(r.file) : [];
    check('나누기: 한 쪽씩(zip 3개, 한글 이름)', z.length === 3 && z[0][0] === '한글 파일 이름 시험-2.pdf', JSON.stringify(z.map((x) => x[0])));
    if (z.length) { const one = unzipOne(r.file, z[2][0]); check('나누기: zip 안의 PDF 가 열림', (await info(one)).pages === 1 && text(one, 1) === 'K-5'); }
    await pick('mode', 'every'); await setVal('#every', '2'); r = await run();
    z = r.file ? zipList(r.file) : [];
    check('나누기: 2쪽씩 끊기(zip 3개)', z.length === 3, JSON.stringify(z.map((x) => x[0])));
    await pick('mode', 'one'); await setVal('#range', '9');
    check('나누기: 없는 쪽 번호는 알림', /1부터 5/.test((await status()).text), (await status()).text);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    check('나누기 390 가로 스크롤 없음', await noScroll());
    await shot('03-split-390');
    await page.setViewport({ width: 1280, height: 900 });

    });
    await section('organize', async () => {
    await open('organize');
    await upload('a3.pdf');
    await page.click('.ptile:nth-child(3) [aria-label="앞으로 옮기기"]');
    await page.click('.ptile:nth-child(2) [aria-label="앞으로 옮기기"]');      // 순서 3,1,2
    await page.click('.ptile:nth-child(2) [aria-label="이 쪽 지우기"]');        // 1쪽 지움
    await page.click('.ptile:nth-child(3) [aria-label="오른쪽으로 돌리기"]');   // 2쪽 돌림
    await shot('04-organize-1280');
    r = await run(); i = r.file && await info(r.file);
    check('쪽 정리: 옮기기·지우기·돌리기(3,2쪽만, 2쪽은 90도)', i && i.pages === 2 && text(r.file, 1) === 'A-3' && text(r.file, 2) === 'A-2' && i.rots.join() === '0,90', i && JSON.stringify(i.rots));
    await page.click('.ptile:nth-child(1) [aria-label="이 쪽 지우기"]'); await page.click('.ptile:nth-child(3) [aria-label="이 쪽 지우기"]');
    r = await run();
    check('쪽 정리: 모두 지우면 막음', r.st.state === 'error' && /하나는/.test(r.st.text), r.st.text);
    t0 = Date.now();
    await open('organize'); await upload('many300.pdf');
    const tiles = await page.$$eval('.ptile', (e) => e.length);
    await sleep(1500);
    const drawn = await page.$$eval('.ph.ready', (e) => e.length);
    check('쪽 많은 파일(300쪽): 칸 300개, 보이는 쪽만 그림', tiles === 300 && drawn > 0 && drawn < 150, 'tiles=' + tiles + ' drawn=' + drawn);
    r = await run(); i = r.file && await info(r.file);
    check('쪽 많은 파일(300쪽): 저장', i && i.pages === 300, (Date.now() - t0) + 'ms');

    });
    await section('rotate', async () => {
    await open('rotate'); await upload('rot90.pdf');
    await page.click('#all-right'); await page.click('.ptile:nth-child(1) [aria-label="오른쪽으로 돌리기"]');
    r = await run(); i = r.file && await info(r.file);
    check('돌리기: 모두 오른쪽 + 첫 쪽 한 번 더(270, 180)', i && i.rots.join() === '270,180', i && i.rots.join());

    });
    await section('number', async () => {
    await open('number'); await upload('many300.pdf');
    await setVal('#fmt', 'n/t'); await setVal('#from', '2');
    r = await run();
    check('쪽 번호: 2쪽부터 "1 / 299", 끝 "299 / 299", 표지는 없음', r.file && /1 \/ 299/.test(text(r.file, 2)) && /299 \/ 299/.test(text(r.file, 300)) && !/299/.test(text(r.file, 1)), r.file && text(r.file, 2).replace(/\n/g, ' | '));
    await open('number'); await upload('rot90.pdf');
    r = await run();
    check('쪽 번호: 돌아간 쪽도 보이는 방향의 아래 가운데', r.file && ink(r.file, 1, [0.4, 0.9, 0.6, 1]) > 0 && ink(r.file, 1, [0.4, 0, 0.6, 0.08]) === 0 && ink(r.file, 1, [0, 0.4, 0.08, 0.6]) === 0, r.file && [ink(r.file, 1, [0.4, 0.9, 0.6, 1]), ink(r.file, 1, [0.4, 0, 0.6, 0.08])].join('/'));
    await shot('05-number-1280');

    });
    await section('watermark', async () => {
    await open('watermark'); await upload('a3.pdf');
    await setVal('#wm-text', '견본 학교');
    const before = ink(fx('a3.pdf'), 2, [0.3, 0.35, 0.7, 0.65]);
    r = await run(); i = r.file && await info(r.file);
    const after = r.file ? ink(r.file, 2, [0.3, 0.35, 0.7, 0.65]) : 0;
    check('워터마크: 한글 글자가 쪽 가운데에 들어감(3쪽 유지)', i && i.pages === 3 && after > before + 30, before + ' → ' + after);
    await pick('wplace', 'tile'); await pick('wangle', '0'); r = await run();
    check('워터마크: 여러 개 깔기', r.file && ink(r.file, 1, [0, 0.7, 1, 1]) > 30, r.st.text);
    await shot('06-watermark-1280');
    await setVal('#wm-text', '   '); r = await run();
    check('워터마크: 글자가 비면 알림', r.st.state === 'error');

    });
    await section('img2pdf', async () => {
    await open('img2pdf'); await upload('사진1.jpg', '그림2.png', 'wide.webp');
    await shot('07-img2pdf-1280');
    r = await run(); i = r.file && await info(r.file);
    check('그림 → PDF: 3장 → 3쪽, 가로 그림은 가로 A4', i && i.pages === 3 && i.sizes[0].join() === '842,595' && i.sizes[1].join() === '595,842', i && JSON.stringify(i.sizes));
    check('그림 → PDF: 결과 이름(한글)', r.name === '사진1-그림모음.pdf', r.name);
    scanPdf = r.file && path.join(F, 'scan-only.pdf'); if (r.file) fs.copyFileSync(r.file, scanPdf);
    await setVal('#paper', 'fit'); await setVal('#margin', '0'); r = await run(); i = r.file && await info(r.file);
    check('그림 → PDF: 그림 크기 그대로(1200×800 → 900×600pt)', i && i.sizes[0].join() === '900,600', i && JSON.stringify(i.sizes[0]));
    await upload('huge108mp.png');
    check('그림 → PDF: 아주 큰 그림(1억 화소 넘음)은 막음', /너무 커요/.test((await status()).text), (await status()).text);
    await upload('broken.jpg');
    check('그림 → PDF: 깨진 그림은 알림', /깨졌|아니에요/.test((await status()).text), (await status()).text);
    await open('img2pdf'); await upload('big20mp.png'); r = await run(); i = r.file && await info(r.file);
    check('그림 → PDF: 2천만 화소 그림은 줄여서 넣음', i && i.pages === 1, r.st.text + ' ' + r.st.ms + 'ms');

    });
    await section('pdf2img', async () => {
    await open('pdf2img'); await upload('a3.pdf');
    await pick('dpi', '96'); r = await run(); z = r.file ? zipList(r.file) : [];
    check('PDF → 그림: 3쪽 → JPG 3장 zip', z.length === 3 && z.every((x) => x[0].endsWith('.jpg') && x[1] > 1000), JSON.stringify(z));
    await pick('itype', 'png'); await setVal('#range', '2'); r = await run();
    const head = r.file ? fs.readFileSync(r.file).subarray(0, 24) : Buffer.alloc(24);
    check('PDF → 그림: 한 쪽만 PNG(794×1123 안팎)', head.readUInt32BE(0) === 0x89504e47 && Math.abs(head.readUInt32BE(16) - 794) <= 1 && Math.abs(head.readUInt32BE(20) - 1123) <= 1, head.readUInt32BE(16) + 'x' + head.readUInt32BE(20));
    await shot('08-pdf2img-1280');
    await open('pdf2img');
    { const inp = await page.$('#file-input'); await inp.uploadFile(fx('enc-user.pdf')); }
    await page.waitForSelector('dialog.pw-dialog[open]', { timeout: 15000 });
    await shot('09-password-1280');
    await page.type('#pw-in', 'wrong'); await page.click('#pw-ok');
    await page.waitForFunction(() => { const d = document.querySelector('dialog.pw-dialog[open]'); return d && /맞지 않/.test(d.textContent); }, { timeout: 15000 });
    await page.type('#pw-in', 'open123'); await page.click('#pw-ok');
    await idle(); r = await run(); z = r.file ? zipList(r.file) : [];
    check('암호 걸린 PDF: 틀린 암호 → 다시 묻고, 맞는 암호로 열어 그림 3장', z.length === 3, r.st.text);
    await open('pdf2img');
    { const inp = await page.$('#file-input'); await inp.uploadFile(fx('enc-user.pdf')); }
    await page.waitForSelector('dialog.pw-dialog[open]'); await page.keyboard.press('Escape'); await idle();
    check('암호 걸린 PDF: 그만두면 알림', /그만두/.test((await status()).text), (await status()).text);
    await upload('broken.pdf');
    check('PDF → 그림: 깨진 PDF 는 알림', /깨진/.test((await status()).text), (await status()).text);

    });
    await section('pdf2text', async () => {
    const kpage = await browser.newPage();
    await kpage.setContent('<html lang="ko"><body style="font-size:22px"><h1>가나다 한글 본문 시험</h1><p>첫째 쪽: 시나브로 문서 공방은 PDF 글자를 뽑습니다.</p><p style="page-break-before:always">둘째 쪽: 가나다 고등학교 정보 수업.</p></body></html>');
    fs.writeFileSync(path.join(F, 'korean-text.pdf'), await kpage.pdf({ format: 'A4' })); await kpage.close();
    await open('pdf2text'); await upload('korean-text.pdf');
    const got = await page.$eval('#text-out', (e) => e.value);
    check('PDF → 글: 한글 본문·쪽 구분', /가나다 한글 본문 시험/.test(got) && /── 2쪽 ──/.test(got) && /가나다 고등학교/.test(got), got.replace(/\n/g, ' | ').slice(0, 120));
    await shot('10-pdf2text-1280');
    r = await run();
    check('PDF → 글: .txt 받기(UTF-8)', r.file && /둘째 쪽: 가나다 고등학교/.test(fs.readFileSync(r.file, 'utf8')) && r.name === 'korean-text.txt', r.name);
    if (fs.existsSync(path.join(F, 'scan-only.pdf'))) { await open('pdf2text'); await upload('scan-only.pdf'); check('PDF → 글: 글자 없는(스캔) PDF 는 알림', (await page.$$eval('.notice', (e) => e.length)) === 1 && /0자/.test((await status()).text), (await status()).text); }
    });
    await section('compress', async () => {
    await open('compress'); await upload('big40mb.pdf');
    await pick('clevel', 'light');
    r = await run(); i = r.file && await info(r.file);
    const szBefore = fs.statSync(fx('big40mb.pdf')).size, szAfter = r.file ? fs.statSync(r.file).size : szBefore;
    check('용량 줄이기: 40MB → 크게 줄고 2쪽 유지', i && i.pages === 2 && szAfter < szBefore / 2, `${(szBefore / 1048576).toFixed(1)}MB → ${(szAfter / 1048576).toFixed(2)}MB`);
    });
    await section('nup', async () => {
    await open('nup'); await upload('한글 파일 이름 시험.pdf');
    await pick('nup', '2');
    r = await run(); i = r.file && await info(r.file);
    check('모아찍기 2쪽: 5쪽 → 가로 A4 3장', i && i.pages === 3 && i.sizes[0].join() === '842,595', i && JSON.stringify(i.sizes[0]));
    await pick('nup', '4');
    r = await run(); i = r.file && await info(r.file);
    check('모아찍기 4쪽: 5쪽 → 세로 A4 2장', i && i.pages === 2 && i.sizes[0].join() === '595,842', i && JSON.stringify(i.sizes[0]));
    });
    await section('redact', async () => {
    await open('redact'); await upload('a3.pdf');
    await page.waitForSelector('#r-canvas');
    // 11/29: 화면보다 키 큰 그림판을 가운데로 두면 끌기 시작점이 위쪽 고정 머리띠 밑에 깔린다(부드러운 스크롤이라 instant 로) → 그림판 위끝을 화면 위에서 150px 아래로.
    await page.$eval('#r-canvas', (el) => { el.scrollIntoView({ block: 'start', behavior: 'instant' }); window.scrollBy({ top: -150, behavior: 'instant' }); });
    await sleep(100);
    const box = await (await page.$('#r-canvas')).boundingBox();
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.4, { steps: 5 });
    await page.mouse.up();
    r = await run(); i = r.file && await info(r.file);
    check('민감 정보 가리기: 3쪽 유지, 1쪽 텍스트 영구 제거(2쪽 유지)', i && i.pages === 3 && text(r.file, 1) === '' && text(r.file, 2) === 'A-2', 'p1=' + JSON.stringify(r.file && text(r.file, 1)) + ' p2=' + JSON.stringify(r.file && text(r.file, 2)) + ' ' + r.st.text);
    });
    await section('metadata', async () => {
    await open('metadata'); await upload('a3.pdf');
    await page.click('#m-clear');
    await setVal('#m-title', '수업 유인물');
    r = await run();
    const md = r.file && await PDFDocument.load(fs.readFileSync(r.file));
    check('정보 정리·삭제: 제목 반영·작성자/프로그램 제거', md && md.getTitle() === '수업 유인물' && !md.getAuthor(), md && md.getTitle());
    });
    await section('mobile', async () => {
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    for (const id of ['merge', 'organize', 'number', 'watermark', 'img2pdf', 'pdf2img', 'pdf2text', 'compress', 'nup', 'redact', 'metadata']) {
      await open(id); await upload(id === 'img2pdf' ? '사진1.jpg' : id === 'pdf2text' ? 'korean-text.pdf' : 'a3.pdf');
      if (id === 'merge') await upload('b2.pdf');
      if (id === 'organize') await page.waitForFunction(() => document.querySelectorAll('.ph.ready').length >= 3, { timeout: 20000 });
      check(id + ' 390 가로 스크롤 없음', await noScroll());
      if (['organize', 'watermark', 'pdf2text'].includes(id)) await shot('20-' + id + '-390');
    }
    await page.goto(BASE + '/privacy', { waitUntil: 'load' }); check('처리방침 390 가로 스크롤 없음', await noScroll()); await shot('30-privacy-390');
    await page.goto(BASE + '/licenses', { waitUntil: 'load' }); check('쓰인 소프트웨어 390 가로 스크롤 없음', await noScroll());
    });

    check('바깥 주소로 나간 요청 0', external.length === 0, external.slice(0, 3).join(' '));
    check('GET 아닌 요청 0(파일이 서버로 가지 않음)', nonGet.length === 0, nonGet.slice(0, 3).join(' '));
    check('콘솔 오류·CSP 위반 0', errors.length === 0, errors.slice(0, 3).join(' || '));
  } catch (e) {
    check('시험 도중 예외', false, String(e && e.stack || e).slice(0, 300));
  } finally {
    clearTimeout(watchdog);
    await browser.close();
    fs.rmSync(DL, { recursive: true, force: true });
  }
  const bad = results.filter((x) => !x.ok);
  console.log('\n결과: ' + (results.length - bad.length) + ' / ' + results.length + ' 통과');
  if (process.env.RESULT) fs.writeFileSync(process.env.RESULT, JSON.stringify({ at: new Date().toISOString(), pass: results.length - bad.length, total: results.length, results }, null, 1));
  process.exit(bad.length ? 1 : 0);
})();
