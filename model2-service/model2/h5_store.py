"""HDF5 (.h5) storage and optional Keras (.h5) model loader for Model 2.

Every prepared book can be persisted as a real, portable HDF5 file (`book_data.h5`)
containing:
  /meta                         (book_id, title, language, updated_at)
  /chapters/ch<n>/sections/<s>  (odia_text, ol_chiki_text, title, kind, pages, vectors)

And when a trained TensorFlow/Keras `.h5` model is provided via `KERAS_H5_PATH`
(with `tensorflow` installed), `load_keras_model()` loads it lazily for inference.
"""
import os
import time
import threading
import numpy as np

try:
    import h5py
    HAS_H5PY = True
except Exception:
    h5py = None
    HAS_H5PY = False

_keras_lock = threading.Lock()
_keras_model = None
_keras_error = None


def h5_path(book_dir):
    return book_dir / "book_data.h5"


def save_book_h5(book_dir, book, translations=None, embedder=None):
    """Write/update `book_data.h5` for the given book.

    `translations`: optional dict mapping section_id (str) -> ol_chiki_text (str).
    Existing Ol Chiki translations already in the .h5 file are preserved when not overwritten.
    """
    if not HAS_H5PY:
        return None
    translations = translations or {}
    path = h5_path(book_dir)
    existing_tr = {}

    if path.exists():
        try:
            with h5py.File(path, "r") as hf:
                ch_grp = hf.get("chapters")
                if ch_grp:
                    for ch_name in ch_grp:
                        sec_grp = ch_grp[ch_name].get("sections")
                        if not sec_grp:
                            continue
                        for sid in sec_grp:
                            if "ol_chiki_text" in sec_grp[sid]:
                                val = sec_grp[sid]["ol_chiki_text"][()]
                                if isinstance(val, (bytes, np.bytes_)):
                                    val = val.decode("utf-8", errors="ignore")
                                if str(val).strip():
                                    existing_tr[sid] = str(val)
        except Exception:
            existing_tr = {}

    merged_tr = {**existing_tr, **{k: str(v) for k, v in translations.items() if v is not None}}
    tmp = book_dir / "book_data.tmp.h5"
    str_dt = h5py.string_dtype(encoding="utf-8")

    with h5py.File(tmp, "w") as hf:
        meta = hf.create_group("meta")
        meta.attrs["book_id"] = str(book.get("id") or "")
        meta.attrs["title"] = str(book.get("title") or book.get("filename") or "")
        meta.attrs["language"] = str(book.get("language") or "ori")
        meta.attrs["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        ch_root = hf.create_group("chapters")
        for ch in book.get("chapters", []):
            ch_id = str(ch.get("id") or f"ch{ch.get('number')}")
            cg = ch_root.create_group(ch_id)
            cg.attrs["number"] = int(ch.get("number") or 0)
            cg.attrs["title"] = str(ch.get("title") or "")
            cg.attrs["start_page"] = int(ch.get("start") or 0)
            cg.attrs["end_page"] = int(ch.get("end") or 0)

            sg_root = cg.create_group("sections")
            for s in ch.get("sections", []):
                sid = str(s.get("id") or "")
                if not sid:
                    continue
                sg = sg_root.create_group(sid)
                odia_text = str(s.get("text") or "")
                ol_text = merged_tr.get(sid, "")
                sg.attrs["title"] = str(s.get("title") or "")
                sg.attrs["kind"] = str(s.get("kind") or "content")
                sg.create_dataset("odia_text", data=odia_text, dtype=str_dt)
                sg.create_dataset("ol_chiki_text", data=ol_text, dtype=str_dt)
                pages = [int(p) for p in (s.get("pages") or []) if str(p).isdigit()]
                sg.create_dataset("pages", data=np.array(pages, dtype=np.int32))
                if embedder is not None and odia_text.strip():
                    try:
                        vec = np.asarray(embedder.encode([odia_text])[0], dtype=np.float32)
                        sg.create_dataset("vector", data=vec)
                    except Exception:
                        pass

    tmp.replace(path)
    return path


def inspect_book_h5(book_dir):
    path = h5_path(book_dir)
    if not HAS_H5PY or not path.exists():
        return {"exists": False, "h5py": HAS_H5PY, "size_bytes": 0, "chapters": 0, "sections": 0, "ol_chiki_sections": 0}
    chapters = 0
    sections = 0
    ol_chiki_sections = 0
    with h5py.File(path, "r") as hf:
        ch_grp = hf.get("chapters")
        if ch_grp:
            chapters = len(ch_grp)
            for ch_name in ch_grp:
                sec_grp = ch_grp[ch_name].get("sections")
                if not sec_grp:
                    continue
                for sid in sec_grp:
                    sections += 1
                    if "ol_chiki_text" in sec_grp[sid]:
                        val = sec_grp[sid]["ol_chiki_text"][()]
                        if isinstance(val, (bytes, np.bytes_)):
                            val = val.decode("utf-8", errors="ignore")
                        if str(val).strip():
                            ol_chiki_sections += 1
    return {
        "exists": True,
        "h5py": HAS_H5PY,
        "size_bytes": path.stat().st_size,
        "chapters": chapters,
        "sections": sections,
        "ol_chiki_sections": ol_chiki_sections,
    }


def load_keras_model(model_path=None):
    """Lazily load an optional trained TensorFlow/Keras `.h5` model."""
    global _keras_model, _keras_error
    path = (model_path or os.getenv("KERAS_H5_PATH", "")).strip()
    if not path:
        return None
    if _keras_model is not None:
        return _keras_model
    with _keras_lock:
        if _keras_model is not None:
            return _keras_model
        try:
            if not os.path.exists(path):
                raise FileNotFoundError(f"KERAS_H5_PATH not found: {path}")
            import tensorflow as tf
            _keras_model = tf.keras.models.load_model(path)
            _keras_error = None
            return _keras_model
        except Exception as e:
            _keras_error = f"{type(e).__name__}: {e}"
            return None


def status():
    path = os.getenv("KERAS_H5_PATH", "").strip()
    return {
        "h5py_installed": HAS_H5PY,
        "keras_h5_configured": bool(path),
        "keras_h5_exists": bool(path and os.path.exists(path)),
        "keras_loaded": _keras_model is not None,
        "keras_error": _keras_error,
    }
