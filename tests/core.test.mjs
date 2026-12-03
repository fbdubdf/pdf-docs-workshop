// 크롬 없이 도는 시험 2: 실제 pdf-lib 로 암호·깨진 파일 구별, 쪽 고르기·돌리기, 돌아간 쪽에 번호 놓기(그려서 확인), 큰 파일.
// 화면 코드(tools.js)를 그대로 돌리는 것은 아니다 — 그 시험은 tests/browser.test.cjs(크롬).  사용: node tests/core.test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
globalThis.document = { documentElement: { dataset: {} } };
const L = await import('../public/assets/lib.js');
const P = createRequire(import.meta.url)('../public/vendor/pdf-lib/pdf-lib.min.js');
const F = new URL('./fixtures/', import.meta.url).pathname, T = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-core-'));
let bad = 0, n = 0;
const ok = (name, c, d = '') => { n++; if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + name + (d ? '  · ' + String(d).slice(0, 150) : '')); };
const load = (f) => P.PDFDocument.load(fs.readFileSync(path.join(F, f)), { updateMetadata: false });
const msg = async (f) => { try { const d = await load(f); return 'opened:' + d.getPageCount(); } catch (e) { return String(e.message); } };
const text = (file, i) => execFileSync('pdftotext', ['-f', String(i), '-l', String(i), file, '-'], { encoding: 'utf8' }).trim();
function ink(file, i, box) {
  const pre = path.join(T, 'ink' + i);
  execFileSync('pdftoppm', ['-r', '40', '-f', String(i), '-l', String(i), '-png', '-singlefile', file, pre]);
  return +execFileSync('python3', ['-I', '-c', 'import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("L");w,h=im.size\nb=[float(x) for x in sys.argv[2].split(",")]\nprint(sum(1 for p in im.crop((int(b[0]*w),int(b[1]*h),int(b[2]*w),int(b[3]*h))).getdata() if p<235))', pre + '.png', box.join(',')], { encoding: 'utf8' });
}
const enc = await msg('enc-user.pdf');
ok('암호 걸린 PDF: pdf-lib 오류 글에 encrypt 가 있다(화면이 이 낱말로 구별)', /encrypt/i.test(enc), enc);
const br = await msg('broken.pdf'), np = await msg('notpdf.pdf');
ok('깨진 PDF·PDF 아닌 파일: 열리지 않거나 0쪽', !/^opened:[1-9]/.test(br) && !/^opened:[1-9]/.test(np), br.slice(0, 60) + ' / ' + np.slice(0, 60));
// 쪽 고르기 + 돌리기(tools.js 의 buildPdf 와 같은 순서)
const src = await load('한글 파일 이름 시험.pdf'), out = await P.PDFDocument.create();
const pick = [{ src: 5, rot: 0 }, { src: 2, rot: 90 }];
(await out.copyPages(src, pick.map((p) => p.src - 1))).forEach((pg, i) => { if (pick[i].rot) pg.setRotation(P.degrees((pg.getRotation().angle + pick[i].rot) % 360)); out.addPage(pg); });
const f1 = path.join(T, 'pick.pdf'); fs.writeFileSync(f1, await out.save());
const d1 = await P.PDFDocument.load(fs.readFileSync(f1));
ok('쪽 고르기·돌리기: 5쪽, 2쪽(90도)', d1.getPageCount() === 2 && text(f1, 1) === 'K-5' && text(f1, 2) === 'K-2' && d1.getPage(1).getRotation().angle === 90);
// 돌아간 쪽(90·180·270)에 번호를 보이는 방향의 아래 가운데에
for (const rot of [0, 90, 180, 270]) {
  const d = await P.PDFDocument.create(), font = await d.embedFont(P.StandardFonts.Helvetica);
  const page = d.addPage([595.28, 841.89]); page.setRotation(P.degrees(rot));
  const vis = L.visual(page), t = '12 / 34', fsz = 14, tw = font.widthOfTextAtSize(t, fsz);
  const p = L.placeCentered(vis, vis.width / 2, 28, tw, fsz * 0.7, 0);
  page.drawText(t, { x: p.x, y: p.y, size: fsz, font, rotate: P.degrees(p.angle) });
  const f = path.join(T, 'num' + rot + '.pdf'); fs.writeFileSync(f, await d.save());
  const b = ink(f, 1, [0.35, 0.92, 0.65, 1]), rest = ink(f, 1, [0, 0, 1, 0.9]);
  ok('쪽 번호: ' + rot + '도 돌아간 쪽 — 보이는 아래 가운데에만 찍힘, 글자도 바로 읽힘', b > 0 && rest === 0 && text(f, 1) === t, 'bottom=' + b + ' rest=' + rest + ' text=' + text(f, 1));
}
const t0 = Date.now(), big = await load('big40mb.pdf');
ok('큰 파일(40MB) 열기', big.getPageCount() === 2, (Date.now() - t0) + 'ms');
fs.rmSync(T, { recursive: true, force: true });
console.log('\n결과: ' + (n - bad) + ' / ' + n + ' 통과');
process.exit(bad ? 1 : 0);
