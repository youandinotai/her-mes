import json
import os
from pathlib import Path
import subprocess

import pytest


ROOT = Path(__file__).resolve().parents[1]
CONFIGURE = ROOT / "scripts" / "configure-omniroute.ps1"
POLICY = ROOT / "scripts" / "tailscale-hermes-policy.hujson"
VERIFY = ROOT / "scripts" / "verify-private-deployment.ps1"
IMPORT = ROOT / "scripts" / "import-local-env.ps1"
POLICY_MODULE = ROOT / "scripts" / "private-deployment-policy.ps1"
TAILNET = "studio-4070ti.tail58b3ed.ts.net"


def run_powershell(
    script: Path,
    *args: str,
    env: dict[str, str] | None = None,
    remove_env: tuple[str, ...] = (),
) -> subprocess.CompletedProcess[str]:
    process_env = os.environ.copy()
    for name in remove_env:
        process_env.pop(name, None)
    if env:
        process_env.update(env)
    return subprocess.run(
        [
            "powershell",
            "-NoLogo",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(script),
            *args,
        ],
        cwd=ROOT,
        env=process_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        check=False,
    )


POWERSHELL_FUNCTION_HARNESS = r"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$scripts = $env:HM_TEST_SCRIPTS | ConvertFrom-Json
foreach ($scriptPath in $scripts) {
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile(
    [string]$scriptPath,
    [ref]$tokens,
    [ref]$errors
  )
  if ($errors.Count) { throw "PowerShell parser failed: $scriptPath" }
  $definitions = $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst]
  }, $true)
  foreach ($definition in $definitions) {
    . ([scriptblock]::Create($definition.Extent.Text))
  }
}
if ($env:HM_TEST_FIXTURE_JSON) {
  $fixture = $env:HM_TEST_FIXTURE_JSON | ConvertFrom-Json
}
& ([scriptblock]::Create($env:HM_TEST_INVOCATION))
"""


def run_function_harness(
    invocation: str,
    fixture: dict | None = None,
    scripts: list[Path] | None = None,
) -> subprocess.CompletedProcess[str]:
    process_env = os.environ.copy()
    process_env.update(
        {
            "HM_TEST_SCRIPTS": json.dumps(
                [str(path) for path in (scripts or [POLICY_MODULE])]
            ),
            "HM_TEST_FIXTURE_JSON": json.dumps(fixture or {}),
            "HM_TEST_INVOCATION": invocation,
        }
    )
    return subprocess.run(
        [
            "powershell",
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            POWERSHELL_FUNCTION_HARNESS,
        ],
        cwd=ROOT,
        env=process_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        check=False,
    )


def policy_result(invocation: str, fixture: dict | None = None) -> dict:
    result = run_function_harness(invocation, fixture)
    assert result.returncode == 0, result.stdout + result.stderr
    return json.loads(result.stdout)


def dry_run(*models: str) -> dict:
    result = run_powershell(CONFIGURE, "-DryRun", "-VerifiedLocalModels", ",".join(models))
    assert result.returncode == 0, result.stdout + result.stderr
    return json.loads(result.stdout)


def read_env(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            key, value = line.split("=", 1)
            values[key] = value
    return values


def test_dry_run_has_exact_loopback_provider_and_hosted_sfw_separation():
    payload = dry_run("studio-creative-writer:latest")

    local = payload["providers"]["local"]
    assert local == {
        "provider": "ollama-local",
        "name": "hermes-local-ollama",
        "credential": {"present": False},
        "providerSpecificData": {"baseUrl": "http://127.0.0.1:11434/v1"},
        "execution": "local",
        "allowedLanes": ["sfw", "nsfw"],
    }
    hosted = payload["providers"]["hosted"]
    assert hosted["provider"] == "cheaperinference"
    assert hosted["providerSpecificData"] == {
        "baseUrl": "https://api.cheaperinference.com/v1"
    }
    assert hosted["execution"] == "hosted"
    assert hosted["allowedLanes"] == ["sfw"]
    assert "value" not in hosted["credential"]
    assert payload["processEnvironment"] == {"HOSTNAME": "127.0.0.1"}
    assert payload["remoteMcp"] == {
        "enabled": False,
        "scopeValidation": "not_passed",
    }


def test_dry_run_combo_uses_supported_local_only_non_auto_settings():
    payload = dry_run("studio-creative-writer:latest", "studio-director:latest")

    combo = payload["combo"]
    assert combo["name"] == "hermes-local-nsfw"
    assert combo["strategy"] == "priority"
    assert combo["allowedProviders"] == ["ollama-local"]
    assert combo["routes"] is None
    assert combo["config"]["auto"] is None
    assert combo["config"]["candidatePool"] == []
    assert combo["config"]["handoffProviders"] == ["ollama-local"]
    assert combo["config"]["reasoningCheckpointProviders"] == ["ollama-local"]
    assert combo["universal_handoff"] == {
        "enabled": False,
        "providerAllowlist": ["ollama-local"],
    }
    assert "adultOnly" not in combo
    assert "global" not in combo
    assert "auto" not in combo
    assert "fallbackProviders" not in combo
    assert payload["globalSelection"] == "not_selected"
    assert [entry["model"] for entry in combo["models"]] == [
        "ollama-local/studio-creative-writer:latest",
        "ollama-local/studio-director:latest",
    ]
    assert {entry["providerId"] for entry in combo["models"]} == {"ollama-local"}


def test_hosted_or_uncensored_cloud_model_cannot_enter_adult_route():
    for model in (
        "cheaperinference/uncensored-writer",
        "openai/gpt-4o",
        "https://example.invalid/model",
        "cloud/uncensored-writer",
    ):
        result = run_powershell(
            CONFIGURE, "-DryRun", "-VerifiedLocalModels", model
        )
        assert result.returncode != 0
        assert "local" in (result.stdout + result.stderr).lower()


def test_importer_imports_exactly_two_provider_keys_and_preserves_local_secrets(tmp_path):
    source_values = {
        "OMNIROUTE_API_KEY": "source-omniroute-secret",
        "CHEAPER_INFERENCE_API_KEY": "source-cheaper-secret",
        "HM_ADMIN_KEY": "source-admin-must-not-win",
        "STUDIO_TOKEN": "source-token-must-not-win",
        "UNRELATED_SECRET": "source-unrelated-secret",
    }
    source = tmp_path / "source.env"
    source.write_text(
        "".join(f"{key}={value}\n" for key, value in source_values.items())
        + "invalid name with spaces=ignored\nthis-line-has-no-separator\n",
        encoding="utf-8",
    )
    destination = tmp_path / "studio.env"
    destination.write_text(
        "HM_ADMIN_KEY=existing-admin-secret\nSTUDIO_TOKEN=existing-studio-secret\n",
        encoding="utf-8",
    )

    result = run_powershell(
        IMPORT, "-SourcePath", str(source), "-DestinationPath", str(destination)
    )

    assert result.returncode == 0, result.stdout + result.stderr
    imported = read_env(destination)
    assert imported["OMNIROUTE_API_KEY"] == source_values["OMNIROUTE_API_KEY"]
    assert imported["CHEAPER_INFERENCE_API_KEY"] == source_values["CHEAPER_INFERENCE_API_KEY"]
    assert imported["HM_ADMIN_KEY"] == "existing-admin-secret"
    assert imported["STUDIO_TOKEN"] == "existing-studio-secret"
    assert "UNRELATED_SECRET" not in imported
    assert set(source_values).intersection(imported) == {
        "OMNIROUTE_API_KEY",
        "CHEAPER_INFERENCE_API_KEY",
        "HM_ADMIN_KEY",
        "STUDIO_TOKEN",
    }
    exposed = result.stdout + result.stderr
    for secret in [*source_values.values(), "existing-admin-secret", "existing-studio-secret"]:
        assert secret not in exposed


def unsafe_combo() -> dict:
    return {
        "id": "combo-1",
        "name": "hermes-local-nsfw",
        "strategy": "auto",
        "models": [
            {
                "providerId": "ollama-local",
                "model": "ollama-local/studio-creative-writer:latest",
            }
        ],
        "allowedProviders": ["cheaperinference"],
        "routes": {
            "chat": {
                "models": [
                    {
                        "providerId": "cheaperinference",
                        "model": "cheaperinference/hosted-writer",
                    }
                ]
            }
        },
        "config": {
            "auto": {"enabled": True},
            "handoffProviders": ["cheaperinference"],
            "fallbackProviders": ["cheaperinference"],
        },
        "universal_handoff": {
            "enabled": True,
            "providerAllowlist": ["cheaperinference"],
        },
    }


def test_combo_selection_rejects_explicit_error_payload(tmp_path: Path):
    command = tmp_path / "omniroute.bat"
    command.write_text(
        '@echo off\necho {"error":true,"active":null}\nexit /b 0\n',
        encoding="ascii",
    )
    command_literal = str(command).replace("'", "''")
    result = run_function_harness(
        f"$OmniRouteCommand = '{command_literal}'\n"
        "Get-OmniRouteComboSelection | ConvertTo-Json -Depth 5 -Compress",
        scripts=[VERIFY],
    )
    assert result.returncode == 0, result.stdout + result.stderr
    selection = json.loads(result.stdout)
    assert selection["observed"] is False
    assert selection["active"] is None
    assert selection["error"] == "invalid_combo_selection_json"


def test_combo_selection_scopes_runtime_cli_credentials_and_restores_unset_environment(tmp_path: Path):
    command = tmp_path / "omniroute.bat"
    key_capture = tmp_path / "key.txt"
    url_capture = tmp_path / "url.txt"
    command.write_text(
        "@echo off\n"
        f'if defined OMNIROUTE_API_KEY (echo %OMNIROUTE_API_KEY%>"{key_capture}") else (echo MISSING>"{key_capture}")\n'
        f'if defined OMNIROUTE_BASE_URL (echo %OMNIROUTE_BASE_URL%>"{url_capture}") else (echo MISSING>"{url_capture}")\n'
        'echo {"active":"hermes-local-nsfw"}\n'
        "exit /b 0\n",
        encoding="ascii",
    )
    command_literal = str(command).replace("'", "''")
    result = run_function_harness(
        "[Environment]::SetEnvironmentVariable('OMNIROUTE_API_KEY', $null)\n"
        "[Environment]::SetEnvironmentVariable('OMNIROUTE_BASE_URL', $null)\n"
        "$runtime = @{ OMNIROUTE_API_KEY = 'synthetic-cli-key'; OMNIROUTE_URL = 'http://127.0.0.1:20128' }\n"
        f"$OmniRouteCommand = '{command_literal}'\n"
        "$selection = Get-OmniRouteComboSelection\n"
        "[ordered]@{\n"
        "  selection = $selection\n"
        "  keyAfter = [Environment]::GetEnvironmentVariable('OMNIROUTE_API_KEY')\n"
        "  urlAfter = [Environment]::GetEnvironmentVariable('OMNIROUTE_BASE_URL')\n"
        "} | ConvertTo-Json -Depth 5 -Compress",
        scripts=[VERIFY],
    )

    assert result.returncode == 0, result.stdout + result.stderr
    payload = json.loads(result.stdout)
    assert payload["selection"]["observed"] is True
    assert payload["selection"]["active"] == "hermes-local-nsfw"
    assert key_capture.read_text(encoding="utf-8").strip() == "synthetic-cli-key"
    assert url_capture.read_text(encoding="utf-8").strip() == "http://127.0.0.1:20128"
    assert payload["keyAfter"] is None
    assert payload["urlAfter"] is None


def test_live_combo_remediation_replaces_a_preexisting_unsafe_combo():
    invocation = r"""
$script:existing = $fixture
$script:patchBody = $null
function Get-ComboState {
  return [ordered]@{ combos = @($script:existing); active = $null; error = $null }
}
function Invoke-OmniRouteRaw {
  param([string[]]$Arguments)
  $script:patchBody = $Arguments[-1]
  return ''
}
function Invoke-RestMethod {
  param($Uri, $Method, $Headers, $TimeoutSec)
  $updated = $script:patchBody | ConvertFrom-Json
  $updated | Add-Member -NotePropertyName id -NotePropertyValue 'combo-1'
  return $updated
}
$result = Set-HerMeAdultCombo -Models @(
  @{ providerId = 'ollama-local'; model = 'ollama-local/studio-creative-writer:latest' }
) -DisallowedProviderTokens @('cheaperinference', 'hosted-id')
[ordered]@{
  policy = $result.policy
  patch = ($script:patchBody | ConvertFrom-Json)
} | ConvertTo-Json -Depth 20 -Compress
"""
    result = run_function_harness(
        invocation,
        unsafe_combo(),
        scripts=[POLICY_MODULE, CONFIGURE],
    )
    assert result.returncode == 0, result.stdout + result.stderr
    payload = json.loads(result.stdout)
    patch = payload["patch"]
    assert patch["allowedProviders"] == ["ollama-local"]
    assert patch["routes"] is None
    assert patch["config"]["auto"] is None
    assert patch["config"]["candidatePool"] == []
    assert patch["config"]["handoffProviders"] == ["ollama-local"]
    assert patch["config"]["reasoningCheckpointProviders"] == ["ollama-local"]
    assert patch["universal_handoff"]["enabled"] is False
    assert patch["universalHandoff"] is None
    assert payload["policy"]["passed"] is True
    assert payload["policy"]["nonGlobal"] is True
    assert payload["policy"]["nonAuto"] is True
    assert payload["policy"]["hostedFallbackAbsent"] is True


def test_combo_policy_rejects_hosted_fallback_that_survives_refetch():
    combo = unsafe_combo()
    result = policy_result(
        "Test-AdultComboPolicy -Combo $fixture -ActiveCombo $null "
        "-ActiveSelectionObserved $true -DisallowedProviderTokens "
        "@('cheaperinference', 'hosted-id') | ConvertTo-Json -Depth 20 -Compress",
        combo,
    )
    assert result["passed"] is False
    assert result["nonAuto"] is False
    assert result["hostedFallbackAbsent"] is False
    assert result["localOnly"] is False


def valid_serve_config() -> dict:
    return {
        "TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}},
        "Web": {
            f"{TAILNET}:443": {
                "Handlers": {"/": {"Proxy": "http://127.0.0.1:3101"}}
            },
            f"{TAILNET}:8443": {
                "Handlers": {"/": {"Proxy": "http://127.0.0.1:20128"}}
            },
        },
        "AllowFunnel": {},
    }


def serve_policy(config: dict) -> dict:
    return policy_result(
        f"Test-TailscaleServePolicy -Config $fixture -TailnetName '{TAILNET}' "
        "| ConvertTo-Json -Depth 20 -Compress",
        config,
    )


def test_tailscale_exact_route_mappings_pass_only_for_the_two_expected_routes():
    result = serve_policy(valid_serve_config())
    assert result["passed"] is True
    assert len(result["routes"]) == 2


def test_tailscale_wrong_8443_association_fails_closed():
    config = valid_serve_config()
    config["Web"][f"{TAILNET}:8443"]["Handlers"]["/"]["Proxy"] = (
        "http://127.0.0.1:3101"
    )
    result = serve_policy(config)
    assert result["passed"] is False
    assert any("8443" in error for error in result["errors"])


def test_tailscale_extra_route_fails_closed():
    config = valid_serve_config()
    config["TCP"]["9443"] = {"HTTPS": True}
    config["Web"][f"{TAILNET}:9443"] = {
        "Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}
    }
    result = serve_policy(config)
    assert result["passed"] is False
    assert any("TCP" in error or "Web" in error for error in result["errors"])


@pytest.mark.parametrize(
    ("raw", "exit_code"),
    [("{}", 1), ("not-json", 0)],
)
def test_tailscale_cli_errors_and_invalid_json_never_look_disabled(raw, exit_code):
    result = policy_result(
        "ConvertFrom-TailscaleStatusResult -Raw $fixture.raw "
        "-ExitCode $fixture.exitCode | ConvertTo-Json -Depth 10 -Compress",
        {"raw": raw, "exitCode": exit_code},
    )
    assert result["passed"] is False
    assert result["config"] is None


def test_funnel_enabled_in_foreground_config_is_rejected():
    config = valid_serve_config()
    config["Foreground"] = {
        f"{TAILNET}:443": {"AllowFunnel": {f"{TAILNET}:443": True}}
    }
    result = policy_result(
        "Test-TailscaleFunnelPolicy -Config $fixture "
        "| ConvertTo-Json -Depth 20 -Compress",
        config,
    )
    assert result["passed"] is False
    assert result["enabledRoutes"]


def hermes_providers() -> dict:
    return {
        "activeProviderId": "original-sfw",
        "activeAdultProviderId": "local-adult",
        "providers": [
            {
                "id": "local-adult",
                "label": "Her-Me Local Adult",
                "baseUrl": "http://127.0.0.1:20128/v1",
                "model": "hermes-local-nsfw",
                "execution": "local",
                "allowedLanes": ["nsfw"],
                "activeAdult": True,
            },
            {
                "id": "hosted-sfw",
                "label": "Cheaper Inference SFW",
                "baseUrl": "https://api.cheaperinference.com/v1",
                "execution": "hosted",
                "allowedLanes": ["sfw"],
                "activeAdult": False,
            },
        ],
    }


def test_hermes_provider_policy_observes_execution_lanes_and_adult_selection():
    result = policy_result(
        "Test-HerMeProviderPolicy -ProviderPayload $fixture "
        "| ConvertTo-Json -Depth 20 -Compress",
        hermes_providers(),
    )
    assert result["passed"] is True
    assert result["hostedId"] == "hosted-sfw"
    assert result["hostedLanes"] == ["sfw"]
    assert result["hostedExecution"] == "hosted"
    assert result["hostedAdultSelected"] is False


@pytest.mark.parametrize("mutation", ["hosted_lanes", "hosted_execution", "hosted_adult"])
def test_hermes_provider_policy_rejects_hosted_adult_misconfiguration(mutation):
    payload = hermes_providers()
    if mutation == "hosted_lanes":
        payload["providers"][1]["allowedLanes"] = ["sfw", "nsfw"]
    elif mutation == "hosted_execution":
        payload["providers"][1]["execution"] = "local"
    else:
        payload["activeAdultProviderId"] = "hosted-sfw"
        payload["providers"][0]["activeAdult"] = False
        payload["providers"][1]["activeAdult"] = True
    result = policy_result(
        "Test-HerMeProviderPolicy -ProviderPayload $fixture "
        "| ConvertTo-Json -Depth 20 -Compress",
        payload,
    )
    assert result["passed"] is False


def test_hosted_adult_activation_must_fail_closed_without_selection_changes():
    result = policy_result(
        "Test-HerMeActivationPolicy -Status 400 -Code 'adult_local_only' "
        "-OriginalSfw 'original-sfw' -OriginalAdult 'local-adult' "
        "-FinalSfw 'original-sfw' -FinalAdult 'local-adult' "
        "-RestorationErrors @() | ConvertTo-Json -Depth 10 -Compress"
    )
    assert result["passed"] is True
    rejected = policy_result(
        "Test-HerMeActivationPolicy -Status 200 -Code $null "
        "-OriginalSfw 'original-sfw' -OriginalAdult 'local-adult' "
        "-FinalSfw 'original-sfw' -FinalAdult 'hosted-sfw' "
        "-RestorationErrors @() | ConvertTo-Json -Depth 10 -Compress"
    )
    assert rejected["passed"] is False


def test_unexpected_hosted_activation_is_rejected_and_original_adult_selection_restored():
    invocation = r"""
$script:current = [ordered]@{
  activeProviderId = $fixture.activeProviderId
  activeAdultProviderId = $fixture.activeAdultProviderId
  providers = $fixture.providers
}
$script:restoreCalls = @()
function Invoke-Http {
  param($Uri, $Method = 'GET', $Headers = $null, $Body = $null, $Cookies = $null, $TimeoutSeconds = 20)
  if ($Method -eq 'GET') {
    return [ordered]@{ status = 200; body = ($script:current | ConvertTo-Json -Depth 10 -Compress); headers = $null }
  }
  if ($Uri -like '*/hosted-sfw/activate') {
    $script:current.activeAdultProviderId = 'hosted-sfw'
    return [ordered]@{ status = 200; body = '{}'; headers = $null }
  }
  if ($Uri -like '*/local-adult/activate') {
    $script:restoreCalls += 'local-adult'
    $script:current.activeAdultProviderId = 'local-adult'
    return [ordered]@{ status = 200; body = '{}'; headers = $null }
  }
  throw "Unexpected mutation: $Uri"
}
$result = Test-HostedAdultActivation -InitialPayload $fixture -HostedId 'hosted-sfw' `
  -Cookies (New-Object Net.CookieContainer)
[ordered]@{ result = $result; restoreCalls = $script:restoreCalls } | ConvertTo-Json -Depth 10 -Compress
"""
    initial = hermes_providers()
    initial["activeProviderId"] = "hosted-sfw"
    result = run_function_harness(
        invocation,
        initial,
        scripts=[POLICY_MODULE, VERIFY],
    )
    assert result.returncode == 0, result.stdout + result.stderr
    payload = json.loads(result.stdout)
    assert payload["result"]["status"] == 200, payload
    assert payload["result"]["passed"] is False
    assert payload["result"]["selectionsPreserved"] is True
    assert payload["result"]["restorationErrors"] == []
    assert payload["restoreCalls"] == ["local-adult"]


@pytest.fixture(scope="module")
def policy() -> dict:
    return json.loads(POLICY.read_text(encoding="utf-8"))


def test_policy_has_only_owner_access_to_allowed_tls_ports(policy):
    assert policy["tagOwners"] == {"tag:hermes-server": ["autogroup:admin"]}
    assert policy["acls"] == [
        {
            "action": "accept",
            "src": ["youandinotai@github"],
            "dst": ["tag:hermes-server:443,8443"],
        }
    ]
    serialized = json.dumps(policy).lower()
    assert '"*"' not in serialized
    assert "funnel" not in serialized
    assert '"ssh"' not in serialized
    assert "root" not in serialized


def test_policy_checks_allowed_and_denied_ports(policy):
    checks = policy["tests"]
    assert checks == [
        {
            "src": "youandinotai@github",
            "accept": ["tag:hermes-server:443", "tag:hermes-server:8443"],
            "deny": [
                "tag:hermes-server:20128",
                "tag:hermes-server:3101",
                "tag:hermes-server:4311",
                "tag:hermes-server:11434",
                "tag:hermes-server:8080",
                "tag:hermes-server:8188",
            ],
        }
    ]


REDACTION_SECRET_NAMES = (
    "OMNIROUTE_API_KEY",
    "CHEAPER_INFERENCE_API_KEY",
    "HM_ADMIN_KEY",
    "STUDIO_TOKEN",
)


def assert_redacted_output(result: subprocess.CompletedProcess[str], secrets: dict[str, str]):
    assert result.returncode == 0, result.stdout + result.stderr
    output = result.stdout + result.stderr
    assert "<redacted>" in output
    for secret in secrets.values():
        assert secret not in output


def test_verifier_redaction_self_test_neutralizes_process_environment_secrets(tmp_path: Path):
    secrets = {
        "OMNIROUTE_API_KEY": "omniroute-redaction-secret",
        "CHEAPER_INFERENCE_API_KEY": "cheaper-redaction-secret",
        "HM_ADMIN_KEY": "admin-redaction-secret",
        "STUDIO_TOKEN": "studio-redaction-secret",
    }
    result = run_powershell(
        VERIFY,
        "-RedactionSelfTest",
        "-RuntimeEnvPath",
        str(tmp_path / "missing.env"),
        env=secrets,
        remove_env=REDACTION_SECRET_NAMES,
    )

    assert_redacted_output(result, secrets)


def test_verifier_redaction_self_test_neutralizes_file_only_secrets(tmp_path: Path):
    secrets = {
        "OMNIROUTE_API_KEY": "file-omniroute-redaction-secret",
        "CHEAPER_INFERENCE_API_KEY": "file-cheaper-redaction-secret",
        "HM_ADMIN_KEY": "file-admin-redaction-secret",
        "STUDIO_TOKEN": "file-studio-redaction-secret",
    }
    runtime = tmp_path / "studio.env"
    runtime.write_text("".join(f"{name}={value}\n" for name, value in secrets.items()), encoding="utf-8")

    result = run_powershell(
        VERIFY,
        "-RedactionSelfTest",
        "-RuntimeEnvPath",
        str(runtime),
        remove_env=REDACTION_SECRET_NAMES,
    )

    assert_redacted_output(result, secrets)


def test_verifier_redaction_self_test_requires_a_nonempty_secret(tmp_path: Path):
    runtime = tmp_path / "studio.env"
    runtime.write_text("".join(f"{name}=\n" for name in REDACTION_SECRET_NAMES), encoding="utf-8")

    result = run_powershell(
        VERIFY,
        "-RedactionSelfTest",
        "-RuntimeEnvPath",
        str(runtime),
        remove_env=REDACTION_SECRET_NAMES,
    )

    assert result.returncode != 0
    assert "non-empty secret" in (result.stdout + result.stderr).lower()
