"""Bounded, streaming validation for the BVH motion files we publish."""
from __future__ import annotations

import math
from pathlib import Path
import re

MAX_BVH_BYTES = 256 * 1024 * 1024
MAX_BVH_LINE_BYTES = 1024 * 1024
MAX_BVH_FRAMES = 4096
MAX_BVH_NODES = 1024
MAX_BVH_DEPTH = 256
_CHANNEL_NAMES = {
    "Xposition", "Yposition", "Zposition",
    "Xrotation", "Yrotation", "Zrotation",
}
_INTEGER = re.compile(r"[+-]?[0-9]+", re.ASCII)
_DECIMAL = re.compile(
    r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?",
    re.ASCII,
)


class BvhValidationError(ValueError):
    pass


class _Reader:
    def __init__(self, path, max_bytes):
        self.path = Path(path)
        self.max_bytes = max_bytes
        self.stream = None
        self.line_number = 0
        self.total_bytes = 0
        self.buffered = None

    def __enter__(self):
        size = self.path.stat().st_size
        if size < 1 or size > self.max_bytes:
            raise BvhValidationError("invalid BVH size")
        self.stream = self.path.open("rb")
        return self

    def __exit__(self, *args):
        if self.stream is not None:
            self.stream.close()

    def next(self):
        if self.buffered is not None:
            line = self.buffered
            self.buffered = None
            return line
        while True:
            raw = self.stream.readline(MAX_BVH_LINE_BYTES + 1)
            if not raw:
                return None
            self.total_bytes += len(raw)
            if self.total_bytes > self.max_bytes or len(raw) > MAX_BVH_LINE_BYTES:
                raise BvhValidationError("BVH resource limit exceeded")
            self.line_number += 1
            try:
                line = raw.decode("utf-8").strip()
            except UnicodeDecodeError as error:
                raise BvhValidationError("BVH is not valid UTF-8") from error
            if line:
                return line

    def peek(self):
        if self.buffered is None:
            self.buffered = self.next()
        return self.buffered

    def expect(self, expected):
        line = self.next()
        if line != expected:
            raise BvhValidationError("invalid BVH structure near line %d" % self.line_number)
        return line


def _finite_values(line, count, label):
    parts = line.split()
    if len(parts) != count:
        raise BvhValidationError("invalid %s width" % label)
    if any(_DECIMAL.fullmatch(part) is None for part in parts):
        raise BvhValidationError("invalid %s number" % label)
    try:
        values = [float(part) for part in parts]
    except (ValueError, OverflowError) as error:
        raise BvhValidationError("invalid %s number" % label) from error
    if any(not math.isfinite(value) for value in values):
        raise BvhValidationError("non-finite %s value" % label)
    return values


def _integer_value(text, label):
    if _INTEGER.fullmatch(text) is None:
        raise BvhValidationError("invalid %s" % label)
    try:
        return int(text)
    except (ValueError, OverflowError) as error:
        raise BvhValidationError("invalid %s" % label) from error


def _decimal_value(text, label):
    if _DECIMAL.fullmatch(text) is None:
        raise BvhValidationError("invalid %s" % label)
    try:
        value = float(text)
    except (ValueError, OverflowError) as error:
        raise BvhValidationError("invalid %s" % label) from error
    if not math.isfinite(value):
        raise BvhValidationError("non-finite %s" % label)
    return value


def _parse_offset(reader):
    line = reader.next()
    if line is None or line.split(None, 1)[0] != "OFFSET":
        raise BvhValidationError("missing BVH offset")
    _finite_values(line[6:].strip(), 3, "BVH offset")


def _parse_end_site(reader):
    reader.expect("{")
    _parse_offset(reader)
    reader.expect("}")


def _parse_node(reader, header, state, depth):
    if depth > MAX_BVH_DEPTH:
        raise BvhValidationError("BVH hierarchy is too deep")
    parts = header.split(None, 1)
    if len(parts) != 2 or not parts[1].strip():
        raise BvhValidationError("invalid BVH node name")
    is_root = parts[0] == "ROOT"
    reader.expect("{")
    _parse_offset(reader)
    channel_line = reader.next()
    if channel_line is None:
        raise BvhValidationError("missing BVH channels")
    channel_parts = channel_line.split()
    if not channel_parts or channel_parts[0] != "CHANNELS":
        raise BvhValidationError("missing BVH channels")
    if len(channel_parts) < 2:
        raise BvhValidationError("invalid BVH channel declaration")
    count = _integer_value(channel_parts[1], "BVH channel count")
    names = channel_parts[2:]
    if (
        count != len(names) or count not in ((6,) if is_root else (3,))
        or any(name not in _CHANNEL_NAMES for name in names)
        or len(set(names)) != len(names)
    ):
        raise BvhValidationError("invalid BVH channels")
    if is_root and set(names) != _CHANNEL_NAMES:
        raise BvhValidationError("root must have position and rotation channels")
    if not is_root and any(not name.endswith("rotation") for name in names):
        raise BvhValidationError("joints must have rotation channels")
    state["channels"] += count
    state["joints"] += 1
    if state["joints"] > MAX_BVH_NODES:
        raise BvhValidationError("BVH hierarchy is too large")
    while True:
        line = reader.peek()
        if line is None:
            raise BvhValidationError("unterminated BVH hierarchy")
        if line == "}":
            reader.next()
            return
        if line.split(None, 1)[0] == "JOINT":
            _parse_node(reader, reader.next(), state, depth + 1)
        elif line == "End Site":
            reader.next()
            _parse_end_site(reader)
        else:
            raise BvhValidationError("invalid BVH hierarchy entry")


def validate_bvh(path, *, expected_frames=None, max_bytes=MAX_BVH_BYTES):
    if type(max_bytes) is not int or max_bytes < 1:
        raise ValueError("max_bytes must be positive")
    state = {"channels": 0, "joints": 0}
    with _Reader(path, max_bytes) as reader:
        reader.expect("HIERARCHY")
        root = reader.next()
        if root is None or root.split(None, 1)[0] != "ROOT":
            raise BvhValidationError("missing BVH root")
        _parse_node(reader, root, state, 0)
        if state["joints"] < 2:
            raise BvhValidationError("BVH must contain a joint hierarchy")
        reader.expect("MOTION")
        frames_line = reader.next()
        if frames_line is None or not frames_line.startswith("Frames:"):
            raise BvhValidationError("missing BVH frame count")
        frames = _integer_value(frames_line[7:].strip(), "BVH frame count")
        if frames < 1 or frames > MAX_BVH_FRAMES:
            raise BvhValidationError("invalid BVH frame count")
        if expected_frames is not None and frames != expected_frames:
            raise BvhValidationError("BVH frame count does not match decoded frames")
        time_line = reader.next()
        if time_line is None or not time_line.startswith("Frame Time:"):
            raise BvhValidationError("missing BVH frame time")
        frame_time = _decimal_value(time_line[11:].strip(), "BVH frame time")
        if frame_time <= 0:
            raise BvhValidationError("BVH frame time must be finite and positive")
        for _index in range(frames):
            line = reader.next()
            if line is None:
                raise BvhValidationError("incomplete BVH motion data")
            _finite_values(line, state["channels"], "BVH motion row")
        if reader.next() is not None:
            raise BvhValidationError("BVH contains extra motion data")
    return {
        "frames": frames,
        "channels": state["channels"],
        "joints": state["joints"],
        "frame_time": frame_time,
    }
