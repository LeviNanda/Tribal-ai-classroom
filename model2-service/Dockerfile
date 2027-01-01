FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    M2_DATA=/data

RUN apt-get update && apt-get install -y --no-install-recommends \
      tesseract-ocr \
      tesseract-ocr-eng \
      tesseract-ocr-ori \
      tesseract-ocr-hin \
      tesseract-ocr-ben \
      tesseract-ocr-tam \
      tesseract-ocr-tel \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY model2 ./model2

VOLUME ["/data"]
EXPOSE 8000

CMD ["uvicorn", "model2.api:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
