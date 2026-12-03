// 시험 파일을 직접 만든다(실제 문서는 쓰지 않는다). 사용: node tests/make-fixtures.cjs
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { PDFDocument, StandardFonts, degrees } = require('../public/vendor/pdf-lib/pdf-lib.min.js');
const F = path.join(__dirname, 'fixtures');
async function make(name, n, label, opt = {}) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) {
    const p = d.addPage(opt.land ? [841.89, 595.28] : [595.28, 841.89]);
    p.drawText(label + '-' + i, { x: 72, y: p.getHeight() / 2 + 150, size: 40, font });
    if (opt.rot) p.setRotation(degrees(opt.rot));
  }
  if (opt.attach) await d.attach(crypto.randomBytes(opt.attach), 'noise.bin', { mimeType: 'application/octet-stream' });
  fs.writeFileSync(path.join(F, name), await d.save({ useObjectStreams: !opt.attach }));
}
(async () => {
  await make('a3.pdf', 3, 'A');
  await make('b2.pdf', 2, 'B', { land: true });
  await make('한글 파일 이름 시험.pdf', 5, 'K');
  await make('many300.pdf', 300, 'P');
  await make('rot90.pdf', 2, 'R', { rot: 90 });
  await make('big40mb.pdf', 2, 'G', { attach: 40 * 1048576 });
  const a = fs.readFileSync(path.join(F, 'a3.pdf'));
  fs.writeFileSync(path.join(F, 'broken.pdf'), Buffer.concat([a.subarray(0, 400), crypto.randomBytes(3000)]));
  fs.writeFileSync(path.join(F, 'notpdf.pdf'), '이것은 PDF 가 아닙니다.\n'.repeat(50));
  console.log(fs.readdirSync(F).length, 'files');
})();
