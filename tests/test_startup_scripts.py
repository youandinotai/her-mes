#!/usr/bin/env python3
"""Focused, side-effect-free checks for the Windows studio recovery scripts.

The only processes started by the watchdog test are temporary Node children
whose script exits by itself. The boot script's -Once mode cleans up only those
children. No scheduled task is registered by this suite.
"""

import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parents[1]
BOOT = ROOT / "scripts" / "studio-boot.ps1"
STARTUP = ROOT / "scripts" / "studio-startup.ps1"
AUTOLOGON = ROOT / "scripts" / "studio-autologon.ps1"
POWERSHELL = shutil.which("powershell.exe") or shutil.which("powershell")


class FakeApiHandler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802 - stdlib handler API
        self.server.requests.append(self.path)
        if self.path == "/api/studio/health":
            status = self.server.health_status
            body = getattr(self.server, "health_body", None) or (
                b'{"ok":false,"code":"AGE_GATE"}'
                if status == 401
                else b'{"node":{"up":false},"jobs":[],"settings":{}}'
                if status == 200
                else b'{"ok":false,"code":"NOT_THIS_APP"}'
            )
        else:
            status, body = 404, b"not found"
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


class FakeNodeHandler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802 - stdlib handler API
        if self.path != "/health":
            self.send_response(404)
            self.end_headers()
            return
        body = self.server.health_body
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


class StartupScriptTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="herme-startup-test-")
        self.base = Path(self.temp.name)
        self.state = self.base / "state"
        self.fixture = self.base / "fixture"
        self.make_fixture(self.fixture)
        self.servers = []
        self.server_threads = []

    def tearDown(self):
        for server in self.servers:
            server.shutdown()
            server.server_close()
        self.temp.cleanup()

    def require_scripts(self):
        self.assertTrue(BOOT.is_file(), "studio-boot.ps1 is missing")
        self.assertTrue(STARTUP.is_file(), "studio-startup.ps1 is missing")
        self.assertTrue(AUTOLOGON.is_file(), "studio-autologon.ps1 is missing")
        self.assertIsNotNone(POWERSHELL, "Windows PowerShell is required")

    @staticmethod
    def make_fixture(root):
        (root / "app" / "server").mkdir(parents=True)
        (root / "app" / "node_modules").mkdir()
        (root / "studio_node").mkdir()
        (root / "studio_node" / "server.py").write_text("# test placeholder\n", encoding="utf-8")
        (root / "app" / "server" / "index.mjs").write_text(
            """
import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.env.PORT || 3000);
const restartMarker = process.env.HM_FAKE_RESTART_MARKER;
const unhealthyRestart = Boolean(restartMarker && fs.existsSync(restartMarker));
if (restartMarker && !unhealthyRestart) fs.writeFileSync(restartMarker, 'initial process started');
const server = http.createServer((req, res) => {
  if (req.url === '/api/studio/health') {
    res.writeHead(unhealthyRestart ? 500 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(unhealthyRestart
      ? { ok: false, code: 'UNHEALTHY_RESTART' }
      : { ok: false, code: 'AGE_GATE' }));
  } else if (req.url === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, minAge: 21 }));
  } else {
    res.writeHead(404); res.end();
  }
});
server.listen(port, '127.0.0.1');
setTimeout(() => process.exit(0), Number(process.env.HM_FAKE_EXIT_MS || 800));
""".strip()
            + "\n",
            encoding="utf-8",
        )

    def run_boot(self, *args, env=None, timeout=35, with_node=False):
        self.require_scripts()
        child_env = os.environ.copy()
        child_env["LOCALAPPDATA"] = str(self.state)
        child_env["HM_STUDIO_STATE_DIR"] = str(self.state / "HerMeStudio")
        child_env["HM_FAKE_EXIT_MS"] = "800"
        child_env.update(env or {})
        args = list(args)
        if "-Port" not in args:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                args.extend(["-Port", str(sock.getsockname()[1])])
        command = [
            POWERSHELL,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(BOOT),
            "-RepoRoot",
            str(self.fixture),
            "-NoBrowser",
            *( [] if with_node else ["-NoStudioNode"] ),
            "-Quiet",
            *map(str, args),
        ]
        return subprocess.run(command, env=child_env, capture_output=True, text=True, timeout=timeout)

    def start_fake_api(self, health_status):
        server = ThreadingHTTPServer(("127.0.0.1", 0), FakeApiHandler)
        server.health_status = health_status
        server.requests = []
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.servers.append(server)
        self.server_threads.append(thread)
        return server

    def start_fake_node(self, body):
        server = ThreadingHTTPServer(("127.0.0.1", 0), FakeNodeHandler)
        server.health_body = body
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.servers.append(server)
        self.server_threads.append(thread)
        return server

    def state_json(self):
        return json.loads((self.state / "HerMeStudio" / "state.json").read_text(encoding="utf-8-sig"))

    def boot_log(self):
        return (self.state / "HerMeStudio" / "boot.log").read_text(encoding="utf-8-sig")

    def test_scripts_have_real_health_and_passwordless_contracts(self):
        self.require_scripts()
        boot = BOOT.read_text(encoding="utf-8")
        startup = STARTUP.read_text(encoding="utf-8")
        autologon = AUTOLOGON.read_text(encoding="utf-8")
        self.assertIn("/api/studio/health", boot)
        self.assertIn("/health", boot)
        for flag in ("RepoRoot", "WithComfy", "WithPinokio", "WithFreebuff", "Once"):
            self.assertIn(flag, boot)
        self.assertIn("StartWhenAvailable", startup)
        self.assertIn("S4U", startup)
        self.assertNotIn("DefaultPassword", startup + boot)
        self.assertNotIn("WithAdultStudio", boot)
        self.assertIn("ExternalChildren", boot)
        self.assertIn("once cleanup stops owned optional", boot)
        self.assertNotIn("Set-ItemProperty", autologon)
        self.assertNotIn("Set-Content", autologon)
        package = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))
        self.assertNotIn("PORT=3001", package["scripts"]["dev:api"])
        self.assertTrue((ROOT / "app" / "scripts" / "dev-api.mjs").is_file())

    def test_startup_registration_passes_the_selected_studio_port(self):
        self.require_scripts()
        capture = self.base / "task-action.json"
        harness = self.base / "registration-harness.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
function New-ScheduledTaskAction {
  param([string]$Execute, [string]$Argument)
  [pscustomobject]@{ execute = $Execute; arguments = $Argument } |
    ConvertTo-Json | Set-Content -Path $env:HM_TASK_ACTION_CAPTURE -Encoding UTF8
  return [pscustomobject]@{ Execute = $Execute; Arguments = $Argument }
}
function New-ScheduledTaskSettingsSet {
  param([switch]$StartWhenAvailable, $MultipleInstances, $ExecutionTimeLimit, $RestartCount, $RestartInterval)
  return [pscustomobject]@{}
}
function New-ScheduledTaskPrincipal {
  param([string]$UserId, $LogonType, $RunLevel)
  return [pscustomobject]@{}
}
function New-ScheduledTaskTrigger {
  param([switch]$AtLogOn, [switch]$AtStartup, [string]$User)
  return [pscustomobject]@{}
}
function Register-ScheduledTask {
  param([string]$TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force, [string]$Description)
}
function Start-ScheduledTask { param([string]$TaskName) }
. $env:HM_STARTUP_SCRIPT -RepoRoot $env:HM_STARTUP_REPO -Port 3101 -StudioPort 4311 -NoBrowser -NoSupervise
""".strip()
            + "\n",
            encoding="utf-8",
        )
        env = os.environ.copy()
        env.update(
            HM_STARTUP_SCRIPT=str(STARTUP),
            HM_STARTUP_REPO=str(ROOT),
            HM_TASK_ACTION_CAPTURE=str(capture),
        )
        result = subprocess.run(
            [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(harness)],
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        action = json.loads(capture.read_text(encoding="utf-8-sig"))
        self.assertIn("-Port 3101 -StudioPort 4311", action["arguments"])

    def test_occupied_port_is_skipped_and_authenticated_health_is_reused(self):
        unrelated = self.start_fake_api(404)
        result = self.run_boot("-DryRun", "-Port", unrelated.server_address[1])
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(self.state_json()["port"], unrelated.server_address[1] + 1)
        self.assertIn("/api/studio/health", unrelated.requests)
        self.assertTrue(self.server_threads[0].is_alive(), "the unrelated port owner was stopped")

        gated = self.start_fake_api(401)
        result = self.run_boot("-DryRun", "-Port", gated.server_address[1])
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(self.state_json()["port"], gated.server_address[1])
        self.assertIn("/api/studio/health", gated.requests)

        result = self.run_boot(
            "-Once", "-Port", gated.server_address[1],
            "-WatchdogIntervalSeconds", "1", "-RestartDelaySeconds", "0",
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertIsNone(self.state_json()["apiPid"])
        self.assertTrue(self.server_threads[1].is_alive(), "a reused API was stopped")
        self.assertNotIn("api started", self.boot_log().lower())

        misleading = self.start_fake_api(401)
        misleading.health_body = b'{"ok":false,"code":"OTHER","error":"AGE_GATE"}'
        result = self.run_boot("-DryRun", "-Port", misleading.server_address[1])
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertNotEqual(self.state_json()["port"], misleading.server_address[1])

    def test_studio_node_health_requires_ok_and_service_identity(self):
        healthy = self.start_fake_node(b'{"ok":true,"service":"hermes-studio-node"}')
        result = self.run_boot(
            "-DryRun", "-StudioPort", healthy.server_address[1], with_node=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertIn("reusing healthy studio node", self.boot_log().lower())

        for body in (b'{"ok":false,"service":"hermes-studio-node"}', b'{"ok":true,"service":"unrelated"}'):
            unhealthy = self.start_fake_node(body)
            result = self.run_boot(
                "-DryRun", "-StudioPort", unhealthy.server_address[1], with_node=True,
            )
            self.assertNotEqual(result.returncode, 0, body.decode())
            self.assertIn("occupied", self.boot_log().lower())

    def test_occupied_unhealthy_node_port_fails_instead_of_reporting_success(self):
        occupied = self.start_fake_node(b'{"ok":false}')
        result = self.run_boot(
            "-Once", "-StudioPort", occupied.server_address[1],
            "-WatchdogIntervalSeconds", "1", "-RestartDelaySeconds", "0",
            with_node=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("studio node healthy again", self.boot_log().lower())

    def test_missing_optional_apps_are_nonfatal_and_dry_run_is_explicit(self):
        missing = self.base / "not-installed"
        result = self.run_boot(
            "-DryRun",
            "-WithComfy",
            "-WithPinokio",
            "-WithFreebuff",
            env={
                "HM_COMFY_ROOT": str(missing / "comfy"),
                "HM_PINOKIO_EXE": str(missing / "pinokio.exe"),
                "HM_FREEBUFF_EXE": str(missing / "freebuff.exe"),
            },
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        log = self.boot_log().lower()
        self.assertIn("comfy skipped", log)
        self.assertIn("pinokio skipped", log)
        self.assertIn("freebuff skipped", log)
        self.assertIn("dry plan", log)

    def test_failed_post_restart_health_is_not_reported_as_recovery(self):
        marker = self.base / "unhealthy-restart.marker"
        result = self.run_boot(
            "-Once", "-WatchdogIntervalSeconds", "1", "-RestartDelaySeconds", "0",
            env={"HM_FAKE_RESTART_MARKER": str(marker)}, timeout=30,
        )
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        log = self.boot_log().lower()
        self.assertIn("api exited", log)
        self.assertIn("boot failed", log)
        self.assertNotIn("api healthy again", log)

    def test_second_boot_does_not_overwrite_state_without_mutex_ownership(self):
        gated = self.start_fake_api(401)
        first_results = []
        first = threading.Thread(
            target=lambda: first_results.append(self.run_boot(
                "-Once", "-Port", gated.server_address[1],
                "-WatchdogIntervalSeconds", "5", "-RestartDelaySeconds", "0",
                timeout=20,
            )),
        )
        first.start()
        state_path = self.state / "HerMeStudio" / "state.json"
        deadline = time.time() + 10
        while not state_path.exists() and time.time() < deadline:
            time.sleep(0.1)
        self.assertTrue(state_path.exists(), "the first boot did not acquire the mutex and save state")
        sentinel = {"sentinel": "preserve-original-owner", "port": 45678}
        state_path.write_text(json.dumps(sentinel), encoding="utf-8")
        second = self.run_boot("-DryRun", timeout=15)
        self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
        self.assertEqual(self.state_json(), sentinel)
        self.assertIn("another boot is already running", self.boot_log().lower())
        first.join(timeout=20)
        self.assertFalse(first.is_alive(), "the first boot did not finish")
        self.assertEqual(first_results[0].returncode, 0, first_results[0].stdout + first_results[0].stderr)

    def test_once_watchdog_restarts_one_owned_child_with_bounded_backoff(self):
        result = self.run_boot(
            "-Once",
            "-WatchdogIntervalSeconds",
            "1",
            "-RestartDelaySeconds",
            "0",
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        log = self.boot_log().lower()
        self.assertIn("api exited", log)
        self.assertIn("api healthy again", log)
        self.assertIn("watchdog restart", log)
        self.assertIn("maxrestarts", BOOT.read_text(encoding="utf-8").lower())
        self.assertIn("restartdelayseconds", BOOT.read_text(encoding="utf-8").lower())


if __name__ == "__main__":
    unittest.main(verbosity=2)
