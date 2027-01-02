"""Optional section-kind classifier adapter (`.h5` Keras or `.pth` PyTorch).

Supports the exact packaging contract from `model_files_(1).zip`:
  - `labels.json`: ["activity", "content", "teacher_note"]
  - `preprocess.py`: 4096-dim L2-normalized CRC32 char 3-gram hash vector
  - `section_classifier.h5` (Keras/TF) or `section_classifier.pth` (PyTorch)

IMPORTANT: Disabled by default (`USE_SECTION_CLASSIFIER=false`).
The initial placeholder model reported test accuracy 0.58 vs. baseline 0.61,
so it must NOT override `structure.py`'s rule-based labels until retrained
and verified to beat the baseline.
"""
import json
import os
import threading
import zlib
from pathlib import Path

DIM = 4096
DEFAULT_LABELS = ["activity", "content", "teacher_note"]

_lock = threading.Lock()
_loaded = None
_load_error = None


def is_enabled():
    return os.getenv("USE_SECTION_CLASSIFIER", "false").strip().lower() in ("1", "true", "yes", "on")


def extract_features_list(text, dim=DIM):
    """Pure-Python 4096-dim L2-normalized CRC32 char 3-gram vector (matches preprocess.py)."""
    vec = [0.0] * dim
    t = " ".join(str(text or "").lower().split())
    for i in range(max(0, len(t) - 2)):
        vec[zlib.crc32(t[i:i + 3].encode("utf-8")) % dim] += 1.0
    norm = sum(x * x for x in vec) ** 0.5
    return [x / norm for x in vec] if norm else vec


def _load_labels(model_path):
    labels_file = os.getenv("SECTION_CLASSIFIER_LABELS", "").strip()
    candidates = [Path(labels_file)] if labels_file else [Path(model_path).parent / "labels.json"]
    for p in candidates:
        if p.exists():
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, list) and data:
                    return [str(x) for x in data]
            except Exception:
                pass
    return list(DEFAULT_LABELS)


def _load_model():
    global _loaded, _load_error
    if not is_enabled():
        return None
    path = os.getenv("SECTION_CLASSIFIER_PATH", "").strip()
    if not path:
        _load_error = "SECTION_CLASSIFIER_PATH is not set"
        return None
    if _loaded is not None:
        return _loaded
    with _lock:
        if _loaded is not None:
            return _loaded
        try:
            p = Path(path)
            if not p.exists():
                raise FileNotFoundError(f"Classifier file not found: {p}")
            labels = _load_labels(p)
            ext = p.suffix.lower()
            if ext == ".h5":
                import numpy as np
                import tensorflow as tf
                mdl = tf.keras.models.load_model(str(p))
                _loaded = ("keras", mdl, labels, np, None)
            elif ext == ".pth":
                import numpy as np
                import torch
                state = torch.load(str(p), map_location="cpu")
                # Support either full nn.Module or simple 2-layer state_dict (weights+biases)
                if hasattr(state, "eval"):
                    state.eval()
                    _loaded = ("torch_module", state, labels, np, torch)
                elif isinstance(state, dict):
                    keys = sorted(state.keys())
                    if len(keys) < 4:
                        raise ValueError(f"Unsupported .pth state_dict keys: {keys}")
                    w1 = state[keys[0]].float()
                    b1 = state[keys[1]].float()
                    w2 = state[keys[2]].float()
                    b2 = state[keys[3]].float()
                    _loaded = ("torch_mlp", (w1, b1, w2, b2), labels, np, torch)
                else:
                    raise ValueError("Unsupported .pth payload")
            else:
                raise ValueError(f"Unsupported classifier extension: {ext} (use .h5 or .pth)")
            _load_error = None
            return _loaded
        except Exception as e:
            _load_error = f"{type(e).__name__}: {e}"
            return None


def predict_kind(title, text, min_confidence=0.65):
    """Return `(kind, confidence)` if enabled and confident, else `(None, 0.0)`."""
    bundle = _load_model()
    if bundle is None:
        return None, 0.0
    mode, mdl, labels, np, torch = bundle
    snippet = f"{title or ''} {str(text or '')[:300]}"
    feat = np.asarray(extract_features_list(snippet), dtype=np.float32)[None, :]
    if mode == "keras":
        probs = mdl.predict(feat, verbose=0)[0]
    elif mode == "torch_module":
        with torch.no_grad():
            logits = mdl(torch.from_numpy(feat))
            probs = torch.softmax(logits, dim=-1)[0].numpy()
    else:
        w1, b1, w2, b2 = mdl
        with torch.no_grad():
            x = torch.from_numpy(feat)
            h = torch.relu(x @ w1.t() + b1)
            logits = h @ w2.t() + b2
            probs = torch.softmax(logits, dim=-1)[0].numpy()
    idx = int(np.argmax(probs))
    conf = float(probs[idx])
    if conf < min_confidence or idx >= len(labels):
        return None, conf
    return labels[idx], conf


def status():
    path = os.getenv("SECTION_CLASSIFIER_PATH", "").strip()
    return {
        "enabled": is_enabled(),
        "path": path or None,
        "exists": bool(path and os.path.exists(path)),
        "loaded": _loaded is not None,
        "error": _load_error,
    }
