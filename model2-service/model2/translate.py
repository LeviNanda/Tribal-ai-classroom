"""Automatic Odia (ory_Orya) -> Santali Ol Chiki (sat_Olck) translation.

Supports two real providers with clean automatic fallback:
  1. indictrans2  - AI4Bharat IndicTrans2 (PyTorch / optional local .pth checkpoint)
                    Requires optional packages: torch, transformers, sentencepiece, IndicTransToolkit.
  2. llm          - OpenAI-compatible LLM (works automatically with GEMINI_API_KEY).

Environment variables:
  TRANSLATOR_PROVIDER   = auto | indictrans2 | llm | none   (default: auto)
  INDICTRANS2_MODEL     = HF repo or local path (default: ai4bharat/indictrans2-indic-indic-dist-320M)
  INDICTRANS2_PTH_PATH  = optional path to a fine-tuned PyTorch .pth state_dict checkpoint
"""
import os
import re
import threading

DEFAULT_MODEL = "ai4bharat/indictrans2-indic-indic-dist-320M"
SRC_DEFAULT = "ory_Orya"
TGT_DEFAULT = "sat_Olck"

_lock = threading.Lock()
_it2_bundle = None
_it2_error = None


def _provider_setting():
    val = os.getenv("TRANSLATOR_PROVIDER", "auto").strip().lower()
    return val if val in ("auto", "indictrans2", "llm", "none") else "auto"


def _has_it2_deps():
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
        return True
    except Exception:
        return False


def _load_indictrans2():
    """Lazily load IndicTrans2 once (and optionally overlay a fine-tuned .pth state_dict)."""
    global _it2_bundle, _it2_error
    if _it2_bundle is not None:
        return _it2_bundle
    with _lock:
        if _it2_bundle is not None:
            return _it2_bundle
        try:
            import torch
            from transformers import AutoModelForSeq2SeqLM, AutoTokenizer
            try:
                from IndicTransToolkit.processor import IndicProcessor
            except Exception:
                from IndicTransToolkit import IndicProcessor

            model_name = os.getenv("INDICTRANS2_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
            pth_path = os.getenv("INDICTRANS2_PTH_PATH", "").strip()
            hf_token = (os.getenv("HF_TOKEN") or os.getenv("HUGGINGFACE_TOKEN") or "").strip() or None
            device = "cuda" if torch.cuda.is_available() else "cpu"

            tok_kwargs = {"trust_remote_code": True}
            mdl_kwargs = {"trust_remote_code": True}
            if hf_token:
                tok_kwargs["token"] = hf_token
                mdl_kwargs["token"] = hf_token

            tokenizer = AutoTokenizer.from_pretrained(model_name, **tok_kwargs)
            model = AutoModelForSeq2SeqLM.from_pretrained(model_name, **mdl_kwargs)

            if pth_path and os.path.exists(pth_path):
                state = torch.load(pth_path, map_location=device)
                if isinstance(state, dict) and "state_dict" in state:
                    state = state["state_dict"]
                model.load_state_dict(state, strict=False)

            model.to(device).eval()
            ip = IndicProcessor(inference=True)
            _it2_bundle = (torch, tokenizer, model, ip, device, model_name, bool(pth_path and os.path.exists(pth_path)))
            _it2_error = None
            return _it2_bundle
        except Exception as e:
            _it2_error = f"{type(e).__name__}: {e}"
            return None


def _split_chunks(text, max_chars=700):
    """Split long section text into clean sentence/paragraph chunks for translation."""
    raw = str(text or "").strip()
    if not raw:
        return []
    parts = [p.strip() for p in re.split(r"(?<=[।.!?])\s+|\n+", raw) if p.strip()]
    chunks, cur = [], ""
    for p in parts:
        if cur and len(cur) + len(p) + 1 > max_chars:
            chunks.append(cur)
            cur = p
        else:
            cur = f"{cur} {p}".strip() if cur else p
    if cur:
        chunks.append(cur)
    return chunks or [raw]


def _translate_with_indictrans2(texts, source_lang, target_lang):
    bundle = _load_indictrans2()
    if not bundle:
        return None, _it2_error or "IndicTrans2 could not be loaded"
    torch, tokenizer, model, ip, device, model_name, has_pth = bundle
    out = []
    batch_size = max(1, int(os.getenv("INDICTRANS2_BATCH_SIZE", "8")))
    for text in texts:
        chunks = _split_chunks(text, max_chars=420)
        if not chunks:
            out.append("")
            continue
        translated_chunks = []
        for i in range(0, len(chunks), batch_size):
            batch = chunks[i:i + batch_size]
            prep = ip.preprocess_batch(batch, src_lang=source_lang, tgt_lang=target_lang)
            enc = tokenizer(prep, truncation=True, padding="longest", return_tensors="pt").to(device)
            with torch.no_grad():
                gen = model.generate(**enc, max_length=256, num_beams=3, use_cache=True)
            dec = tokenizer.batch_decode(gen, skip_special_tokens=True, clean_up_tokenization_spaces=True)
            translated_chunks.extend(ip.postprocess_batch(dec, lang=target_lang))
        out.append(" ".join(c.strip() for c in translated_chunks if c.strip()))
    label = f"{model_name} (custom .pth)" if has_pth else model_name
    return {"texts": out, "provider": "indictrans2", "model": label}, None


def _translate_with_llm(texts, llm, source_lang, target_lang):
    if not llm or not llm.enabled:
        return None, "LLM translator is not configured"
    out = []
    for text in texts:
        chunks = _split_chunks(text, max_chars=1200)
        if not chunks:
            out.append("")
            continue
        translated_chunks = []
        for chunk in chunks:
            res = llm.json(
                f"You are an expert translator from {source_lang} (Odia) to {target_lang} "
                "(Santali written ONLY in Ol Chiki Unicode script, U+1C50-U+1C7F). "
                "Translate accurately for school children keeping the exact meaning. "
                "Do not transliterate Odia words phonetically; translate the meaning into natural Santali. "
                "Return JSON with one key: translation (string).",
                f"<book>{chunk}</book>",
            )
            if not res or not str(res.get("translation") or "").strip():
                return None, llm.last_error or "LLM returned an empty translation"
            translated_chunks.append(str(res["translation"]).strip())
        out.append("\n".join(translated_chunks))
    return {"texts": out, "provider": llm.provider or "llm", "model": llm.model}, None


def status(llm=None):
    setting = _provider_setting()
    it2_deps = _has_it2_deps()
    model_name = os.getenv("INDICTRANS2_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
    pth_path = os.getenv("INDICTRANS2_PTH_PATH", "").strip()
    llm_ok = bool(llm and llm.enabled)
    active = "none"
    if setting == "indictrans2":
        active = "indictrans2" if it2_deps else "unavailable"
    elif setting == "llm":
        active = (llm.provider or "llm") if llm_ok else "unavailable"
    elif setting == "auto":
        if it2_deps and (os.getenv("INDICTRANS2_MODEL") or pth_path):
            active = "indictrans2"
        elif llm_ok:
            active = llm.provider or "llm"
        elif it2_deps:
            active = "indictrans2"
    return {
        "setting": setting,
        "active": active,
        "indictrans2_deps": it2_deps,
        "indictrans2_model": model_name,
        "indictrans2_pth": bool(pth_path and os.path.exists(pth_path)),
        "llm_ready": llm_ok,
        "last_error": _it2_error,
    }


def translate_texts(texts, llm=None, source_lang=SRC_DEFAULT, target_lang=TGT_DEFAULT):
    """Translate a list of strings from source_lang to target_lang.

    Always returns a dict: { texts, provider, model, translated: bool, error: str|None }.
    """
    items = [str(t or "") for t in (texts or [])]
    if not items:
        return {"texts": [], "provider": "none", "model": None, "translated": True, "error": None}

    setting = _provider_setting()
    errors = []

    if setting in ("indictrans2", "auto"):
        try_it2 = setting == "indictrans2" or (
            _has_it2_deps() and bool(os.getenv("INDICTRANS2_MODEL") or os.getenv("INDICTRANS2_PTH_PATH"))
        )
        if try_it2:
            res, err = _translate_with_indictrans2(items, source_lang, target_lang)
            if res:
                return {**res, "translated": True, "error": None}
            errors.append(f"indictrans2: {err}")

    if setting in ("llm", "auto"):
        res, err = _translate_with_llm(items, llm, source_lang, target_lang)
        if res:
            return {**res, "translated": True, "error": None}
        errors.append(f"llm: {err}")

    return {
        "texts": items,
        "provider": "none",
        "model": None,
        "translated": False,
        "error": "; ".join(errors) if errors else "No translation provider configured.",
    }
