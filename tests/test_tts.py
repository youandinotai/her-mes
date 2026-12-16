"""Local narration adapter and HTTP contract tests using a fake engine."""

from array import array
import importlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import wave

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))
os.environ["STUDIO_TOKEN"] = "local-tts-test-token"
server = importlib.import_module("server")


def load_tts():
    try:
        return importlib.import_module("tts")
    except ModuleNotFoundError as error:
        if error.name != "tts":
            raise
        pytest.fail("The local narration adapter is missing.")


class FakeEngine:
    def __init__(self):
        self.calls = []

    def create(self, text, voice, speed=1.0, lang="en-us"):
        self.calls.append({"text": text, "voice": voice, "speed": speed, "lang": lang})
        amplitude = 0.25 if voice == "af_heart" else 0.55
        samples = array("f", (amplitude if index % 2 else -amplitude for index in range(4800)))
        return samples, 24000


def wav_samples(raw):
    with wave.open(io.BytesIO(raw), "rb") as wav:
        assert wav.getnchannels() == 1
        assert wav.getsampwidth() == 2
        assert wav.getframerate() == 24000
        frames = wav.readframes(wav.getnframes())
    samples = array("h")
    samples.frombytes(frames)
    return samples


def test_voice_catalog_advertises_only_the_two_stock_female_voices():
    tts = load_tts()
    assert tts.list_voices() == [
        {"id": "af_heart", "label": "af_heart", "language": "en-us", "gender": "female"},
        {"id": "af_bella", "label": "af_bella", "language": "en-us", "gender": "female"},
    ]


def test_fake_presets_generate_valid_non_silent_distinct_wavs():
    tts = load_tts()
    narrator = tts.Narrator(engine=FakeEngine())
    heart = narrator.synthesize("A public harbor narration fixture.", "af_heart")
    bella = narrator.synthesize("A public harbor narration fixture.", "af_bella")
    assert heart.startswith(b"RIFF")
    assert heart[8:12] == b"WAVE"
    assert any(sample != 0 for sample in wav_samples(heart))
    assert any(sample != 0 for sample in wav_samples(bella))
    assert heart != bella


@pytest.mark.parametrize(
    ("text", "voice_id", "status"),
    [
        ("   ", "af_heart", 400),
        ("x" * 12001, "af_heart", 413),
        ("A public fixture.", "missing_voice", 400),
    ],
)
def test_adapter_rejects_invalid_input_without_calling_the_engine(text, voice_id, status):
    tts = load_tts()
    engine = FakeEngine()
    narrator = tts.Narrator(engine=engine)
    with pytest.raises(tts.TTSError) as caught:
        narrator.synthesize(text, voice_id)
    assert caught.value.status == status
    assert engine.calls == []


def test_model_is_loaded_lazily_and_only_once():
    tts = load_tts()
    scratch = ROOT / ".tmp" / "tts-lazy-test"
    if scratch.exists():
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    try:
        (scratch / "kokoro-v1.0.onnx").write_bytes(b"fake model")
        (scratch / "voices-v1.0.bin").write_bytes(b"fake voices")
        engine = FakeEngine()
        calls = []

        def factory(model_path, voices_path):
            calls.append((model_path, voices_path))
            return engine

        narrator = tts.Narrator(model_dir=scratch, engine_factory=factory)
        assert calls == []
        narrator.synthesize("First public fixture.", "af_heart")
        narrator.synthesize("Second public fixture.", "af_bella")
        assert calls == [(
            str(scratch / "kokoro-v1.0.onnx"),
            str(scratch / "voices-v1.0.bin"),
        )]
        assert len(engine.calls) == 2
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def test_missing_model_has_an_actionable_local_error():
    tts = load_tts()
    scratch = ROOT / ".tmp" / "tts-missing-model-test"
    scratch.mkdir(parents=True, exist_ok=True)
    narrator = tts.Narrator(model_dir=scratch)
    with pytest.raises(tts.TTSError) as caught:
        narrator.synthesize("A public fixture.", "af_heart")
    assert caught.value.status == 503
    assert "install-local-tts.ps1" in str(caught.value)


@pytest.fixture
def http_node():
    module = None
    try:
        module = importlib.import_module("tts")
    except ModuleNotFoundError as error:
        if error.name != "tts":
            raise
    had_tts = hasattr(server, "TTS")
    old_tts = getattr(server, "TTS", None)
    old_token = server.TOKEN
    server.TOKEN = "local-tts-test-token"
    engine = FakeEngine()
    if module is not None:
        server.TTS = module.Narrator(engine=engine)
    httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield {
        "base": f"http://127.0.0.1:{httpd.server_address[1]}",
        "engine": engine,
        "module": module,
        "server": server,
    }
    httpd.shutdown()
    httpd.server_close()
    thread.join(timeout=5)
    if had_tts:
        server.TTS = old_tts
    elif hasattr(server, "TTS"):
        del server.TTS
    server.TOKEN = old_token


def request(base, method, path, payload=None, authenticated=True):
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    req = Request(base + path, data=body, method=method)
    if authenticated:
        req.add_header("x-studio-token", "local-tts-test-token")
        req.add_header("x-studio-lane", "sfw")
    if body is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urlopen(req, timeout=5) as response:
            return response.status, response.headers, response.read()
    except HTTPError as error:
        return error.code, error.headers, error.read()


def test_http_voice_catalog_requires_token_and_returns_both_voices(http_node):
    status, _, _ = request(http_node["base"], "GET", "/tts/voices", authenticated=False)
    assert status == 401
    status, _, raw = request(http_node["base"], "GET", "/tts/voices")
    assert status == 200
    assert [voice["id"] for voice in json.loads(raw)["voices"]] == ["af_heart", "af_bella"]


def test_http_synthesis_returns_wav_bytes_without_persisting_audio(http_node):
    status, headers, raw = request(
        http_node["base"],
        "POST",
        "/tts",
        {"text": "A public HTTP narration fixture.", "voiceId": "af_bella"},
    )
    assert status == 200
    assert headers.get_content_type() == "audio/wav"
    assert raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"
    assert http_node["engine"].calls[0]["voice"] == "af_bella"
    assert not list(ROOT.glob("*.wav"))


@pytest.mark.parametrize(
    ("payload", "expected_status"),
    [
        ({"text": "", "voiceId": "af_heart"}, 400),
        ({"text": "x" * 12001, "voiceId": "af_heart"}, 413),
        ({"text": "A public fixture.", "voiceId": "unknown"}, 400),
    ],
)
def test_http_synthesis_rejects_invalid_requests(http_node, payload, expected_status):
    status, _, _ = request(http_node["base"], "POST", "/tts", payload)
    assert status == expected_status
    assert http_node["engine"].calls == []


def test_http_missing_model_returns_service_unavailable(http_node):
    if http_node["module"] is None:
        pytest.fail("The local narration adapter is missing.")
    scratch = ROOT / ".tmp" / "tts-http-missing-model"
    scratch.mkdir(parents=True, exist_ok=True)
    http_node["server"].TTS = http_node["module"].Narrator(model_dir=scratch)
    status, _, raw = request(
        http_node["base"],
        "POST",
        "/tts",
        {"text": "A public fixture.", "voiceId": "af_heart"},
    )
    assert status == 503
    assert b"install-local-tts.ps1" in raw
