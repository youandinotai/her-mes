# Final review fix report

Status: **DONE_WITH_CONCERNS**. All seven actionable findings are implemented and covered by focused regressions. The concerns are the accepted deferrals and a pre-existing unrecognized listener on literal `127.0.0.1:3101`, which causes two default-port environment tests to fail without being touched.

Fix base: `706f90d22cafe075deacfcb2c44a598eafccaf46`.

## Commits

- Behavioral fixes and regressions: `d7981b8c708c6b4b9c361cf127e40f2530a85dd6` (`fix: close final deployment review findings`).
- Documentation alignment: `9f8cba073cfd84fba5e21d381d83fc9879018d5d` (`docs: align deployment verification behavior`).
- This evidence report is committed separately; its SHA is included in the final handoff.

Both product/documentation commits contain the required `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>` trailer. Nothing was pushed and no history was rewritten.

## Finding dispositions

### Critical 1 — Adult image generation does not prove local execution: FIXED

- Image settings now retain explicit `execution` and `allowedLanes` metadata. NSFW generation calls `providerSupportsLane(settings, 'nsfw')` before the existing literal-loopback/cloud-model guards and before any request. Adult generation therefore requires both explicit local execution and NSFW lane capability; loopback alone is insufficient.
- Legacy, missing, or malformed image capability metadata migrates to hosted/SFW-only. Hosted settings are persisted as SFW-only. The Setup UI requires separate verified-local and adult-image opt-ins.
- Regressions prove a hosted provider behind loopback performs zero outbound image requests, hosted SFW generation still works with mocked responses, direct cloud and cloud-tagged adult routes remain rejected, and legacy settings migrate fail closed.

### Important 2 — External OmniRoute Node listener reuse: FIXED

- Startup recognizes the actual `node.exe` only together with the specific OmniRoute entry-point marker `node_modules/omniroute/bin/omniroute.mjs` (Windows or POSIX separators).
- An unrelated external Node listener remains unrecognized, is refused, and is left running. Existing owned-child-tree reuse and the explicit `HM_REUSE_LOOPBACK_EXECUTABLES` override are unchanged.
- Real external-listener regressions cover both accepted OmniRoute and refused unrelated Node cases.

### Important 3 — File-only redaction self-test: FIXED

- The verifier loads the protected runtime file before the self-test without activating providers or changing Tailscale, combines file and process values, removes empty values, and deduplicates them.
- The self-test fails when no nonempty allowlisted secret is available. File-only and process-only configurations are both supported, and tests assert every synthetic value is absent from output.

### Minor 4 — Scoped OmniRoute CLI credentials: FIXED

- Combo selection supplies the runtime API key and base URL only around native CLI invocation. Runtime `OMNIROUTE_BASE_URL` is preferred, then `OMNIROUTE_URL`, then literal `http://127.0.0.1:20128`.
- Prior process values, including unset state, are restored in `finally`. The regression runs with no ambient credentials and verifies both CLI observation and restoration.

### Minor 5 — Unbounded narration response buffering: FIXED

- Narration WAV responses have a documented 64 MiB ceiling. An oversized `Content-Length` is rejected before acquiring a reader; otherwise a streaming reader enforces the same ceiling and cancels overflow before buffering the overflowing chunk.
- Focused tests cover declared and streamed overflow plus contained response-read failures. The error is HTTP 413 with `NARRATION_TOO_LARGE`.

### Minor 6 — Stale voice-catalog error: FIXED

- Successful, still-active catalog loads clear the prior error through the existing voice-helper module and select an available voice when needed.
- Stale completions leave current component state untouched. No browser infrastructure or route/vendor expansion was added.

### Minor 7 — TTS `--help` side effects: FIXED

- `verify-local-tts.py` parses arguments before importing the narration adapter or creating output directories, and exits through `SystemExit`.
- The regression deliberately blocks the adapter import and checks that help succeeds without filesystem creation.

## Verification evidence

All commands ran from the repository root on Windows with Node `v26.13.1`, Python `3.12.10`, and Windows PowerShell `5.1.26100.10270`. No private-media or hosted-NSFW test was run.

### Focused and combined passing checks

| Command | Exact result |
|---|---|
| `node --test app/server/localPolicy.test.mjs app/server/providers.test.mjs app/server/narration.test.mjs app/src/narrationVoices.test.ts` | `tests 47`, `pass 47`, `fail 0`; duration `6191.8128 ms`. |
| `node --test app/server/narration.test.mjs` | `12 passed`. |
| `node --test app/src/narrationVoices.test.ts` | `3 passed`. |
| `node --test app/src/worldCreation.test.ts app/src/narrationVoices.test.ts app/src/modalFocus.test.ts` | `tests 11`, `pass 11`, `fail 0`; duration `139.8243 ms`. |
| `python -m pytest tests/test_startup_scripts.py -q -k "external_omniroute_node_listener or unrelated_external_node_listener"` | `2 passed, 33 deselected in 6.71s`. |
| `python -m pytest tests/test_private_deployment.py -q -k "redaction_self_test or scopes_runtime_cli_credentials"` | `4 passed, 21 deselected in 3.74s`. |
| `python -m pytest tests/test_private_deployment.py -q` | `25 passed in 11.18s`. |
| `python -m pytest tests/test_tts.py -q` | `18 passed in 4.78s`. |
| `npm --prefix app run build` | TypeScript and Vite build passed; 54 modules transformed; built in `1.40s`. Output JS was `874.30 kB` (`237.72 kB` gzip), with the accepted large-chunk warning. |
| `git --no-pager diff --check` | Exit 0, no output. |

The narration tests initially failed with HTTP 502 instead of the required 413; the voice-state tests initially failed because the helper did not exist; and the TTS help regression initially failed because it imported `tts`. Those RED results were resolved by the implementations above before the final green runs.

### Combined Python run and environmental failure

Command:

```powershell
python -m pytest tests/test_startup_scripts.py tests/test_private_deployment.py tests/test_tts.py -q
```

Result: `77 passed, 1 failed, 2 subtests passed in 256.31s`.

The sole failure was:

```text
tests/test_startup_scripts.py::StartupScriptTests::test_boot_defaults_and_process_environment_precedence
```

Isolated reproduction:

```powershell
python -m pytest tests/test_startup_scripts.py::StartupScriptTests::test_boot_defaults_and_process_environment_precedence -q
```

Result: `1 failed`. Dry-run found the existing unrecognized listener on Express port 3101 and correctly left it untouched. The focused real OmniRoute/unrelated-Node listener tests passed separately. No process was killed, adopted, or mutated to make this test green.

### Full Node server run and the same port collision

Command:

```powershell
node --test app/server/*.test.mjs
```

Result: `tests 74`, `pass 73`, `fail 1`; duration `7091.8724 ms`.

The sole failure was `Express defaults to loopback port 3101 and preserves the closed SFW gate` in `app/server/env.test.mjs`. Its stdout assertion received an empty string while the existing listener answered the status probe.

Isolated reproduction:

```powershell
node --test app/server/env.test.mjs
```

Result: `tests 2`, `pass 1`, `fail 1`; duration `140.5571 ms`, with the same default-port assertion. This is consistent with the already documented unrecognized listener on `127.0.0.1:3101`, not with the changed OmniRoute listener recognition. The listener remains untouched.

## Remaining deferrals and scope limits

- Browser-level narration request counts across multiple buttons and lane switches remain unverified, as explicitly accepted by the reviewer. The helper cache and state behavior are helper-tested.
- The large frontend chunk warning remains accepted technical debt. No route/vendor splitting or broad browser infrastructure was introduced.
- Owner-only Tailscale ACL/tag/Serve/Funnel checks, visible-UAC task registration/execution, Pinokio GUI, S24 Ultra phone access, actual reboot, original private-media conversion, and the mutating full private verifier were not performed or claimed.
- Literal `127.0.0.1`, local-only NSFW, 21+ gating, single-admin/no-commerce scope, CPU Kokoro, archive-first behavior, and remote-MCP-disabled scope remain unchanged.

## Final git status

After committing this report, the expected and handoff-verified `git status --short` output is limited to the two pre-existing untracked scratch directories:

```text
?? .impeccable/
?? .task5-browser-data/
```

They were preserved and not committed. No repository files or artifacts were deleted.
