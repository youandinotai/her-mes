#!/usr/bin/env python3
"""Focused checks for the preview always-up watchdog and its installer.

Uses temporary fixtures and free loopback ports only. No scheduled task is
registered, and the real Startup folder is never touched (the installer test
passes a temporary -StartupFolderPath).
"""

import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / "scripts" / "studio-preview.ps1"
INSTALLER = ROOT / "scripts" / "studio-preview-startup.ps1"
POWERSHELL = shutil.which("powershell.exe") or shutil.which("powershell")

FAKE_SERVER = """
import http from 'node:http';
import fs from 'node:fs';
const port = Number(process.env.PORT || 3000);
const pidFile = process.env.HM_FAKE_PID_FILE;
if (pidFile) fs.writeFileSync(pidFile, String(process.pid));
const unhealthy = process.env.HM_FAKE_MODE === 'unhealthy';
const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(unhealthy ? 500 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(unhealthy ? { ok: false } : { ok: true, node: 'her-mes' }));
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  }
});
server.listen(port, '127.0.0.1');
"""


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def pid_alive(pid):
    result = subprocess.run(
        ["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"],
        capture_output=True, text=True, timeout=10,
    )
    return f'"{pid}"' in result.stdout


def kill_pid(pid):
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True, timeout=10)


class PreviewWatchdogTests(unittest.TestCase):
    def setUp(self):
        self.require_scripts()
        self.temp = tempfile.TemporaryDirectory(prefix="herme-preview-test-", ignore_cleanup_errors=True)
        self.base = Path(self.temp.name)
        self.fixture = self.base / "fixture"
        self.state = self.base / "state"
        (self.fixture / "app" / "server").mkdir(parents=True)
        (self.fixture / "app" / "node_modules").mkdir()
        (self.fixture / "app" / "dist").mkdir()
        (self.fixture / "app" / "dist" / "index.html").write_text("<html></html>", encoding="utf-8")
        (self.fixture / "app" / "server" / "index.mjs").write_text(FAKE_SERVER, encoding="utf-8")
        self.port = free_port()
        self.pid_file = self.base / "fake.pid"
        self.foreign = None
        self.foreign_node = None

    def tearDown(self):
        if self.foreign is not None:
            self.foreign.shutdown()
            self.foreign.server_close()
        if self.foreign_node is not None and self.foreign_node.poll() is None:
            self.foreign_node.kill()
            self.foreign_node.wait(timeout=5)
        if self.pid_file.is_file():
            try:
                pid = int(self.pid_file.read_text(encoding="utf-8").strip())
                kill_pid(pid)
                deadline = time.time() + 5
                while time.time() < deadline and pid_alive(pid):
                    time.sleep(0.1)
            except Exception:
                pass
        self.temp.cleanup()

    def require_scripts(self):
        self.assertTrue(PREVIEW.is_file(), "studio-preview.ps1 is missing")
        self.assertTrue(INSTALLER.is_file(), "studio-preview-startup.ps1 is missing")
        self.assertIsNotNone(POWERSHELL, "Windows PowerShell is required")

    def watchdog_env(self, extra=None):
        env = os.environ.copy()
        for name in ("PORT", "HM_HOST", "HM_FAKE_MODE", "HM_FAKE_PID_FILE", "HM_REUSE_LOOPBACK_EXECUTABLES"):
            env.pop(name, None)
        env["HM_STUDIO_STATE_DIR"] = str(self.state)
        env["HM_FAKE_PID_FILE"] = str(self.pid_file)
        env.update(extra or {})
        return env

    def run_watchdog(self, env_updates=None, timeout=40):
        command = [
            POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-File", str(PREVIEW),
            "-RepoRoot", str(self.fixture),
            "-Port", str(self.port),
            "-StartupTimeoutSeconds", "4",
            "-Once", "-Quiet",
        ]
        # Use files, not pipes: the detached server child may inherit pipe handles,
        # which would make capture_output block until that child exits.
        out_path = self.base / "watchdog.out.txt"
        err_path = self.base / "watchdog.err.txt"
        with open(out_path, "wb") as out, open(err_path, "wb") as err:
            result = subprocess.run(
                command, env=self.watchdog_env(env_updates), stdout=out, stderr=err, timeout=timeout,
            )
        result.stdout = out_path.read_text(encoding="utf-8", errors="replace")
        result.stderr = err_path.read_text(encoding="utf-8", errors="replace")
        return result

    def health(self):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health", timeout=2) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except Exception:
            return None, None

    def preview_log(self):
        path = self.state / "preview.log"
        return path.read_text(encoding="utf-8-sig") if path.is_file() else ""

    def test_starts_server_when_port_is_free(self):
        result = self.run_watchdog()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        status, body = self.health()
        self.assertEqual(status, 200)
        self.assertEqual(body, {"ok": True, "node": "her-mes"})
        state = json.loads((self.state / "preview-state.json").read_text(encoding="utf-8-sig"))
        self.assertEqual(state["status"], "restarted")
        self.assertEqual(state["url"], f"http://127.0.0.1:{self.port}")
        self.assertIn("server healthy", self.preview_log())

    def test_leaves_healthy_server_running(self):
        first = self.run_watchdog()
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        pid = int(self.pid_file.read_text(encoding="utf-8").strip())
        second = self.run_watchdog()
        self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
        self.assertEqual(int(self.pid_file.read_text(encoding="utf-8").strip()), pid)
        self.assertTrue(pid_alive(pid))
        self.assertNotIn("stopping it for a restart", self.preview_log())
        self.assertIn("once check result=ok", self.preview_log())

    def test_restarts_unhealthy_owned_server(self):
        self.pid_file.unlink(missing_ok=True)
        env = self.watchdog_env({"HM_FAKE_MODE": "unhealthy", "PORT": str(self.port)})
        node = shutil.which("node")
        self.assertIsNotNone(node, "Node.js is required")
        child = subprocess.Popen(
            [node, str(self.fixture / "app" / "server" / "index.mjs")],
            cwd=self.fixture / "app", env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.time() + 10
            while time.time() < deadline and not self.pid_file.is_file():
                time.sleep(0.1)
            self.assertTrue(self.pid_file.is_file(), "fake unhealthy server did not start")
            old_pid = int(self.pid_file.read_text(encoding="utf-8").strip())
            result = self.run_watchdog({"HM_FAKE_MODE": "unhealthy"})
            self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
            log = self.preview_log()
            self.assertIn("is not healthy; stopping it for a restart", log)
            self.assertIn("server did not answer /api/health", log)
            self.assertFalse(pid_alive(old_pid), "unhealthy server process was not stopped")
            new_pid = int(self.pid_file.read_text(encoding="utf-8").strip())
            self.assertNotEqual(new_pid, old_pid)
        finally:
            if child.poll() is None:
                child.kill()
            # tearDown kills whatever fake server the pid file points at (the restarted one).

    def test_leaves_foreign_listener_untouched(self):
        hits = []

        class ForeignHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                hits.append(self.path)
                self.send_response(500)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):
                pass

        self.foreign = ThreadingHTTPServer(("127.0.0.1", self.port), ForeignHandler)
        threading.Thread(target=self.foreign.serve_forever, daemon=True).start()
        result = self.run_watchdog()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertGreaterEqual(len(hits), 1, "foreign listener was contacted and left alive")
        self.assertIn("held by another program", self.preview_log())
        self.assertNotIn("server starting", self.preview_log())
        self.assertFalse(self.pid_file.exists(), "watchdog must not start a second server")

    def test_leaves_node_server_from_another_checkout_untouched(self):
        foreign_root = self.base / "other-checkout"
        entry = foreign_root / "app" / "server" / "index.mjs"
        entry.parent.mkdir(parents=True)
        entry.write_text(FAKE_SERVER, encoding="utf-8")
        node = shutil.which("node")
        self.assertIsNotNone(node, "Node.js is required")
        self.foreign_node = subprocess.Popen(
            [node, str(entry)], cwd=foreign_root / "app",
            env=self.watchdog_env({"HM_FAKE_MODE": "unhealthy", "PORT": str(self.port)}),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

        deadline = time.time() + 10
        healthy_endpoint_ready = False
        while time.time() < deadline and self.foreign_node.poll() is None:
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health", timeout=0.25)
            except urllib.error.HTTPError as error:
                healthy_endpoint_ready = error.code == 500
            except Exception:
                pass
            if healthy_endpoint_ready:
                break
            time.sleep(0.1)
        self.assertTrue(healthy_endpoint_ready, "foreign Node server did not start")
        foreign_pid = int(self.pid_file.read_text(encoding="utf-8").strip())

        result = self.run_watchdog({"HM_FAKE_MODE": "unhealthy"})

        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertTrue(pid_alive(foreign_pid), "watchdog must not kill another checkout's Node server")
        self.assertIn(f"held by another program (pid={foreign_pid})", self.preview_log())
        self.assertNotIn("stopping it for a restart", self.preview_log())


class PreviewInstallerTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(PREVIEW.is_file(), "studio-preview.ps1 is missing")
        self.assertTrue(INSTALLER.is_file(), "studio-preview-startup.ps1 is missing")
        self.assertIsNotNone(POWERSHELL, "Windows PowerShell is required")
        self.temp = tempfile.TemporaryDirectory(prefix="herme-preview-install-test-")
        self.base = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def run_harness(self, harness_source, env_updates):
        harness = self.base / f"harness-{len(list(self.base.glob('harness-*')))}.ps1"
        harness.write_text(harness_source, encoding="utf-8")
        env = os.environ.copy()
        env.update(env_updates)
        return subprocess.run(
            [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(harness)],
            env=env, capture_output=True, text=True, timeout=30,
        )

    REGISTER_STUBS = """
$ErrorActionPreference = 'Stop'
$script:Captures = @()
$script:Started = @()
function New-ScheduledTaskAction { param([string]$Execute, [string]$Argument) return [pscustomobject]@{ Execute = $Execute; Arguments = $Argument } }
function New-ScheduledTaskSettingsSet { param([switch]$StartWhenAvailable, $MultipleInstances, $ExecutionTimeLimit, $RestartCount, $RestartInterval) return [pscustomobject]@{ StartWhenAvailable = [bool]$StartWhenAvailable; RestartCount = $RestartCount } }
function New-ScheduledTaskPrincipal { param([string]$UserId, $LogonType, $RunLevel) return [pscustomobject]@{ UserId = $UserId; LogonType = [string]$LogonType; RunLevel = [string]$RunLevel } }
function New-ScheduledTaskTrigger { param([switch]$AtLogOn, [switch]$AtStartup, [string]$User) return [pscustomobject]@{ Kind = if ($AtStartup) { 'Boot' } else { 'Logon' } } }
function Get-ScheduledTask { param([string]$TaskName, $ErrorAction) return $null }
function Unregister-ScheduledTask { param([string]$TaskName, [switch]$Confirm) }
function Start-ScheduledTask { param([string]$TaskName) $script:Started += $TaskName }
"""

    def test_tasks_are_separate_logon_and_boot_tasks(self):
        capture = self.base / "tasks.json"
        startup = self.base / "startup"
        install_dir = self.base / "install"
        harness = self.REGISTER_STUBS + """
function Register-ScheduledTask {
  param([string]$TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force, [string]$Description)
  $script:Captures += [pscustomobject]@{
    TaskName = $TaskName; Arguments = $Action.Arguments; Principal = $Principal
    Trigger = $Trigger.Kind; StartWhenAvailable = $Settings.StartWhenAvailable; RestartCount = $Settings.RestartCount
  }
}
. $env:HM_INSTALLER -RepoRoot $env:HM_REPO -Port 3101 -AtBoot -InstallDir $env:HM_INSTALL_DIR -StartupFolderPath $env:HM_STARTUP_DIR
[pscustomobject]@{ Tasks = $script:Captures; Started = $script:Started } | ConvertTo-Json -Depth 6 |
  Set-Content -Path $env:HM_CAPTURE -Encoding UTF8
"""
        result = self.run_harness(harness, {
            "HM_INSTALLER": str(INSTALLER), "HM_REPO": str(ROOT),
            "HM_STARTUP_DIR": str(startup), "HM_CAPTURE": str(capture),
            "HM_INSTALL_DIR": str(install_dir),
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        data = json.loads(capture.read_text(encoding="utf-8-sig"))
        tasks = {task["TaskName"]: task for task in data["Tasks"]}
        self.assertEqual(set(tasks), {"HerMe-Studio-Preview-Logon", "HerMe-Studio-Preview-Boot"})
        logon = tasks["HerMe-Studio-Preview-Logon"]
        boot = tasks["HerMe-Studio-Preview-Boot"]
        installed = install_dir / "studio-preview.ps1"
        self.assertTrue(installed.is_file(), "watchdog copy was not installed")
        self.assertEqual(installed.read_bytes(), PREVIEW.read_bytes())
        self.assertTrue((install_dir / "studio-env.ps1").is_file())
        self.assertEqual(
            (install_dir.parent / "preview-repo.txt").read_text(encoding="ascii").strip(), str(ROOT),
        )
        for task in (logon, boot):
            self.assertIn(f'-File "{installed}"', task["Arguments"])
            self.assertIn(f'-RepoRoot "{ROOT}"', task["Arguments"])
            self.assertNotIn(str(ROOT / "scripts" / "studio-preview.ps1"), task["Arguments"])
            self.assertIn("-Port 3101", task["Arguments"])
            self.assertTrue(task["StartWhenAvailable"])
            self.assertEqual(task["RestartCount"], 3)
        self.assertEqual(logon["Trigger"], "Logon")
        self.assertEqual(logon["Principal"]["LogonType"], "Interactive")
        self.assertEqual(logon["Principal"]["RunLevel"], "Limited")
        self.assertEqual(boot["Trigger"], "Boot")
        self.assertEqual(boot["Principal"]["LogonType"], "S4U")
        self.assertEqual(boot["Principal"]["RunLevel"], "Highest")
        self.assertIn("HerMe-Studio-Preview-Logon", data["Started"])
        self.assertFalse((startup / "HerMe Studio Preview.vbs").exists())

    def test_denied_registration_falls_back_to_startup_launcher(self):
        startup = self.base / "startup-fallback"
        install_dir = self.base / "install-fallback"
        harness = self.REGISTER_STUBS + """
function Register-ScheduledTask {
  param([string]$TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force, [string]$Description)
  throw 'Access is denied.'
}
. $env:HM_INSTALLER -RepoRoot $env:HM_REPO -Port 3101 -AtBoot -InstallDir $env:HM_INSTALL_DIR -StartupFolderPath $env:HM_STARTUP_DIR
"""
        result = self.run_harness(harness, {
            "HM_INSTALLER": str(INSTALLER), "HM_REPO": str(ROOT), "HM_STARTUP_DIR": str(startup),
            "HM_INSTALL_DIR": str(install_dir),
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        launcher = startup / "HerMe Studio Preview.vbs"
        self.assertTrue(launcher.is_file(), result.stdout + result.stderr)
        text = launcher.read_text(encoding="ascii")
        self.assertIn(str(install_dir / "studio-preview.ps1"), text)
        self.assertIn("-Port 3101", text)
        self.assertIn('CreateObject("WScript.Shell")', text)
        self.assertTrue((install_dir / "studio-preview.ps1").is_file())

    def test_clean_legacy_removes_only_stale_checkout_tasks(self):
        startup = self.base / "startup-legacy"
        install_dir = self.base / "install-legacy"
        capture = self.base / "legacy.json"
        harness = """
$ErrorActionPreference = 'Stop'
$script:Removed = @()
function Get-ScheduledTask {
  param([string]$TaskName, $ErrorAction)
  switch ($TaskName) {
    'HerMe-Studio-Boot' { return [pscustomobject]@{ Actions = @([pscustomobject]@{ Arguments = '-File "C:\\old\\stale\\checkout\\scripts\\studio-boot.ps1"' }) } }
    'HerMe-Studio-Logon' { return [pscustomobject]@{ Actions = @([pscustomobject]@{ Arguments = '-File "' + $env:HM_REPO + '\\scripts\\studio-boot.ps1"' }) } }
    'Her-Me Studio Boot' { return [pscustomobject]@{ Actions = @([pscustomobject]@{ Arguments = '-File "C:\\old\\dup\\scripts\\studio-boot.ps1"' }) } }
    default { return $null }
  }
}
function Unregister-ScheduledTask { param([string]$TaskName, [switch]$Confirm) $script:Removed += $TaskName }
. $env:HM_INSTALLER -RepoRoot $env:HM_REPO -Port 3101 -StartupFolder -CleanLegacyTasks -InstallDir $env:HM_INSTALL_DIR -StartupFolderPath $env:HM_STARTUP_DIR
$script:Removed | ConvertTo-Json | Set-Content -Path $env:HM_CAPTURE -Encoding UTF8
"""
        result = self.run_harness(harness, {
            "HM_INSTALLER": str(INSTALLER), "HM_REPO": str(ROOT),
            "HM_STARTUP_DIR": str(startup), "HM_INSTALL_DIR": str(install_dir), "HM_CAPTURE": str(capture),
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        removed = json.loads(capture.read_text(encoding="utf-8-sig"))
        self.assertEqual(sorted(removed), ["Her-Me Studio Boot", "HerMe-Studio-Boot"])
        self.assertTrue((startup / "HerMe Studio Preview.vbs").is_file())


if __name__ == "__main__":
    unittest.main(verbosity=2)
