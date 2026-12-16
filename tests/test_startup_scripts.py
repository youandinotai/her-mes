#!/usr/bin/env python3
"""Focused, side-effect-free checks for the Windows studio recovery scripts.

The only processes started by the watchdog test are temporary Node children
whose script exits by itself. The boot script's -Once mode cleans up only those
children. No scheduled task is registered by this suite.
"""

import ast
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import types
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parents[1]
BOOT = ROOT / "scripts" / "studio-boot.ps1"
STARTUP = ROOT / "scripts" / "studio-startup.ps1"
AUTOLOGON = ROOT / "scripts" / "studio-autologon.ps1"
ENV_EXAMPLE = ROOT / ".env.example"
ENV_LOADER = ROOT / "scripts" / "studio-env.ps1"
ENV_IMPORTER = ROOT / "scripts" / "import-local-env.ps1"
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

    def run_boot(self, *args, env=None, timeout=35, with_node=False, auto_port=True):
        self.require_scripts()
        child_env = os.environ.copy()
        for name in (
            "PORT", "STUDIO_PORT", "STUDIO_NODE_URL", "OMNIROUTE_URL",
            "OLLAMA_URL", "HOSTNAME", "HM_HOST", "STUDIO_HOST",
        ):
            child_env.pop(name, None)
        child_env["LOCALAPPDATA"] = str(self.state)
        child_env["HM_STUDIO_STATE_DIR"] = str(self.state / "HerMeStudio")
        child_env["HM_FAKE_EXIT_MS"] = "800"
        child_env.update(env or {})
        args = list(args)
        if auto_port and "-Port" not in args:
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

    def run_powershell(self, *args, timeout=20):
        self.assertIsNotNone(POWERSHELL, "Windows PowerShell is required")
        return subprocess.run(
            [
                POWERSHELL,
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                *map(str, args),
            ],
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    @staticmethod
    def free_port():
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            return sock.getsockname()[1]

    @staticmethod
    def parse_env(path):
        values = {}
        for raw in path.read_text(encoding="utf-8-sig").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            name, separator, value = line.partition("=")
            if not separator:
                raise AssertionError("env fixture contains a line without an equals sign")
            values[name.strip()] = value.strip()
        return values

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

    def test_env_example_has_only_placeholders_and_literal_loopback_defaults(self):
        self.assertTrue(ENV_EXAMPLE.is_file(), ".env.example is missing")
        text = ENV_EXAMPLE.read_text(encoding="utf-8-sig")
        values = self.parse_env(ENV_EXAMPLE)
        expected = {
            "PORT": "3101",
            "STUDIO_PORT": "4311",
            "STUDIO_NODE_URL": "http://127.0.0.1:4311",
            "OMNIROUTE_URL": "http://127.0.0.1:20128",
            "OLLAMA_URL": "http://127.0.0.1:11434",
            "HOSTNAME": "127.0.0.1",
        }
        secret_names = {"OMNIROUTE_API_KEY", "HM_ADMIN_KEY", "STUDIO_TOKEN"}
        self.assertEqual(set(values), set(expected) | secret_names)
        for name, expected_value in expected.items():
            self.assertEqual(values[name], expected_value, name)
        for name in secret_names:
            value = values[name]
            self.assertTrue(
                value == "" or (value.startswith("<") and value.endswith(">")),
                f"{name} must be an empty or angle-bracket placeholder",
            )
        lowered = text.lower()
        for forbidden in ("localhost", "t5500", "192.168."):
            self.assertNotIn(forbidden, lowered)

    def test_python_service_defaults_are_private_and_literal(self):
        tree = ast.parse((ROOT / "studio_node" / "server.py").read_text(encoding="utf-8"))
        assignments = [
            node for node in tree.body
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id in {"HOST", "PORT", "OLLAMA"} for target in node.targets)
        ]
        self.assertEqual(len(assignments), 3)
        module = ast.fix_missing_locations(ast.Module(body=assignments, type_ignores=[]))
        namespace = {"os": types.SimpleNamespace(environ={})}
        exec(compile(module, "studio_node/server.py", "exec"), namespace)
        self.assertEqual(namespace["HOST"], "127.0.0.1")
        self.assertEqual(namespace["PORT"], 4311)
        self.assertEqual(namespace["OLLAMA"], "http://127.0.0.1:11434")

    def test_env_loader_parses_simple_values_and_rejects_invalid_names(self):
        self.assertTrue(ENV_LOADER.is_file(), "studio-env.ps1 is missing")
        source = self.base / "valid.env"
        source.write_text(
            "# comment only\n\nPORT=3101\nOMNIROUTE_URL=http://127.0.0.1:20128\nVALUE_WITH_EQUALS=left=right\n",
            encoding="utf-8",
        )
        harness = self.base / "read-env-harness.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
. $args[0]
$values = Read-HerMeEnv -Path $args[1]
[pscustomobject]@{
  Count = $values.Count
  Port = $values['PORT']
  OmniRoute = $values['OMNIROUTE_URL']
  Equals = $values['VALUE_WITH_EQUALS']
} | ConvertTo-Json -Compress
""".strip() + "\n",
            encoding="utf-8",
        )
        result = self.run_powershell("-File", harness, ENV_LOADER, source)
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(
            json.loads(result.stdout),
            {
                "Count": 3,
                "Port": "3101",
                "OmniRoute": "http://127.0.0.1:20128",
                "Equals": "left=right",
            },
        )

        invalid = self.base / "invalid.env"
        invalid.write_text("VALID_NAME=ok\nINVALID-NAME=synthetic-value-never-print\n", encoding="utf-8")
        silent_harness = self.base / "invalid-env-harness.ps1"
        silent_harness.write_text(
            "$ErrorActionPreference = 'Stop'\n. $args[0]\nRead-HerMeEnv -Path $args[1] | Out-Null\n",
            encoding="utf-8",
        )
        result = self.run_powershell("-File", silent_harness, ENV_LOADER, invalid)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Invalid environment variable name", result.stderr + result.stdout)
        self.assertFalse(
            "synthetic-value-never-print" in result.stderr + result.stdout,
            "the loader error disclosed an environment value",
        )

    def test_importer_filters_sources_generates_secrets_and_sets_owner_only_acls(self):
        self.assertTrue(ENV_IMPORTER.is_file(), "import-local-env.ps1 is missing")
        source = self.base / "owner-source.env"
        source.write_text(
            "OMNIROUTE_API_KEY=synthetic-omniroute-key\n"
            "OPENAI_API_KEY=synthetic-cloud-key\n"
            "NEGATIVE_PROMPT=synthetic-private-prompt\n"
            "HM_ADMIN_KEY=synthetic-source-admin-key\n"
            "STUDIO_TOKEN=synthetic-source-studio-token\n"
            "PORT=3999\n",
            encoding="utf-8",
        )
        original_source = source.read_bytes()
        destination = self.base / "protected" / "nested" / "studio.env"
        result = self.run_powershell(
            "-File", ENV_IMPORTER,
            "-SourcePath", source,
            "-DestinationPath", destination,
        )
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(source.read_bytes(), original_source, "the source file was changed")
        self.assertEqual(result.stdout.strip(), "", "the importer emitted output")
        self.assertEqual(result.stderr.strip(), "", "the importer emitted errors")

        values = self.parse_env(destination)
        expected_defaults = {
            "PORT": "3101",
            "STUDIO_PORT": "4311",
            "STUDIO_NODE_URL": "http://127.0.0.1:4311",
            "OMNIROUTE_URL": "http://127.0.0.1:20128",
            "OLLAMA_URL": "http://127.0.0.1:11434",
            "HOSTNAME": "127.0.0.1",
        }
        for name, expected_value in expected_defaults.items():
            self.assertEqual(values[name], expected_value, name)
        self.assertEqual(values["OMNIROUTE_API_KEY"], "synthetic-omniroute-key")
        self.assertNotIn("OPENAI_API_KEY", values)
        self.assertNotIn("NEGATIVE_PROMPT", values)
        self.assertNotEqual(values["HM_ADMIN_KEY"], "synthetic-source-admin-key")
        self.assertNotEqual(values["STUDIO_TOKEN"], "synthetic-source-studio-token")
        self.assertNotEqual(values["HM_ADMIN_KEY"], values["STUDIO_TOKEN"])
        for name in ("HM_ADMIN_KEY", "STUDIO_TOKEN"):
            self.assertGreaterEqual(len(values[name]), 32, f"{name} was not generated with enough entropy")
        output = result.stdout + result.stderr
        for value in values.values():
            self.assertFalse(value and value in output, "the importer emitted an environment value")

        acl_harness = self.base / "acl-harness.ps1"
        acl_harness.write_text(
            """
$ErrorActionPreference = 'Stop'
$directory = (New-Object IO.DirectoryInfo($args[0])).GetAccessControl()
$file = (New-Object IO.FileInfo($args[1])).GetAccessControl()
[pscustomobject]@{
  Current = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  DirectoryProtected = $directory.AreAccessRulesProtected
  DirectoryIdentities = @($directory.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value })
  FileProtected = $file.AreAccessRulesProtected
  FileIdentities = @($file.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value })
} | ConvertTo-Json -Compress
""".strip() + "\n",
            encoding="utf-8",
        )
        acl_result = self.run_powershell("-File", acl_harness, destination.parent, destination)
        self.assertEqual(acl_result.returncode, 0, acl_result.stderr + acl_result.stdout)
        acl = json.loads(acl_result.stdout)
        self.assertTrue(acl["DirectoryProtected"])
        self.assertTrue(acl["FileProtected"])
        for key in ("DirectoryIdentities", "FileIdentities"):
            identities = acl[key] if isinstance(acl[key], list) else [acl[key]]
            self.assertEqual(identities, [acl["Current"]], f"{key} grants access beyond the owner")

    def set_weak_file_acl(self, destination):
        harness = self.base / "weak-file-acl.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
$file = New-Object IO.FileInfo($args[0])
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
$everyone = New-Object Security.Principal.SecurityIdentifier('S-1-1-0')
$acl = New-Object Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$acl.SetOwner($owner)
$ownerRule = New-Object Security.AccessControl.FileSystemAccessRule(
  $owner,
  [Security.AccessControl.FileSystemRights]::FullControl,
  [Security.AccessControl.AccessControlType]::Allow
)
$everyoneRule = New-Object Security.AccessControl.FileSystemAccessRule(
  $everyone,
  [Security.AccessControl.FileSystemRights]::ReadAndExecute,
  [Security.AccessControl.AccessControlType]::Allow
)
$acl.AddAccessRule($ownerRule)
$acl.AddAccessRule($everyoneRule)
$file.SetAccessControl($acl)
""".strip() + "\n",
            encoding="utf-8",
        )
        result = self.run_powershell("-File", harness, destination)
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)

    def read_file_acl(self, destination):
        harness = self.base / "file-acl-inspector.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
$file = (New-Object IO.FileInfo($args[0])).GetAccessControl()
[pscustomobject]@{
  Current = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  Protected = $file.AreAccessRulesProtected
  Identities = @($file.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value })
} | ConvertTo-Json -Compress
""".strip() + "\n",
            encoding="utf-8",
        )
        result = self.run_powershell("-File", harness, destination)
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        return json.loads(result.stdout)

    def test_existing_destination_is_owner_only_before_secret_replacement(self):
        source = self.base / "replacement-source.env"
        source.write_text("OMNIROUTE_API_KEY=synthetic-new-api-key\n", encoding="utf-8")
        destination = self.base / "existing" / "studio.env"
        destination.parent.mkdir()
        original = (
            "OMNIROUTE_API_KEY=synthetic-old-api-key\n"
            "HM_ADMIN_KEY=synthetic-old-admin-key\n"
            "STUDIO_TOKEN=synthetic-old-studio-token\n"
        )
        destination.write_text(original, encoding="utf-8")
        self.set_weak_file_acl(destination)
        harness = self.base / "locked-destination-harness.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
. $args[0]
$stream = [IO.File]::Open($args[2], [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
  Import-HerMeEnv -SourcePath $args[1] -DestinationPath $args[2]
} finally {
  $stream.Dispose()
}
""".strip() + "\n",
            encoding="utf-8",
        )

        result = self.run_powershell("-File", harness, ENV_IMPORTER, source, destination)
        acl = self.read_file_acl(destination)

        self.assertNotEqual(result.returncode, 0, "the file lock should reject the write")
        self.assertEqual(destination.read_text(encoding="utf-8"), original)
        self.assertTrue(acl["Protected"])
        identities = acl["Identities"] if isinstance(acl["Identities"], list) else [acl["Identities"]]
        self.assertEqual(
            identities,
            [acl["Current"]],
            "the destination was not owner-only before the secret write was attempted",
        )

    def test_acl_failure_cannot_expose_new_secrets_under_old_acl(self):
        source = self.base / "acl-failure-source.env"
        source.write_text("OMNIROUTE_API_KEY=synthetic-new-api-key\n", encoding="utf-8")
        destination = self.base / "acl-failure" / "studio.env"
        destination.parent.mkdir()
        original = (
            "OMNIROUTE_API_KEY=synthetic-old-api-key\n"
            "HM_ADMIN_KEY=synthetic-old-admin-key\n"
            "STUDIO_TOKEN=synthetic-old-studio-token\n"
        )
        destination.write_text(original, encoding="utf-8")
        self.set_weak_file_acl(destination)
        harness = self.base / "acl-failure-harness.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
. $args[0]
function Set-HerMeDestinationFileAcl {
  param($Path, $Acl)
  throw 'Synthetic destination ACL failure.'
}
Import-HerMeEnv -SourcePath $args[1] -DestinationPath $args[2]
""".strip() + "\n",
            encoding="utf-8",
        )

        result = self.run_powershell("-File", harness, ENV_IMPORTER, source, destination)
        acl = self.read_file_acl(destination)

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Synthetic destination ACL failure", result.stderr + result.stdout)
        self.assertEqual(destination.read_text(encoding="utf-8"), original)
        self.assertNotIn("synthetic-new-api-key", destination.read_text(encoding="utf-8"))
        identities = acl["Identities"] if isinstance(acl["Identities"], list) else [acl["Identities"]]
        self.assertIn("S-1-1-0", identities, "the weaker ACL fixture was not preserved")

    def test_import_is_source_independent_and_preserves_generated_secrets(self):
        self.assertTrue(ENV_IMPORTER.is_file(), "import-local-env.ps1 is missing")
        source = self.base / "movable-source.env"
        source.write_text("OMNIROUTE_API_KEY=synthetic-movable-key\n", encoding="utf-8")
        destination = self.base / "independent" / "studio.env"
        first = self.run_powershell(
            "-File", ENV_IMPORTER,
            "-SourcePath", source,
            "-DestinationPath", destination,
        )
        self.assertEqual(first.returncode, 0, first.stderr + first.stdout)
        before = self.parse_env(destination)
        renamed = self.base / "renamed-source.env"
        source.rename(renamed)

        harness = self.base / "source-independent-harness.ps1"
        harness.write_text(
            """
$ErrorActionPreference = 'Stop'
. $args[0]
$values = Read-HerMeEnv -Path $args[1]
[pscustomobject]@{
  Port = $values['PORT']
  HasOmniRoute = [bool]$values['OMNIROUTE_API_KEY']
  HasAdmin = [bool]$values['HM_ADMIN_KEY']
  HasStudioToken = [bool]$values['STUDIO_TOKEN']
} | ConvertTo-Json -Compress
""".strip() + "\n",
            encoding="utf-8",
        )
        loaded = self.run_powershell("-File", harness, ENV_LOADER, destination)
        self.assertEqual(loaded.returncode, 0, loaded.stderr + loaded.stdout)
        self.assertEqual(
            json.loads(loaded.stdout),
            {"Port": "3101", "HasOmniRoute": True, "HasAdmin": True, "HasStudioToken": True},
        )
        for name in ("OMNIROUTE_API_KEY", "HM_ADMIN_KEY", "STUDIO_TOKEN"):
            self.assertFalse(before[name] in loaded.stdout + loaded.stderr, "a secret was printed")

        renamed_bytes = renamed.read_bytes()
        second = self.run_powershell(
            "-File", ENV_IMPORTER,
            "-SourcePath", renamed,
            "-DestinationPath", destination,
        )
        self.assertEqual(second.returncode, 0, second.stderr + second.stdout)
        after = self.parse_env(destination)
        self.assertEqual(after["HM_ADMIN_KEY"], before["HM_ADMIN_KEY"])
        self.assertEqual(after["STUDIO_TOKEN"], before["STUDIO_TOKEN"])
        self.assertEqual(renamed.read_bytes(), renamed_bytes)

    def test_boot_defaults_and_process_environment_precedence(self):
        default_result = self.run_boot("-DryRun", auto_port=False)
        self.assertEqual(default_result.returncode, 0, default_result.stderr + default_result.stdout)
        default_state = self.state_json()
        self.assertGreaterEqual(default_state["port"], 3101)
        self.assertLess(default_state["port"], 3201)
        self.assertEqual(default_state["studioNodePort"], 4311)
        self.assertEqual(default_state["studioNodeUrl"], "http://127.0.0.1:4311")
        self.assertTrue(default_state["url"].startswith("http://127.0.0.1:"))

        runtime_dir = self.state / "HerMeStudio"
        runtime_dir.mkdir(parents=True, exist_ok=True)
        file_port, process_port, file_studio_port, process_studio_port = (
            self.free_port(), self.free_port(), self.free_port(), self.free_port()
        )
        (runtime_dir / "studio.env").write_text(
            f"PORT={file_port}\n"
            f"STUDIO_PORT={file_studio_port}\n"
            "OMNIROUTE_API_KEY=synthetic-boot-secret-never-print\n",
            encoding="utf-8",
        )
        file_result = self.run_boot("-DryRun", auto_port=False)
        self.assertEqual(file_result.returncode, 0, file_result.stderr + file_result.stdout)
        file_state = self.state_json()
        self.assertEqual(file_state["port"], file_port)
        self.assertEqual(file_state["studioNodePort"], file_studio_port)

        process_result = self.run_boot(
            "-DryRun",
            auto_port=False,
            env={"PORT": str(process_port), "STUDIO_PORT": str(process_studio_port)},
        )
        self.assertEqual(process_result.returncode, 0, process_result.stderr + process_result.stdout)
        process_state = self.state_json()
        self.assertEqual(process_state["port"], process_port)
        self.assertEqual(process_state["studioNodePort"], process_studio_port)
        combined_output = (
            default_result.stdout + default_result.stderr
            + file_result.stdout + file_result.stderr
            + process_result.stdout + process_result.stderr
            + self.boot_log()
        )
        self.assertFalse(
            "synthetic-boot-secret-never-print" in combined_output,
            "boot disclosed a runtime environment value",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
