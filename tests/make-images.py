# 시험 그림을 직접 만든다. 사용: python3 -I tests/make-images.py
import os, sys
from PIL import Image, ImageDraw
F = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
def pic(name, w, h, mode='RGB', fmt=None, **kw):
    im = Image.new(mode, (w, h), (255, 255, 255, 0) if mode == 'RGBA' else (250, 246, 240))
    d = ImageDraw.Draw(im)
    for i in range(0, max(w, h), max(40, max(w, h) // 12)):
        d.line([(i, 0), (0, i)], fill=(217, 95, 0), width=max(2, w // 300))
    d.rectangle([w // 4, h // 4, w * 3 // 4, h * 3 // 4], outline=(30, 40, 60), width=max(3, w // 200))
    im.save(os.path.join(F, name), fmt, **kw)
pic('사진1.jpg', 1200, 800, quality=88)
pic('그림2.png', 800, 1200, 'RGBA')
pic('wide.webp', 1600, 600, quality=80)
pic('big20mp.png', 5000, 4000)
Image.MAX_IMAGE_PIXELS = None
Image.new('L', (12000, 9000), 255).save(os.path.join(F, 'huge108mp.png'), optimize=False, compress_level=1)
jpg = open(os.path.join(F, '사진1.jpg'), 'rb').read()
open(os.path.join(F, 'broken.jpg'), 'wb').write(jpg[:700] + os.urandom(2000))
print('images ok')
