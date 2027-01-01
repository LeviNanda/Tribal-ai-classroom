"""Book-isolated retrieval: one Qdrant collection per book."""
import hashlib, os, uuid
import numpy as np
from qdrant_client import QdrantClient, models
from .text import norm, sentences, words, same_stem

class HashEmbedder:
    """Offline character n-gram vectors. Lexical similarity only, NOT semantic."""
    semantic, dim = False, 1024
    def encode(self, texts, query=False):
        out = np.zeros((len(texts), self.dim), dtype=np.float32)
        for i, t in enumerate(texts):
            for w in words(t):
                w = f" {w} "
                for n in (3, 4):
                    for j in range(len(w) - n + 1):
                        h = int.from_bytes(hashlib.blake2b(w[j:j + n].encode(), digest_size=4).digest(), "little")
                        out[i, h % self.dim] += 1
            out[i] /= np.linalg.norm(out[i]) or 1
        return out

class E5Embedder:
    """intfloat/multilingual-e5-small (MIT). Needs sentence-transformers and one model download."""
    semantic, dim = True, 384
    def __init__(self, name="intfloat/multilingual-e5-small"):
        from sentence_transformers import SentenceTransformer
        self.model = SentenceTransformer(name)
    def encode(self, texts, query=False):
        p = "query: " if query else "passage: "
        return self.model.encode([p + t for t in texts], normalize_embeddings=True)

def make_embedder():
    return E5Embedder() if os.getenv("M2_EMBEDDER") == "e5" else HashEmbedder()

def chunks(structure, size=500):
    for ch in structure["chapters"]:
        for sec in ch["sections"]:
            if sec["kind"] == "teacher_note":
                continue
            buf = ""
            for s in sentences(sec["text"]) + [None]:
                if s is None or len(buf) + len(s) > size:
                    if buf:
                        yield {"text": buf.strip(), "chapter_id": ch["id"], "section_id": sec["id"],
                               "page": sec["pages"][0], "page_end": sec["pages"][-1]}
                    buf = ""
                if s:
                    buf += s + " "

class Index:
    def __init__(self, path=":memory:", embedder=None):
        url = os.getenv("QDRANT_URL")
        self.client = QdrantClient(url=url) if url else QdrantClient(":memory:") if path == ":memory:" else QdrantClient(path=str(path))
        self.embedder = embedder or make_embedder()

    def add_book(self, book_id, structure):
        name, items = f"book_{book_id}", list(chunks(structure))
        if self.client.collection_exists(name):
            self.client.delete_collection(name)
        self.client.create_collection(name, vectors_config=models.VectorParams(size=self.embedder.dim, distance=models.Distance.COSINE))
        if items:
            vecs = self.embedder.encode([c["text"] for c in items])
            self.client.upsert(name, [models.PointStruct(id=str(uuid.uuid4()), vector=v.tolist(), payload={**c, "book_id": book_id})
                                      for v, c in zip(vecs, items)])
        return len(items)

    def search(self, book_id, query, k=4):
        """Returns hits with a relevance check, so off-book questions come back empty."""
        vec = self.embedder.encode([query], query=True)[0].tolist()
        res = self.client.query_points(f"book_{book_id}", query=vec, limit=20 if not self.embedder.semantic else k).points
        q, hits = words(query), []
        for r in res:
            cw = set(words(r.payload["text"]))
            cover = sum(any(same_stem(a, b) for b in cw) for a in q) / max(1, len(q))
            ok = r.score >= 0.82 if self.embedder.semantic else (cover > 0.5 and r.score >= 0.08)
            if ok:
                rank = r.score if self.embedder.semantic else cover + r.score
                hits.append({**r.payload, "score": round(float(r.score), 3), "rank": rank})
        return sorted(hits, key=lambda h: -h["rank"])[:k]
