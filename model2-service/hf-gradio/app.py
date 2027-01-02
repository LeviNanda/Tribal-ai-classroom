"""Free Hugging Face Gradio Space entrypoint for Model 2.

Serves ALL Model 2 FastAPI endpoints (/health, /books, /translate, /sessions, ...)
on port 7860 alongside a minimal Gradio status page at /.
"""
import os
import gradio as gr
from model2.api import create_app

os.environ.setdefault("OMP_THREAD_LIMIT", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("M2_DATA", "/tmp/model2_data")
os.makedirs(os.environ["M2_DATA"], exist_ok=True)

fastapi_app = create_app()

with gr.Blocks(title="Tribal AI Classroom — Model 2") as demo:
    gr.Markdown(
        "## Tribal AI Classroom — Model 2 API\n"
        "The FastAPI backend is running. Use the REST endpoints from your web app:\n\n"
        "- `GET /health` — status, LLM, translator, and `.h5`/`.pth` info\n"
        "- `POST /books` — upload textbook PDF (protected by `M2_API_KEY`)\n"
        "- `POST /books/{id}/chapters/{n}/prepare` — OCR & extract one chapter\n"
        "- `POST /translate` — Odia → Santali (Ol Chiki) translation\n"
        "- `GET /books/{id}/export-h5` — download HDF5 dataset\n"
        "- `GET /docs` — interactive OpenAPI documentation\n"
    )

app = gr.mount_gradio_app(fastapi_app, demo, path="/")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "7860")))
