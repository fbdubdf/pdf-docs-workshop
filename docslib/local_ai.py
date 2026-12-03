"""로컬 AI 클라이언트 (표준 라이브러리 전용, 무기록·무저장). OpenAI 호환 /v1/chat/completions 주소에 붙는다.

- 주소·모델은 환경 변수로 정한다: LOCAL_AI1_URL·LOCAL_AI1_MODEL(깊게 답하기에 먼저), LOCAL_AI2_URL·LOCAL_AI2_MODEL·LOCAL_AI2_KEY_FILE(빠른 답·비전 OCR에 먼저). 빈 주소는 건너뛴다.
- 화면 이름표는 장비·모델 이름 없이 '학교 AI' 하나.
- 답 길이: max_tokens 는 '입력 + 답 ≤ 문맥(LOCAL_AI_CTX)' 안에서, 문맥 넘침 400 이면 서버가 알려 준 문맥에 맞춰 줄여 한 번 더.
- 잘림(finish_reason=length): 글 답은 끊긴 곳부터 이어 쓰기(시간 안에서 최대 2번), 그래도 잘리면 끝에 '잘림' 알림. JSON 답은 한도를 늘려 한 번 더, 그래도 잘리면 오류로 알림.
- 중국어 섞임: 입력에 없는 한자(CJK 통합 한자)가 답에 있으면 그 문장(JSON 이면 그 값)만 한 번 고쳐 쓰게 하고, 그래도 남으면 그 한자를 지운다.
- 시간: 앞단 프록시가 긴 요청을 끊을 수 있어 한 요청 전체를 LOCAL_AI_BUDGET_S(기본 85초) 안에서 끝낸다.
"""
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

AI1_URL = os.environ.get("LOCAL_AI1_URL", "")
AI1_MODEL = os.environ.get("LOCAL_AI1_MODEL", "")
AI2_URL = os.environ.get("LOCAL_AI2_URL", "")
AI2_MODEL = os.environ.get("LOCAL_AI2_MODEL", "")
AI2_KEY_FILE = os.environ.get("LOCAL_AI2_KEY_FILE", "")
CTX = int(os.environ.get("LOCAL_AI_CTX", "32768") or 32768)
BUDGET_S = float(os.environ.get("LOCAL_AI_BUDGET_S", "85") or 85)
LABEL = "학교 AI"   # 화면에 보이는 이름표(장비·모델 이름 쓰지 않음)
TRUNC_NOTE = "\n\n> ⚠️ 답이 길이 한도에 닿아 여기서 끝났어요. 범위를 나누거나 항목을 줄여 다시 요청해 주세요."
HAN = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
HAN_RUN = re.compile(r"[㐀-䶿一-鿿豈-﫿]+")


def _ai2_key():
    try:
        return Path(AI2_KEY_FILE).read_text("utf-8").strip()
    except OSError:
        return ""


def _strip_think(text):
    if not text:
        return ""
    text = re.sub(r"<think>[\s\S]*?</think>\s*", "", text)
    if "<think>" in text:
        text = text.split("<think>", 1)[0]
    return text.strip()


def est_tokens(messages):
    """어림 토큰 수(영문 3.5자·그 밖 1자 ≈ 1토큰, 넉넉히 많게)"""
    s = json.dumps(messages, ensure_ascii=False)
    a = sum(1 for ch in s if ord(ch) < 128)
    return int(a / 3.5 + (len(s) - a)) + 16


def _ctx_from_error(t):
    lims = [int(a or b) for a, b in re.findall(r"maximum context length is (\d+)|max_model_len=(?:max_total_tokens=)?(\d+)", t or "")]
    if not lims:
        return None
    m = re.search(r"(\d+) input tokens", t or "")
    return min(lims), int(m.group(1)) if m else 0


def _post(url, api_key, payload, timeout):
    """보낸다. 흘려 받기(stream)로 받아, 시간(timeout)이 다 되면 거기까지 받은 글을 finish_reason='deadline' 으로 돌려준다
    (공개 주소가 100초에 끊기 전에 받은 만큼이라도 살린다). 서버가 흘려 주지 않으면 한 번에 받은 JSON 을 그대로 쓴다."""
    stop_at = time.monotonic() + float(timeout)
    body = dict(payload, stream=True)
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=max(5.0, float(timeout))) as resp:
        if "text/event-stream" not in (resp.headers.get("Content-Type") or ""):
            return json.loads(resp.read().decode("utf-8"))
        parts, fin = [], None
        for line in resp:
            line = line.strip()
            if line.startswith(b"data:"):
                chunk = line[5:].strip()
                if chunk == b"[DONE]":
                    break
                try:
                    ev = json.loads(chunk)
                except ValueError:
                    continue
                ch = (ev.get("choices") or [{}])[0]
                piece = (ch.get("delta") or {}).get("content")
                if piece:
                    parts.append(piece)
                if ch.get("finish_reason"):
                    fin = ch.get("finish_reason")
            if time.monotonic() > stop_at:
                fin = fin or "deadline"
                break
        return {"choices": [{"message": {"content": "".join(parts)}, "finish_reason": fin or "stop"}]}


def _call_raw(url, model, api_key, messages, max_tokens, temperature, timeout, json_mode, keep_ws=False):
    """한 번 부른다 → (글, finish_reason). 문맥 넘침 400 이면 max_tokens 를 줄여 한 번 더."""
    room = CTX - est_tokens(messages) - 256
    mt = max(64, min(int(max_tokens), room))
    payload = {
        "model": model,
        "messages": messages,
        "max_tokens": mt,
        "temperature": temperature,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
    for attempt in range(2):
        try:
            raw = _post(url, api_key, payload, timeout)
            break
        except urllib.error.HTTPError as e:
            body = ""
            try:
                body = e.read().decode("utf-8", "replace")
            except Exception:
                pass
            cx = _ctx_from_error(body) if e.code == 400 else None
            if attempt == 0 and cx:
                lim, inp = cx
                new = min(payload["max_tokens"] - 1, lim - max(inp, est_tokens(messages)) - 64)
                if new >= 256:
                    payload["max_tokens"] = new
                    continue
            raise
    choice = (raw.get("choices") or [{}])[0]
    msg = choice.get("message") or {}
    c = msg.get("content") or ""
    if keep_ws:   # 이어 쓰기 조각은 앞 띄어쓰기·줄바꿈을 살린다
        c = re.sub(r"<think>[\s\S]*?</think>", "", c).rstrip() if "<think>" in c else c.rstrip()
        return c, choice.get("finish_reason")
    return _strip_think(c), choice.get("finish_reason")


def _call_one(url, model, api_key, messages, max_tokens=2400, temperature=0.35, timeout=90, json_mode=False):
    """예전 꼴(글만 돌려줌) — 다른 모듈이 부를 수 있어 남겨 둔다."""
    content, _ = _call_raw(url, model, api_key, messages, max_tokens, temperature, timeout, json_mode)
    if not content:
        raise RuntimeError("AI 응답이 비어 있습니다.")
    return content


def _left(deadline):
    return deadline - time.monotonic()


def _complete(url, model, key, messages, max_tokens, temperature, timeout, json_mode, deadline):
    """잘림 처리까지 한 답 → (글, 잘림 여부)"""
    t = max(10.0, min(float(timeout), _left(deadline) - 2))
    text, fin = _call_raw(url, model, key, messages, max_tokens, temperature, t, json_mode)
    if not text:
        raise RuntimeError("AI 응답이 비어 있습니다.")
    if fin == "deadline":   # 시간 안에 다 못 씀: 이어 쓸 시간도 없으니 받은 만큼(JSON 이면 오류)
        if json_mode:
            raise RuntimeError("답이 길이 한도에 닿아 잘렸어요(시간 안에 다 만들지 못함). 항목(슬라이드) 수를 줄이거나 자료를 줄여 다시 시도해 주세요.")
        return text, True
    if fin != "length":
        return text, False
    if json_mode:   # JSON 은 이어 붙이면 깨지기 쉬워 한도를 늘려 처음부터 한 번 더
        bigger = min(int(max_tokens) * 2, CTX - est_tokens(messages) - 256)
        if bigger > int(max_tokens) and _left(deadline) > 20:
            text2, fin2 = _call_raw(url, model, key, messages, bigger, temperature, max(10.0, _left(deadline)), json_mode)
            if text2 and fin2 != "length":
                return text2, False
        raise RuntimeError("답이 길이 한도에 닿아 잘렸어요. 항목(슬라이드) 수를 줄이거나 자료를 줄여 다시 시도해 주세요.")
    out = text
    for _ in range(2):   # 끊긴 곳부터 이어 쓰기
        if _left(deadline) < 20:
            break
        more_msgs = messages + [
            {"role": "assistant", "content": out},
            {"role": "user", "content": "답이 길이 한도에서 끊겼어요. 끊긴 곳 바로 다음부터 이어서 쓰세요. 앞에 쓴 내용은 되풀이하지 말고, 머리말·인사 없이 이어지는 글만 쓰세요."},
        ]
        more, fin = _call_raw(url, model, key, more_msgs, max_tokens, temperature, max(10.0, _left(deadline)), False, keep_ws=True)
        if more:
            out = out + more
        if fin not in ("length", "deadline"):
            return out, False
        if fin == "deadline":
            break
    return out, True


# ── 중국어(한자) 섞임 ──
def _source_han(messages):
    return set(HAN.findall(" ".join(str(m.get("content") or "") for m in messages if isinstance(m, dict))))


def stray_han(text, allowed):
    return sorted({c for c in HAN.findall(text or "") if c not in allowed})


def _fix_items(items, url, model, key, deadline):
    """고칠 글 목록(번호) → 고친 글 목록(같은 길이). 실패하면 None"""
    if not items or _left(deadline) < 15:
        return None
    numbered = "\n".join(f"[{i + 1}] {s}" for i, s in enumerate(items))
    msgs = [
        {"role": "system", "content": "아래 글에 잘못 섞인 한자·중국어 낱말을 뜻이 같은 자연스러운 한국어로 바꾸세요. 그 낱말 말고는 한 글자도 바꾸지 말고, 번호를 그대로 붙여 고친 글만 한 줄에 하나씩 출력하세요."},
        {"role": "user", "content": numbered},
    ]
    try:
        out, fin = _call_raw(url, model, key, msgs, min(8000, 256 + sum(len(s) for s in items) * 2), 0.0, max(10.0, min(60.0, _left(deadline))), False)
    except Exception:
        return None
    if fin == "length":
        return None
    got = {}
    for line in out.splitlines():
        m = re.match(r"\s*\[(\d+)\]\s?(.*)$", line)
        if m:
            got[int(m.group(1))] = m.group(2)
    if len(got) != len(items):
        return None
    return [got[i + 1] for i in range(len(items))]


def _drop_han(s, allowed):
    s = HAN_RUN.sub(lambda m: "".join(c for c in m.group(0) if c in allowed), s)
    s = re.sub(r"[\(（]\s*[\)）]", "", s)
    return re.sub(r"[ \t]{2,}", " ", s)


def _walk_strings(v, fn):
    if isinstance(v, str):
        return fn(v)
    if isinstance(v, list):
        return [_walk_strings(x, fn) for x in v]
    if isinstance(v, dict):
        return {k: _walk_strings(x, fn) for k, x in v.items()}
    return v


def fix_han(text, messages, url, model, key, deadline, json_mode=False):
    """입력에 없는 한자가 답에 있으면 그 문장(JSON 이면 그 값)만 한 번 고쳐 쓰고, 남으면 지운다. → (글, 고친 수)"""
    allowed = _source_han(messages)
    if not stray_han(text, allowed):
        return text, 0
    if json_mode:
        try:
            obj = extract_json(text)
        except Exception:
            return _drop_han(text, allowed), 1
        bad = []
        _walk_strings(obj, lambda s: (bad.append(s) if stray_han(s, allowed) else None, s)[1])
        bad = list(dict.fromkeys(bad))[:40]
        fixed = _fix_items(bad, url, model, key, deadline)
        table = dict(zip(bad, fixed)) if fixed else {}
        obj = _walk_strings(obj, lambda s: _drop_han(table.get(s, s), allowed) if stray_han(table.get(s, s), allowed) else table.get(s, s))
        return json.dumps(obj, ensure_ascii=False), len(bad)
    lines = text.split("\n")
    idx = [i for i, ln in enumerate(lines) if stray_han(ln, allowed)][:40]
    fixed = _fix_items([lines[i] for i in idx], url, model, key, deadline)
    if fixed:
        for i, new in zip(idx, fixed):
            lines[i] = new
    lines = [_drop_han(ln, allowed) if stray_han(ln, allowed) else ln for ln in lines]
    return "\n".join(lines), len(idx)


def chat_ex(messages, *, deep=False, max_tokens=2400, temperature=0.35, timeout=95, json_mode=False, budget_s=None):
    """학교 AI 호출 → dict(text, label, truncated, han_fixed). deep=True 면 LOCAL_AI1 주소 먼저, 아니면 LOCAL_AI2 주소 먼저(둘 다 라우터면 라우터가 장비를 고름)."""
    if not (AI1_URL or AI2_URL):
        raise RuntimeError("AI 서버 주소가 설정되지 않았어요(환경 변수 LOCAL_AI1_URL 또는 LOCAL_AI2_URL).")
    deadline = time.monotonic() + float(budget_s or BUDGET_S)
    ai2_key = _ai2_key()
    order = [(AI1_URL, AI1_MODEL, ""), (AI2_URL, AI2_MODEL, ai2_key)]
    if not deep:
        order.reverse()
    last_err = None
    for url, model, key in order:
        if not url:
            continue
        if _left(deadline) < 10:
            break
        try:
            text, truncated = _complete(url, model, key, messages, max_tokens, temperature, timeout, json_mode, deadline)
        except RuntimeError as e:
            if "길이 한도" in str(e):
                raise
            last_err = e
            continue
        except Exception as e:
            last_err = e
            continue
        han_fixed = 0
        try:
            text, han_fixed = fix_han(text, messages, url, model, key, deadline, json_mode)
        except Exception:
            pass
        if truncated and not json_mode:
            text = text.rstrip() + TRUNC_NOTE
        return {"text": text, "label": LABEL, "truncated": truncated, "han_fixed": han_fixed}
    raise RuntimeError(f"학교 AI 서버에 연결하지 못했어요. ({type(last_err).__name__ if last_err else '시간 초과'})")


def chat(messages, *, deep=False, max_tokens=2400, temperature=0.35, timeout=95, json_mode=False):
    """예전 꼴 → (글, 이름표)."""
    r = chat_ex(messages, deep=deep, max_tokens=max_tokens, temperature=temperature, timeout=timeout, json_mode=json_mode)
    return r["text"], r["label"]


def extract_json(text):
    """LLM 응답에서 JSON 객체를 안전하게 파싱한다."""
    s = _strip_think(text)
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", s)
    if m:
        s = m.group(1).strip()
    start = s.find("{")
    end = s.rfind("}")
    if start >= 0 and end > start:
        s = s[start : end + 1]
    return json.loads(s)
