# Technology choices
| Candidate | Decision | Basis |
|---|---|---|
| Tesseract 5 (`ori`, tessdata_best) | used | run on all 176 pages; Odia alone gave cleaner text than `ori+eng` |
| pypdfium2 | used | permissive licence, renders and extracts |
| PyMuPDF (the attached source) | **not used** | AGPL-3.0 or commercial licence; conflicts with the permissive requirement |
| Docling (MIT) | not integrated, **not run** | needs extra model downloads; its OCR for Odia would still rely on an engine such as Tesseract. Worth trying for layout and tables |
| Qdrant (local mode) | used | per-book collections, no server needed |
| Embeddings | hash n-grams by default; multilingual-e5-small adapter | e5 (MIT) could not be downloaded in the build environment |
| FastAPI | used | |
| LLM | OpenAI-compatible adapter | Candidates: Gemma 4 (Apache 2.0), Sarvam-30B (Apache 2.0, needs large hardware). Odia quality **not measured** |
| Speech | IndicConformer (MIT, gated download) for Odia | Whisper does not list Odia |
