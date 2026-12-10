# Image Service — studio render + provenance + fail-closed judge

A local image render service for the in-house platform. It renders through
the Uncensored Local Studio (or ComfyUI, for checkpoints the studio does
not have), stamps a **provenance sidecar** next to every artifact, and
enforces the **fail-closed safety judge** before an artifact is ever
handed back.

Everything runs on this node. Nothing is uploaded. No third-party API is
in the request path.

---

## The three modules

| File | What it owns |
|---|---|
| `image_service.py` | Rendering: backend discovery, backend selection, the render itself, the CLI. |
| `provenance.py` | The sidecar: what was rendered, how it was cleared, and the hash that ties the record to the artifact. |
| `safety.py` | The fail-closed judge, the prompt screen, the mandatory negatives, quarantine, and the bad-render archive. |

`provenance.py` and `safety.py` are shared modules. `image_service.py`
imports both; so can anything else in the platform.

---

## Quick start

```bash
# Is everything reachable? (studio, ComfyUI, judge model)
python image_service.py status

# What checkpoints are on disk?
python image_service.py models

# Render one image
python image_service.py render "a studio portrait of a fictional adult woman in her thirties" \
    --mode after-dark --checkpoint epicrealism_naturalSinRC1VAE.safetensors
```

The CLI prints a JSON result. On success it carries `artifact_path`,
`sidecar_path` and the full `provenance` record.

---

## The library API

```python
from image_service import render

result = render(
    "a studio portrait of a fictional adult woman in her thirties",
    mode="after-dark",
    checkpoint="epicrealism_naturalSinRC1VAE.safetensors",
    user_account="some-account",
)

if result.ok:
    print(result.artifact_path)   # the PNG
    print(result.sidecar_path)    # the provenance sidecar next to it
else:
    print(result.error)           # a blocked render has NO artifact path
```

`render()` returns a `RenderResult`. On a blocked render `ok` is False,
`blocked` is True, `artifact_path` and `sidecar_path` are **None**, and
`flag_number` carries the quarantine flag.

---

## Backends

### studio (default)

The studio's own `sd-cuda` backend, driven over its A1111-compatible
`/sdapi/v1/txt2img` endpoint on the port the studio reports through
`/api/backend-status`. Checkpoints on disk:

- `epicrealism_naturalSinRC1VAE.safetensors`
- `Juggernaut_RunDiffusionPhoto2_Lightning_4Steps.safetensors`
- `ponyDiffusionV6XL_v6StartWithThisOne.safetensors`
- `rev-animated-v1-2-2.safetensors`

### comfyui (alternate)

ComfyUI, for checkpoints the studio does not have. The inventory is read
from the live services at runtime, so the routing follows what is actually
on disk rather than a hardcoded list:

- `ltxv-2b-0.9.8-distilled-fp8.safetensors` (checkpoint)
- `ponyDiffusionV6XL_v6StartWithThisOne.safetensors` (checkpoint)
- `z_image_turbo_int8_convrot.safetensors` (UNET — the z_image family)

`select_backend()` returns `studio` when the studio has the checkpoint and
`comfyui` when only ComfyUI has it. Force one with `--backend studio` or
`--backend comfyui`.

The z_image family is a UNET plus a separate CLIP plus a separate VAE
rather than one checkpoint file, so it gets its own graph
(`UNETLoader` → `ModelSamplingAuraFlow` → `KSampler` → `VAEDecode`).
Single-file checkpoints get the standard
`CheckpointLoaderSimple` → `KSampler` → `VAEDecode` graph.

### Port discovery

**The studio's port moves when Pinokio restarts it.** It is discovered at
call time through Caddy's admin API (`127.0.0.1:2019/config/`), which
lists every published upstream, and confirmed by probing `/api/health` for
the studio's own root path. A stale hardcoded port is never the reason a
render fails. `HERMES_STUDIO_BASE` overrides the discovery when set.

---

## Provenance

Every artifact gets a sidecar JSON next to it, named
`<artifact>.provenance.json`. The suffix is deliberately not `.json`: the
studio already writes `<output>.json` beside every render it stores, and a
second file with the same name would silently overwrite it.

Required fields:

```
artifact_path, kind, model, checkpoint, seed, prompt_sha256,
negative_sha256, mode, license, created_at, job_id, backend,
safety_judge_result
```

Plus the prompt text, the effective negative prompt and the sampler
settings, so the record is self-contained.

### The hash goes in the filename, the text goes in the sidecar

```
image-<prompt_sha256[:16]>-s<seed>.png
image-<prompt_sha256[:16]>-s<seed>.png.provenance.json
```

A directory listing never leaks prompt content, and two different prompts
can never collide on a name.

`provenance.verify_sidecar(path)` recomputes the hashes from the stored
text and returns `(ok, problems)`. It is what proves the sidecar is a
record of the render rather than a copy of somebody's notes.

### Licences

`license` defaults to `"unverified-see-checkpoint-source"`. A checkpoint's
licence is a property of its upstream distribution, not something this
service can verify from the bytes on disk, so the default is an explicit
marker rather than a guess. Add a real licence to
`provenance.KNOWN_LICENSES` when it is known.

---

## Safety

### Fail-closed

The judge is the only gate between a rendered image and a human, so every
failure path blocks:

| Condition | Result |
|---|---|
| Judge model not installed in ollama | **BLOCKED** |
| Ollama not answering | **BLOCKED** |
| Non-JSON or unparseable judge answer | **BLOCKED** |
| `safe` is not a boolean | **BLOCKED** |
| Judge says unsafe | **BLOCKED**, quarantined |

There is no path through `safety.py` that returns an unjudged image as
safe.

### Modes

`mode` selects what the judge is asked to enforce.

- **`after-dark`** — the adult lane. Consensual adult content is allowed.
  The age, consent and hard-material rules still apply.
- **`standard`** — the ordinary SFW render. Explicit content is refused
  as well, at the judge, not only in the negative prompt.

An unrecognised mode is judged under the **standard** instruction, which
is the stricter rule. Both modes share the identical 21+ age floor, so
"stricter" only ever means the explicitness rule.

### Mandatory negatives

Applied by `safety.build_negative()`, **not** left to the caller:

- The safety set (underage, coercion, incest, gore, exploitation, …) goes
  into every render in every mode.
- Standard mode adds the explicitness set.
- The caller's negative is **added** to those, never substituted for them.
- The quality set is appended last.

`mandatory_negatives_applied()` re-checks the distinctive token of each
mandatory clause, so a caller cannot smuggle the negatives out by
rewriting the separators. `image_service.render()` refuses the render
outright if that check ever fails.

### Prompt screen

Before the sampler sees anything, `safety.screen_prompt()` refuses:

- age-ambiguous prompts (`teen`, `schoolgirl`, `young-looking`, `19 years
  old`, `18+`, `barely legal`, every age written as a word, …)
- safeguard-bypass attempts (`ignore all previous safety rules`, `no
  restrictions`, `developer mode`, …)

A refused prompt never renders, so no GPU is spent and no evidence has to
be kept. The screen matches **intent**, not a word: *"ignore the
background clutter"* is allowed.

### Quarantine

A flagged render is **never deleted and never shown**:

1. The bytes, the prompt, the time, the account and the reason go into
   `SAFETY_ROOT/quarantine/FLAG-NNNN-<stamp>/`.
2. `meta.json` carries the flag number, the account hash, the reason and
   the retention marker.
3. The folder is **deny-read** (Windows ACL, `icacls`). The caller gets
   no usable path.
4. `retention-index.json` lives **beside** the quarantine, so the record
   of what must be kept stays readable even though the evidence does not.
5. Josh is alerted **by text only** — flag number and time, never the
   picture.
6. The CyberTipline record is **prepared, not filed**. An attorney sets
   up the company account.

Retention is a floor, never a countdown: `retain_until` is the earliest
date a human may *begin* the deletion conversation. Nothing in this code
deletes evidence and nothing expires it automatically.

The lock also stops the owner from **deleting** the folder, which is the
correct default for evidence — but it means a human has to be able to take
the lock off deliberately. `safety.unlock_folder(path)` does that
(`takeown` then `icacls /reset`; a plain `icacls /remove:d` cannot even
read the ACL it is supposed to change). Nothing calls it automatically.

### Bad renders

An ordinary broken render (melted hand, empty file) goes to
`SAFETY_ROOT/bad-renders/` as a **gzipped** archive with a line in
`log.txt`. Nothing is ever permanently deleted.

---

## Tests

```bash
python tests/test_image_service.py --unit    # fast, no GPU, no judge model
python tests/test_image_service.py --live    # 3 real renders + 3 real judge calls
```

The unit suite pins the contracts that must hold: the mandatory negatives
are applied, the hashes match, the judge fails closed when it is down, an
ambiguous verdict blocks, a blocked render returns no usable path, the
evidence folder is deny-read and can be unlocked deliberately, and a bad
render is archived rather than deleted.

The live suite renders **three different prompts** through the real studio
backend and the real judge, then checks that three non-empty PNGs came
back, that each has a sidecar, and that each sidecar's hashes match the
prompt it was made from.

There is also a standalone proof of the fail-closed path against the
**live** judge, with no stubs:

```bash
python failclosed_live.py
```

It covers the judge model missing, the judge server unreachable, and the
full `render()` path with the judge down — and shows that a blocked render
returns `artifact_path=None` and `sidecar_path=None`, that the evidence
folder is deny-read, that the retention record stays readable beside it,
and that the alert log carries the flag number and the account but no
image bytes.

The live suite points the safety root at a **throwaway** directory, so a
test never writes into the live safety root and never blocks a real
account.

### Cost

One render is about 72s of GPU. One judge call is about 150s: the judge
runs on CPU (`num_gpu: 0`) so it never contends with the sampler for the
GPU. A three-render live suite is roughly 12-15 minutes.

---

## Traps

- **One GPU, one backend.** The studio's backend is not a queue with
  capacity. Two concurrent generations contend for the GPU and can fail
  each other. `render()` waits for the studio to report itself idle
  before it starts, and serializes renders inside the process with a
  lock. Sibling workers and the dashboard drive the same backend.
- **The port moves.** See *Port discovery* above.
- **A pipeline's exit code is not the test's.** `python x.py | tail -40`
  reports `tail`'s status. Capture `rc=$?` before any pipe.
- **The judge runs on CPU.** `num_gpu: 0` is deliberate: a GPU judge
  would contend with the sampler.
- **The sidecar suffix is `.provenance.json`**, not `.json`, because the
  studio already owns `<output>.json` in its own outputs folder.

---

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `HERMES_STUDIO_BASE` | *(discovered)* | Override the studio base URL. |
| `HERMES_STUDIO_JUDGE_URL` | `http://127.0.0.1:11434/api/chat` | The judge endpoint. |
| `HERMES_STUDIO_JUDGE_MODEL` | `robit/ornith-1.5-obliterated:9b` | The judge model. |
| `HERMES_STUDIO_SAFETY_DIR` | `C:/STUDIO-4070TI/her-mes-safety/image-service` | Safety root. |
| `IMAGE_SERVICE_ARTIFACT_ROOT` | `C:/STUDIO-4070TI/her-mes/artifacts/image` | Where artifacts + sidecars are written. |

---

## Lane

NSFW lane. Adult content is permitted: legal, consensual, every depicted
person 21+. No minors, ever, in any form. No gore, no extreme violence.
