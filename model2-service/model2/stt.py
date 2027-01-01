"""Speech to text. mock: for testing. whisper: hi/en (Whisper has no Odia). indic: Odia, Santali and other Indian languages."""
import os

class STTError(ValueError):
    pass

def transcribe(audio_path, language, mock_text=None, engine=None):
    engine = engine or os.getenv("M2_STT", "mock")
    if engine == "mock":
        if not mock_text:
            raise STTError("Mock voice mode: send the mock_text field with the audio")
        return mock_text
    if engine == "whisper":
        if language not in ("en", "hi"):
            raise STTError("Whisper adapter is limited to en/hi here; use M2_STT=indic for Odia")
        from faster_whisper import WhisperModel
        segs, _ = WhisperModel(os.getenv("WHISPER_MODEL", "small")).transcribe(str(audio_path), language=language)
        return " ".join(s.text.strip() for s in segs)
    if engine == "indic":  # gated on Hugging Face: accept the terms and log in first
        import torch, torchaudio
        from transformers import AutoModel
        model = AutoModel.from_pretrained("ai4bharat/indic-conformer-600m-multilingual", trust_remote_code=True)
        wav, sr = torchaudio.load(str(audio_path))
        wav = torchaudio.functional.resample(wav.mean(dim=0, keepdim=True), sr, 16000)
        return model(wav, language, "ctc")
    raise STTError(f"Unknown STT engine: {engine}")
