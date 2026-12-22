"""Generate and validate both real local narration voices without network access."""

import argparse
from array import array
import hashlib
import json
from pathlib import Path
import socket
import sys
from unittest.mock import patch
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio_node"))

TEST_TEXT = "A quiet observatory opens its doors as the morning ferry crosses the bay."
OUTPUT_DIR = ROOT / "outputs" / "tts-verification"


def blocked_connection(*_args, **_kwargs):
    raise AssertionError("Network access was attempted during local narration verification.")


def inspect_wav(path):
    with wave.open(str(path), "rb") as wav:
        assert wav.getnchannels() == 1, "Narration WAV must be mono"
        assert wav.getsampwidth() == 2, "Narration WAV must be PCM16"
        assert wav.getframerate() == 24000, "Kokoro narration must use its 24 kHz sample rate"
        frames = wav.readframes(wav.getnframes())
        count = wav.getnframes()
    samples = array("h")
    samples.frombytes(frames)
    if sys.byteorder != "little":
        samples.byteswap()
    peak = max((abs(sample) for sample in samples), default=0)
    assert count > 0 and peak > 0, "Narration WAV is empty or silent"
    return count, peak


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(argv)

    import tts

    narrator = tts.Narrator()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    results = []
    raw_outputs = []
    with patch.object(socket.socket, "connect", blocked_connection), patch.object(
        socket, "create_connection", blocked_connection
    ):
        engine = narrator._load()
        providers = engine.sess.get_providers()
        assert providers == ["CPUExecutionProvider"], f"Unexpected active ONNX providers: {providers}"
        for voice in tts.list_voices():
            raw = narrator.synthesize(TEST_TEXT, voice["id"])
            assert raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"
            path = OUTPUT_DIR / f"{voice['id']}.wav"
            path.write_bytes(raw)
            frames, peak = inspect_wav(path)
            raw_outputs.append(raw)
            results.append({
                "voiceId": voice["id"],
                "path": str(path),
                "bytes": len(raw),
                "frames": frames,
                "peakPcm16": peak,
                "sha256": hashlib.sha256(raw).hexdigest(),
            })
    assert raw_outputs[0] != raw_outputs[1], "The two voice presets produced identical WAVs"
    print(json.dumps({
        "ok": True,
        "providers": providers,
        "networkGuard": "Socket connections were blocked throughout model loading and synthesis.",
        "voices": results,
    }, indent=2))


if __name__ == "__main__":
    raise SystemExit(main())
