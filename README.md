# pdf-docs-workshop

학교에서 자주 쓰는 **PDF·문서 도구 27개**를 한 사이트에 모은 웹 앱입니다(화면 이름: 시나브로 문서 공방).
로그인·광고·분석 스크립트 없이 돌아가고, 도구마다 파일을 어디에서 처리하는지 화면에 적습니다.

| 묶음 | 도구 | 처리하는 곳 |
|---|---|---|
| 브라우저 16종 | 합치기, 나누기·쪽 뽑기, 쪽 순서 바꾸기·지우기, 돌리기, 쪽 번호, 워터마크, 그림 → PDF, PDF → 그림, PDF → 글, 용량 줄이기, 한 장에 여러 쪽, 민감 정보 가리기, PDF 정보 정리, 자르기, 서명, 비교 | 브라우저 안(파일이 서버로 가지 않음) |
| 서버 8종 | 암호 걸기·풀기, 복구, Office → PDF, PDF → Word·PPT·Excel, 스캔 PDF OCR | 서버 임시 폴더(처리 직후 지움) |
| AI 3종 | 문서 요약·Q&A, 발표·수업 PPT 만들기, 수업 지도안·활동지 | 운영자가 연결한 OpenAI 호환 로컬 AI 서버 |

## 실행
```bash
python3 -I server.py                 # http://127.0.0.1:8000/  (표준 라이브러리만으로 브라우저 16종이 돈다)
```
- 서버 8종을 쓰려면 파이썬 패키지 `pypdf pymupdf pdfplumber openpyxl python-docx python-pptx pdf2docx`와 LibreOffice·Ghostscript가 필요합니다. 패키지가 없으면 그 도구만 "준비되지 않음"으로 답합니다.
- AI 3종과 OCR은 환경 변수로 AI 서버를 붙여야 켜집니다. 기본은 빈 값이라 꺼져 있습니다.

| 환경 변수 | 뜻 | 기본 |
|---|---|---|
| `HOST`, `PORT` | 서버가 묶일 주소·포트 | `127.0.0.1`, `8000` |
| `DOCS_PUBLIC_URL` | 공개 주소(같은 출처 확인, http → https 넘기기) | 빈 값 |
| `DOCS_AI_PER_MIN`, `DOCS_CONVERT_PER_MIN` | 접속 주소별 분당 AI·변환 요청 수 | 10 (예시값) |
| `LOCAL_AI1_URL`, `LOCAL_AI1_MODEL` | 깊게 답하기에 먼저 쓸 `/v1/chat/completions` 주소·모델 | 빈 값 |
| `LOCAL_AI2_URL`, `LOCAL_AI2_MODEL`, `LOCAL_AI2_KEY_FILE` | 빠른 답·비전 OCR에 먼저 쓸 주소·모델·열쇠 파일 | 빈 값 |
| `LOCAL_AI_CTX`, `LOCAL_AI_BUDGET_S` | 모델 문맥 길이, 한 요청 시간 한도(초) | 32768, 85 |

## 시험
```bash
node tests/make-fixtures.cjs && python3 -I tests/make-images.py   # 시험 파일 만들기(40MB 파일 포함, 저장소에는 넣지 않음)
node tests/unit.test.mjs && node tests/core.test.mjs              # 크롬 없이 도는 시험
node tests/browser.test.cjs                                       # 크롬 시험(puppeteer-core 필요, 서버를 먼저 띄움)
```

## 이 공개 판에서 바꾼 것
배포 설정(서비스·터널·배포 스크립트), 운영 주소·포트, 속도 제한 값, AI 서버 주소·모델 이름·열쇠 경로를 빼고 환경 변수로 바꿨습니다. 시험 결과로 만들어지는 PDF와 40MB 시험 파일은 넣지 않았습니다.

## 라이선스
- 이 저장소의 코드와 화면 글: MIT (`LICENSE`)
- `public/vendor/`의 pdf-lib·PDF.js와 서버가 쓰는 파이썬 패키지는 각자의 라이선스입니다. [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)

---

## English summary

**pdf-docs-workshop** is a self-hosted web app with 27 PDF/document tools for schools: 16 run entirely in the browser (merge, split, reorder, rotate, page numbers, watermark, image↔PDF, text extraction, compress, n-up, redaction, metadata, crop, sign, compare), 8 run on the server in a temp folder (encrypt/decrypt, repair, Office→PDF, PDF→Word/PowerPoint/Excel, scan OCR), and 3 use an OpenAI-compatible local LLM server you configure (summary/Q&A, slide deck generation, lesson plans).
No login, ads or analytics. `python3 -I server.py` serves the browser tools with the Python standard library only; server-side and AI tools are enabled by installing the listed packages and setting environment variables (empty by default).

- License: MIT for this project; bundled pdf-lib (MIT) and PDF.js (Apache-2.0) keep their own licenses.

만든 사람: https://cmhong95.com
