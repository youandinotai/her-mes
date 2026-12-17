# Provider authentication and lane configuration

This is the current operator guide for the personal, single-admin Mission
Control deployment. It replaces the earlier provider-sign-in investigation.
There is no verified browser-OAuth token handoff here: the supported deployment
uses owner-supplied API keys, local Ollama models, OmniRoute, and the server-side
owner-key flow.

## 1. Import secrets without displaying them

The launcher reads `%LOCALAPPDATA%\HerMeStudio\studio.env`, not the repository’s
`.env.example`. From the repository root:

```powershell
.\scripts\import-local-env.ps1 `
  -SourcePath 'C:\path\to\owner-supplied.env' `
  -DestinationPath "$env:LOCALAPPDATA\HerMeStudio\studio.env"
```

The importer reads exactly `OMNIROUTE_API_KEY` and `CHEAPER_INFERENCE_API_KEY`
and ignores every unrelated source value. It preserves existing non-empty
`HM_ADMIN_KEY` and `STUDIO_TOKEN` values or generates random replacements, and
applies an owner-only ACL. Do not echo the source or destination contents, paste
keys into chat, or commit either file.

## 2. Configure OmniRoute and Her-Me

Confirm the intended models are actually local with `ollama list`. Preview the
complete change first:

```powershell
.\scripts\configure-omniroute.ps1 -DryRun `
  -VerifiedLocalModels 'studio-creative-writer:latest','studio-prose:latest','robit/ornith-1.5-obliterated:9b'
```

The dry run prints non-secret policy JSON and makes no live change. After
reviewing it, the owner can apply the same configuration by omitting `-DryRun`:

```powershell
.\scripts\configure-omniroute.ps1 `
  -VerifiedLocalModels 'studio-creative-writer:latest','studio-prose:latest','robit/ornith-1.5-obliterated:9b'
```

The apply command mutates live configuration: it archives prior state, configures
and restarts only a recognized OmniRoute listener, verifies persistence, and
updates Her-Me’s provider records. It refuses hosted/cloud model IDs in the adult
combo. Do not run it against an unrecognized port owner.

The verified logical configuration is:

| Purpose | Name / route | Execution and lane |
|---|---|---|
| Local Ollama provider | `hermes-local-ollama` → `http://127.0.0.1:11434/v1` | Local |
| Hosted provider | `cheaper-inference-sfw` → `https://api.cheaperinference.com/v1` | Hosted, **SFW only** |
| Adult combo | `hermes-local-nsfw`, priority, three local members | **NSFW local only**, no hosted fallback |
| Her-Me adult provider | `Her-Me Local Adult` → `http://127.0.0.1:20128/v1`, model `hermes-local-nsfw` | Local, NSFW, adult-active |
| Her-Me hosted provider | `Cheaper Inference SFW`, model `gemini-2.5-flash` | Hosted, SFW, not adult-active |

OmniRoute binds to `127.0.0.1:20128`; unauthenticated `/v1/models` is refused.
The adult combo is not global/auto and uses advertised `ollama-local/<model>`
IDs. A real local combo execution returned HTTP 200 with a local runner observed.
Loopback alone is not proof of local execution: hosted endpoints remain hosted,
and hosted adult activation fails closed without discarding saved selections.

## 3. Lane and owner behavior

- The server enforces the 21+ gate. The guided creator offers **NSFW first, SFW
  second**, grouped genre/dynamics/vibe chips, and live provider/model states.
- Interactive NSFW writing and judging require the local adult route. Missing
  local configuration fails closed; `:cloud` models are not made local by an
  Ollama or OmniRoute loopback URL.
- Hosted providers, including Cheaper Inference, are SFW-only. Existing active
  SFW selection is preserved when an adult activation is rejected.
- Direct non-proxied loopback can have the intentional local owner context. A
  forwarded request does not receive implicit owner access, a wrong owner key is
  refused, and explicit owner-key unlock is required for remote owner features.
- Do not set `HM_ADMIN=1` for remote/Tailscale use. Use the owner key in the
  sign-in/unlock flow; never put it in a URL.
- Public provider payloads expose key presence, not key values. Public image
  prompts remain preset-only; owner access is required for custom prompts.
- Remote MCP remains disabled unless authentication, scope enforcement, and
  wrong-scope rejection all pass. An unauthenticated 401 alone does not prove
  that MCP is disabled.

## 4. Local model observations

These were sequential synthetic-text observations on the RTX 4070 Ti host, not
performance promises or concurrent-rendering evidence:

| Model / context | Latency | Eval tokens | Reported tokens/s | Model size/state |
|---|---:|---:|---:|---|
| `studio-creative-writer:latest`, default 131072 context | 17.976 s | 23 | 38.96 | 18 GB; 45%/55% CPU/GPU |
| `studio-creative-writer:latest`, 4096 context | 2.480 s | 23 | 157.34 | 2.6 GB; 100% GPU |
| `studio-prose:latest`, 4096 context | 6.098 s | 32 | 99.78 | 3.3 GB; 100% GPU |
| `robit/ornith-1.5-obliterated:9b`, 4096 context | 7.149 s | 32 | 71.44 | 5.6 GB; 100% GPU |

`studio-creative-writer:latest` is the small interactive primary. Larger or
offloaded candidates are not the interactive default. These measurements do not
establish narration speed, motion/render concurrency, or lag-free rendering.

## 5. Verification and remaining owner checks

```powershell
# Secret-redaction self-test only.
.\scripts\verify-private-deployment.ps1 -RedactionSelfTest

# Full live verifier; activates/restores providers and probes tailnet routes.
.\scripts\verify-private-deployment.ps1
```

The redaction self-test loads the protected runtime file without changing live
configuration and also considers process-environment secrets. At least one
nonempty `HM_ADMIN_KEY`, `OMNIROUTE_API_KEY`, `CHEAPER_INFERENCE_API_KEY`, or
`STUDIO_TOKEN` must be available; file-only and process-only configurations are
both valid. It reports only pass/fail status, never secret values.

Run the full verifier only when its provider mutations are authorized. After the
owner completes Tailscale ACL/tag/Serve setup, require the exact Serve routes,
8443 authentication, tailnet age gate, non-admin default/forwarded session,
wrong-key refusal, and explicit owner unlock to pass. Transport status 0 is a
failure, not evidence of privacy or success.

Tailscale administration/Serve, visible-UAC startup registration and direct
registered-task/session validation, Pinokio GUI observation, S24 Ultra phone
observation, and an actual reboot remain unperformed or unobserved. See
`docs/STUDIO-BOOT.md` for those owner steps. No hosted adult fallback or remote
MCP enablement is authorized by this guide.
