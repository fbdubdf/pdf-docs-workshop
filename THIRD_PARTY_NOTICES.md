# 남의 소프트웨어 안내 (Third-party notices)

## 저장소에 들어 있는 것 (`public/vendor/`)
| 이름 | 판 | 쓰는 곳 | 라이선스(원문) |
|---|---|---|---|
| pdf-lib | 1.17.1 | PDF 합치기·나누기·쪽 정리·돌리기·쪽 번호·워터마크·그림 → PDF | MIT (`public/vendor/pdf-lib/LICENSE.txt`) |
| PDF.js (pdfjs-dist) | 6.4.299 | 쪽 미리 보기, PDF → 그림, PDF → 글 | Apache-2.0 (`public/vendor/pdfjs/LICENSE.txt`) |
| PDF.js에 든 OpenJPEG·JBIG2·qcms 모듈 | (PDF.js 포함분) | JPEG 2000·JBIG2 그림, 색 변환 | `public/vendor/pdfjs/wasm/LICENSE_*.txt` |
| Adobe CMap 자료 | (PDF.js 포함분) | CJK 글자 표시 | `public/vendor/pdfjs/cmaps/LICENSE.txt` |
| Foxit 표준 글꼴 대체본, Liberation Sans | (PDF.js 포함분) | 표준 글꼴 대체 | `public/vendor/pdfjs/standard_fonts/LICENSE_FOXIT.txt`, `LICENSE_LIBERATION.txt`(SIL OFL 1.1) |

`public/assets/kit.min.css`는 같은 만든 사람의 웹 디자인 키트(MIT)입니다.

## 서버가 설치해서 쓰는 것 (저장소에 없음)
| 이름 | 쓰는 곳 | 라이선스 |
|---|---|---|
| PyMuPDF (`pymupdf`) | PDF → PPT, OCR 쪽 그림, 검색 글자 층 | AGPL-3.0 또는 Artifex 상용 라이선스 |
| pdf2docx | PDF → Word | MIT |
| pypdf | 암호 걸기·풀기·복구 | BSD-3-Clause |
| pdfplumber | PDF → Excel 표 뽑기 | MIT |
| openpyxl | Excel 만들기 | MIT |
| python-docx, python-pptx | Word·PPT 만들기 | MIT |
| LibreOffice | Office → PDF | MPL-2.0 |
| Ghostscript | PDF 복구 | AGPL-3.0 또는 Artifex 상용 라이선스 |
| Noto Sans CJK | OCR 검색 글자 층 글꼴(시스템 글꼴) | SIL OFL 1.1 |

PyMuPDF와 Ghostscript는 AGPL-3.0입니다. 이 서버를 그대로 네트워크 서비스로 공개한다면 그 조건(또는 상용 라이선스)을 따로 확인하세요.
