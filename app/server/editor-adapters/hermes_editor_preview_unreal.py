"""Her-Me Editor Preview - Unreal Engine 5 adapter.

Setup:
1. In Her-Me's Studio start an Editor preview and copy the pairing code.
2. Set PAIRING_CODE below (and SERVER_URL if your studio is not on port 3101).
3. Open your level, then run this file with Tools > Execute Python Script...
   The script asks for a HighResShot of the active level viewport about once a
   second and sends it to the studio until the pairing code is no longer
   active or the editor closes.

Unreal Editor Python must be enabled (Edit > Plugins > "Python Editor Script
Plugin"). This adapter uses unreal.AutomationLibrary.take_high_res_screenshot
and has not been verified against every Unreal Engine version; adjust
SCREENSHOT_WAIT_SECONDS if your machine writes screenshots slower.
"""

import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import unreal

SERVER_URL = "http://127.0.0.1:3101"
PAIRING_CODE = ""
INTERVAL_SECONDS = 1.0
SCREENSHOT_WAIT_SECONDS = 0.7
WIDTH = 1280
HEIGHT = 720
PREFIX = "hermes_preview"

_state = {"running": True, "handle": None, "next_at": 0.0, "requested_at": None, "uploading": False, "frames": 0}
_lock = threading.Lock()


def _newest_frame(since):
    """Finds the newest PNG written under the project's Saved/Screenshots folder."""
    try:
        root = unreal.Paths.project_saved_dir()
    except Exception:
        return None
    newest = None
    newest_time = 0.0
    for folder, _, files in os.walk(root):
        if "Screenshots" not in folder:
            continue
        for name in files:
            if not name.lower().endswith(".png"):
                continue
            path = os.path.join(folder, name)
            try:
                modified = os.path.getmtime(path)
            except OSError:
                continue
            if modified >= since - 1.0 and modified > newest_time:
                newest = path
                newest_time = modified
    return newest


def _upload(png):
    url = SERVER_URL.rstrip("/") + "/api/editor-preview/push?code=" + urllib.parse.quote(PAIRING_CODE.strip())
    request = urllib.request.Request(
        url,
        data=png,
        method="POST",
        headers={"Content-Type": "image/png", "User-Agent": "HermesEditorPreview/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, ""
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf-8", "replace")[:200]
    except Exception as error:  # keep the adapter alive when the studio is closed
        return 0, str(error)[:200]


def _send_file(path):
    try:
        with open(path, "rb") as handle:
            png = handle.read()
    except OSError as error:
        unreal.log_warning("Her-Me preview: could not read the screenshot: %s" % error)
        with _lock:
            _state["uploading"] = False
        return
    status, message = _upload(png)
    with _lock:
        if status == 200:
            _state["frames"] += 1
            unreal.log("Her-Me preview: frame %d sent (%d bytes)." % (_state["frames"], len(png)))
        elif status in (404, 410):
            _state["running"] = False
            unreal.log_warning("Her-Me preview: the pairing code is not active. Start a new preview in the studio.")
        else:
            unreal.log_warning("Her-Me preview: upload failed (%s) %s" % (status, message))
        _state["uploading"] = False
    try:
        os.remove(path)
    except OSError:
        pass


def _tick(_delta_seconds):
    with _lock:
        if not _state["running"]:
            handle = _state["handle"]
            _state["handle"] = None
            if handle is not None:
                unreal.unregister_slate_post_tick_callback(handle)
            return
        now = time.monotonic()
        if _state["requested_at"] is not None:
            if now - _state["requested_at"] < SCREENSHOT_WAIT_SECONDS:
                return
            path = _newest_frame(_state["requested_at"])
            _state["requested_at"] = None
            if path is None:
                unreal.log_warning("Her-Me preview: no screenshot was written. Is a level viewport open?")
                _state["next_at"] = now + INTERVAL_SECONDS
                return
            if not _state["uploading"]:
                _state["uploading"] = True
                threading.Thread(target=_send_file, args=(path,), daemon=True).start()
            return
        if now < _state["next_at"]:
            return
        if not PAIRING_CODE.strip():
            unreal.log_warning("Her-Me preview: set PAIRING_CODE at the top of the script, then run it again.")
            _state["running"] = False
            return
        _state["next_at"] = now + INTERVAL_SECONDS
        _state["requested_at"] = now
        try:
            unreal.AutomationLibrary.take_high_res_screenshot(WIDTH, HEIGHT, PREFIX)
        except Exception as error:
            unreal.log_warning("Her-Me preview: screenshot request failed: %s" % error)
            _state["requested_at"] = None


def start():
    _state["running"] = True
    _state["next_at"] = 0.0
    _state["requested_at"] = None
    if _state["handle"] is None:
        _state["handle"] = unreal.register_slate_post_tick_callback(_tick)


def stop():
    _state["running"] = False


if not PAIRING_CODE.strip():
    unreal.log_warning("Her-Me preview: edit PAIRING_CODE at the top of this file, then run it again.")
else:
    start()
