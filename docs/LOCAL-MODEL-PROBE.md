# Local Ollama model probe (2026-12-22)

Raw probe output: `docs/LOCAL-MODEL-PROBE.json`.

Probe script: `scripts/probe-local-models.py`. It reads the loopback Ollama
service (`http://127.0.0.1:11434`), calls `/api/show` for each tag to read its
capabilities and marks a tag **manifest-only** when the stored size is under
1 MiB (a failed or incomplete pull leaves a tiny entry that cannot answer).

Run again with:

```
python scripts/probe-local-models.py --out probe.json
python scripts/probe-local-models.py --tool-test --vision-test --out probe.json
```

## Requested models

| Requested | Installed as | Status | Capabilities | Size | Notes |
|---|---|---|---|---|---|
| `her-mes-m3.1` | `her-mes-m3.1:latest` | manifest-only (broken pull) | none | 0.0 GB | Cannot judge or run as an agent until it is pulled again. |
| `kimi-k3.1-pro-uncensored-tools` | `andreachupateclas/kimi-k3.1-pro-uncensored-tools:latest` | manifest-only (broken pull) | none | 0.0 GB | Same. |
| `minimax-m3.1-uncensored` | `huaquoctoan123/minimax-m3.1-uncensored:latest` | manifest-only (broken pull) | none | 0.0 GB | Same. |
| `robit/ornith-1.5-obliterated:9b` | `robit/ornith-1.5-obliterated:9b` | ready | completion, vision, tools, thinking | 6.7 GB | qwen35 9.2B. Tool test: PASS in 39.9 s, returned a `get_time` call. Vision JSON probe: empty answer at the 48-token cap (a thinking model spends tokens before it answers; the script now allows 512 and the live judge / fidelity check use the same model with a larger budget). |

Only the 9B Ornith build is usable on this machine today. It is also the model
the local studio already uses as its render judge (`HERMES_STUDIO_JUDGE_MODEL`),
so it can serve as the local adult vision judge in Setup as well.

## Other ready vision or tool models on this machine (same probe)

| Model | Size | Capabilities | Family |
|---|---|---|---|
| `qwen4:latest-omb-64k` | 37.0 GB | completion, vision, tools, thinking | qwen4exp 56.4B |
| `qwen4:latest` | 37.0 GB | completion, vision, tools, thinking | qwen4exp 56.4B |
| `jimscard/new-adult-writer:latest-omb-64k` and `:latest` | 9.6 GB | completion, vision, audio, tools, thinking | gemma4 8.0B |
| `studio-prose:latest` | 9.6 GB | completion, vision, audio, tools, thinking | gemma4 8.0B |
| `studio-lyricist:latest` | 6.7 GB | completion, vision, tools, thinking | qwen35 9.2B |
| `razoring/bonsai-2.5:latest` | 8.3 GB | completion, vision, tools, thinking | qwen35 26.9B |
| `studio-director:latest`, `studio-creative-writer:latest` | 2.0 GB | completion, tools | llama 3.2B |
| `hf.co/kingfasjdfh/L3.1-Dark-Reasoning-LewdPlay-evo-Hermes-R1-Uncensored-8B-Q4_K_M-GGUF:Q4_K_M` (and `-omb-64k`) | 4.9 GB | completion, tools | llama 8.03B |

Cloud-tagged models (`:cloud`) are excluded by Setup's local model list and by
`POST /api/studio/local-judge`; they can never be the local adult vision judge.
