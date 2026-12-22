"""Lazy, CPU-only local narration with in-memory WAV output."""

from array import array
import io
import os
from pathlib import Path
import sys
import threading
import wave

MAX_TEXT_LENGTH = 12000
VOICES = (
    {"id": "af_heart", "label": "af_heart", "language": "en-us", "gender": "female"},
    {"id": "af_bella", "label": "af_bella", "language": "en-us", "gender": "female"},
)
VOICE_IDS = frozenset(voice["id"] for voice in VOICES)


class TTSError(Exception):
    def __init__(self, message, status=500):
        super().__init__(message)
        self.status = status


def list_voices():
    return [dict(voice) for voice in VOICES]


def default_model_dir():
    local = os.environ.get("LOCALAPPDATA")
    root = Path(local) if local else Path.home() / ".local" / "share"
    return root / "HerMeStudio" / "models" / "tts"


def cpu_engine(model_path, voices_path):
    import onnxruntime as runtime
    from kokoro_onnx import Kokoro

    session = runtime.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    return Kokoro.from_session(session, voices_path)


class Narrator:
    def __init__(self, model_dir=None, engine=None, engine_factory=None):
        configured = os.environ.get("HM_TTS_MODEL_DIR", "").strip()
        self.model_dir = Path(model_dir or configured or default_model_dir())
        self._engine = engine
        self._engine_factory = engine_factory or cpu_engine
        self._lock = threading.RLock()

    def _load(self):
        if self._engine is not None:
            return self._engine
        with self._lock:
            if self._engine is not None:
                return self._engine
            model_path = self.model_dir / "kokoro-v1.0.onnx"
            voices_path = self.model_dir / "voices-v1.0.bin"
            if not model_path.is_file() or not voices_path.is_file():
                raise TTSError(
                    "Local narration models are missing. Run scripts/install-local-tts.ps1.",
                    503,
                )
            try:
                self._engine = self._engine_factory(str(model_path), str(voices_path))
            except ImportError as error:
                raise TTSError(
                    "Local narration dependencies are missing. Run scripts/install-local-tts.ps1.",
                    503,
                ) from error
            except Exception as error:
                raise TTSError(
                    "The local narration model could not be loaded. Re-run scripts/install-local-tts.ps1.",
                    503,
                ) from error
            return self._engine

    def synthesize(self, text, voice_id):
        if not isinstance(text, str) or not text.strip():
            raise TTSError("Narration text is required.", 400)
        if len(text) > MAX_TEXT_LENGTH:
            raise TTSError("Narration text is limited to 12,000 characters.", 413)
        if voice_id not in VOICE_IDS:
            raise TTSError("Unknown narration voice.", 400)
        with self._lock:
            engine = self._load()
            try:
                samples, sample_rate = engine.create(text.strip(), voice=voice_id, speed=1.0, lang="en-us")
                if not isinstance(sample_rate, int) or sample_rate <= 0 or len(samples) == 0:
                    raise ValueError("Empty audio")
                pcm = array(
                    "h",
                    (
                        int(max(-1.0, min(1.0, float(sample))) * 32767)
                        for sample in samples
                    ),
                )
            except TTSError:
                raise
            except Exception as error:
                raise TTSError("Local narration could not synthesize this text.", 502) from error
        if sys.byteorder != "little":
            pcm.byteswap()
        output = io.BytesIO()
        with wave.open(output, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(sample_rate)
            wav.writeframes(pcm.tobytes())
        return output.getvalue()
