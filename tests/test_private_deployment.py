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


def run_powershell(script: Path, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    process_env = os.environ.copy()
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


def test_dry_run_combo_is_adult_only_priority_and_never_global_or_auto():
    payload = dry_run("studio-creative-writer:latest", "studio-director:latest")

    combo = payload["combo"]
    assert combo["name"] == "hermes-local-nsfw"
    assert combo["strategy"] == "priority"
    assert combo["adultOnly"] is True
    assert combo["global"] is False
    assert combo["auto"] is False
    assert combo["fallbackProviders"] == []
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


def test_verifier_redaction_self_test_neutralizes_every_secret():
    secrets = {
        "OMNIROUTE_API_KEY": "omniroute-redaction-secret",
        "CHEAPER_INFERENCE_API_KEY": "cheaper-redaction-secret",
        "HM_ADMIN_KEY": "admin-redaction-secret",
        "STUDIO_TOKEN": "studio-redaction-secret",
    }
    result = run_powershell(VERIFY, "-RedactionSelfTest", env=secrets)

    assert result.returncode == 0, result.stdout + result.stderr
    output = result.stdout + result.stderr
    assert "<redacted>" in output
    for secret in secrets.values():
        assert secret not in output
