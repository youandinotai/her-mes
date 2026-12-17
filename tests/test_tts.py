"""Local narration adapter and HTTP contract tests using a fake engine."""

from array import array
import builtins
import hashlib
import importlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import wave

import pytest
import runpy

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


def test_verification_help_exits_before_narration_imports_or_file_creation(monkeypatch, capsys):
    real_import = builtins.__import__

    def guarded_import(name, *args, **kwargs):
        if name == "tts":
            raise AssertionError("--help must not import the narration adapter")
        return real_import(name, *args, **kwargs)

    def forbidden_file_side_effect(*_args, **_kwargs):
        raise AssertionError("--help must not create files or directories")

    monkeypatch.setattr(builtins, "__import__", guarded_import)
    monkeypatch.setattr(Path, "mkdir", forbidden_file_side_effect)
    monkeypatch.setattr(Path, "write_bytes", forbidden_file_side_effect)
    script = ROOT / "scripts" / "verify-local-tts.py"
    monkeypatch.setattr(sys, "argv", [str(script), "--help"])
    with pytest.raises(SystemExit) as caught:
        runpy.run_path(str(script), run_name="__main__")
    assert caught.value.code == 0
    assert "usage:" in capsys.readouterr().out.lower()


INSTALLER = ROOT / "scripts" / "install-local-tts.ps1"
POWERSHELL = shutil.which("powershell.exe") or shutil.which("powershell")
INSTALLER_ASSET_HARNESS = r"""
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -Force
Import-Module Microsoft.PowerShell.Utility -ErrorAction Stop
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
  $env:HM_TEST_INSTALLER,
  [ref]$tokens,
  [ref]$errors
)
if ($errors.Count) { throw 'Installer parser failed.' }
$definitions = $ast.FindAll({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst]
}, $true)
foreach ($definition in $definitions) {
  . ([scriptblock]::Create($definition.Extent.Text))
}
$ModelDir = $env:HM_TEST_MODEL_DIR
$OfficialAssetHashes = @{ 'kokoro-v1.0.onnx' = $env:HM_TEST_EXPECTED_HASH }
$script:DownloadBytes = [Text.Encoding]::UTF8.GetBytes($env:HM_TEST_DOWNLOAD_TEXT)
function Get-Command {
  [CmdletBinding()]
  param([string]$Name)
  return $null
}
function Invoke-WebRequest {
  [CmdletBinding()]
  param([string]$Uri, [string]$OutFile, [int]$MaximumRedirection)
  [IO.File]::WriteAllBytes($OutFile, $script:DownloadBytes)
}
Install-OfficialAsset 'kokoro-v1.0.onnx'
if ($Error.Count) { exit 1 }
"""


@pytest.fixture
def installer_model_dir():
    scratch = ROOT / ".tmp"
    scratch.mkdir(parents=True, exist_ok=True)
    model_dir = Path(tempfile.mkdtemp(prefix="tts-installer-", dir=scratch))
    try:
        yield model_dir
    finally:
        shutil.rmtree(model_dir, ignore_errors=True)


def run_installer_asset_function(model_dir, expected_hash, download_text):
    env = os.environ.copy()
    env.update({
        "HM_TEST_INSTALLER": str(INSTALLER),
        "HM_TEST_MODEL_DIR": str(model_dir),
        "HM_TEST_EXPECTED_HASH": expected_hash,
        "HM_TEST_DOWNLOAD_TEXT": download_text,
    })
    harness_path = model_dir / "installer-harness.ps1"
    harness_path.write_text(INSTALLER_ASSET_HARNESS, encoding="utf-8")
    return subprocess.run(
        [
            POWERSHELL,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(harness_path),
        ],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )


def installer_output(result):
    return result.stdout + result.stderr


@pytest.mark.skipif(POWERSHELL is None, reason="Windows PowerShell is required")
def test_installer_reuses_an_existing_asset_only_when_its_pinned_hash_matches(installer_model_dir):
    content = b"public existing asset fixture"
    target = installer_model_dir / "kokoro-v1.0.onnx"
    target.write_bytes(content)
    result = run_installer_asset_function(
        installer_model_dir,
        hashlib.sha256(content).hexdigest(),
        "unused download fixture",
    )
    assert result.returncode == 0, installer_output(result)
    assert target.read_bytes() == content
    assert not (installer_model_dir / "mismatched-assets").exists()


@pytest.mark.skipif(POWERSHELL is None, reason="Windows PowerShell is required")
def test_installer_archives_and_rejects_an_existing_hash_mismatch(installer_model_dir):
    content = b"corrupted existing asset fixture"
    target = installer_model_dir / "kokoro-v1.0.onnx"
    target.write_bytes(content)
    result = run_installer_asset_function(
        installer_model_dir,
        hashlib.sha256(b"different official fixture").hexdigest(),
        "unused download fixture",
    )
    output = installer_output(result)
    assert result.returncode != 0
    assert "failed pinned SHA-256 verification" in output
    assert not target.exists()
    archives = list((installer_model_dir / "mismatched-assets").glob("*"))
    assert len(archives) == 1
    assert archives[0].read_bytes() == content
    assert str(archives[0]).replace(" ", "") in "".join(output.split())


@pytest.mark.skipif(POWERSHELL is None, reason="Windows PowerShell is required")
def test_installer_promotes_a_download_only_when_its_pinned_hash_matches(installer_model_dir):
    content = "public downloaded asset fixture"
    result = run_installer_asset_function(
        installer_model_dir,
        hashlib.sha256(content.encode()).hexdigest(),
        content,
    )
    assert result.returncode == 0, installer_output(result)
    assert (installer_model_dir / "kokoro-v1.0.onnx").read_bytes() == content.encode()
    assert not (installer_model_dir / "kokoro-v1.0.onnx.partial").exists()


@pytest.mark.skipif(POWERSHELL is None, reason="Windows PowerShell is required")
def test_installer_archives_and_rejects_a_downloaded_hash_mismatch(installer_model_dir):
    content = "corrupted downloaded asset fixture"
    result = run_installer_asset_function(
        installer_model_dir,
        hashlib.sha256(b"different official fixture").hexdigest(),
        content,
    )
    output = installer_output(result)
    assert result.returncode != 0
    assert "failed pinned SHA-256 verification" in output
    assert not (installer_model_dir / "kokoro-v1.0.onnx").exists()
    assert not (installer_model_dir / "kokoro-v1.0.onnx.partial").exists()
    archives = list((installer_model_dir / "mismatched-assets").glob("*"))
    assert len(archives) == 1
    assert archives[0].read_bytes() == content.encode()
    assert str(archives[0]).replace(" ", "") in "".join(output.split())
