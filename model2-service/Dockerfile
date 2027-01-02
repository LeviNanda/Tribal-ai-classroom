FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    OMP_THREAD_LIMIT=1 \
    OPENBLAS_NUM_THREADS=1 \
    M2_DATA=/data \
    PORT=7860

RUN apt-get update && apt-get install -y --no-install-recommends \
      tesseract-ocr \
      tesseract-ocr-eng \
      tesseract-ocr-ori \
      tesseract-ocr-hin \
      tesseract-ocr-ben \
      tesseract-ocr-tam \
      tesseract-ocr-tel \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user (UID 1000) required by Hugging Face Spaces and give it writable /data
RUN useradd -m -u 1000 user \
    && mkdir -p /app /data \
    && chown -R user:user /app /data

WORKDIR /app

COPY --chown=user:user requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user model2 ./model2

USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH

VOLUME ["/data"]
EXPOSE 7860

CMD ["sh", "-c", "uvicorn model2.api:create_app --factory --host 0.0.0.0 --port ${PORT:-7860}"]
