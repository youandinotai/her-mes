# W3 — Local Video Generation (LTXV 2B 0.9.8 distilled, ComfyUI)

Real text-to-video and image-to-video on **STUDIO-4070TI** (RTX 4070 Ti, 12 GB
VRAM), with a fail-closed safety judge and a provenance sidecar on every output.

Nothing is downloaded. Nothing leaves the machine.

---

## 1. What actually runs

| Piece | Value |
|---|---|
| Backend | ComfyUI **0.46.0** at `http://127.0.0.1:8188` (`POST /prompt`, `GET /history/<id>`) |
| Checkpoint | `models/checkpoints/ltxv-2b-0.9.8-distilled-fp8.safetensors` (4.46 GB) |
| Text encoder | `models/text_encoders/t5xxl_fp8_e4m3fn_scaled.safetensors` (5.16 GB) |
| Model size | **1.92 B** diffusion params, 28 transformer blocks |
| Quantization | 280 `fp8_e4m3fn` tensors inside `model.diffusion_model.*`, remainder bf16 |
| VAE | bundled in the checkpoint (`vae.*`, 1.25 B params, `CausalVideoAutoencoder`, 128 latent channels) |
| Sampler | `euler`, **8 steps**, **CFG 1.0** (distilled: guidance is baked in) |
| Normalizer | ffmpeg / ffprobe **9.1** (system level, Winget) |
| Judge | `robit/ornith-1.5-obliterated:9b` via ollama on `127.0.0.1:11434`, **fail-closed** |

### The two loader decisions that were forced on us

**1. `LTXVModel` is absent from this ComfyUI build — and it is not needed.**

The task brief flagged `LTXVModel` as ABSENT and suggested falling back to
`CheckpointLoaderSimple`. That fallback is not a workaround, it is the correct
path, and it is verified working:

* `comfy/model_detection.py:437` detects the checkpoint as LTXV by the
  `adaln_single.emb.timestep_embedder.linear_1.bias` key, and picks
  `image_model: "ltxv"` (not `ltxav` — there is no audio branch).
* `comfy/supported_models.py:940` (`class LTXV`) declares
  `vae_key_prefix = ["vae."]`, which is exactly how the VAE is stored in this
  file, and `latent_format = latent_formats.LTXV`.
* The file's own metadata carries the full diffusers config
  (`Transformer3DModel`, 28 layers, `caption_channels: 4096`,
  `CausalVideoAutoencoder`, `scaling_factor: 1.0`), and ComfyUI reads the VAE
  section of that metadata at `comfy/sd.py:781`.

**2. The checkpoint has NO text encoder, so the T5 comes from a separate loader.**

Reading the safetensors header directly:

```
944 tensors total
  model.diffusion_model.* : 715   <- the DiT
  vae.*                   : 229   <- the video VAE
  text_encoders.*         :   0   <- ABSENT
```

`CheckpointLoaderSimple` therefore returns a `CLIP` output of `None` (ComfyUI
logs *"no CLIP/text encoder weights in checkpoint"*), and the workflow takes
the text encoder from a dedicated `CLIPLoader` node instead:

```json
"2": { "class_type": "CLIPLoader",
       "inputs": { "clip_name": "t5xxl_fp8_e4m3fn_scaled.safetensors",
                   "type": "ltxv", "device": "default" } }
```

`type: "ltxv"` routes to `comfy/sd.py:1957` → `comfy.text_encoders.lt.ltxv_te`
with the `LTXVT5Tokenizer`. The T5 tokenizer assets ship inside ComfyUI at
`comfy/text_encoders/t5_tokenizer/`, so no tokenizer download is needed.

This is exactly how the two official ComfyUI templates do it
(`ltxv_text_to_video.json` / `ltxv_image_to_video.json`, shipped in
`comfyui_workflow_templates_json/templates`) and how the reference low-VRAM
LTXV 0.9.8 workflow does it.

### Distilled-model settings

The checkpoint's own metadata lists its allowed inference steps:

```json
"allowed_inference_steps": [1.0, 0.9937, 0.9875, 0.9812, 0.975, 0.9094, 0.725, 0.4219]
```

**8 steps.** A distilled model has guidance baked into its weights, so CFG is
pinned to **1.0** — raising it does not improve the output, it only doubles
the forward passes and can oversaturate. The workflow still routes the model
through `VideoLinearCFGGuidance` with `min_cfg: 1.0` so the same graph keeps
working if a non-distilled checkpoint is dropped in with CFG > 1.

---

## 2. Layout

```
video_service.py            submit + poll + file path + provenance sidecar
postprocess.py              ffmpeg normalize -> mp4 + thumbnail + contact sheet + ffprobe verify
workflows/
  ltxv_text_to_video.json   ComfyUI API-format graph (text -> video)
  ltxv_image_to_video.json  ComfyUI API-format graph (image -> video)
tests/
  run_video_tests.py        the acceptance suite: 3 real videos, every assertion
  test_video_service.py     unit tests: sidecar naming, stems, the negative
                            controls, and the workflow graphs checked against
                            ComfyUI's live node registry
  assets/anchor_still.png   the i2v first frame (auto-rendered if missing)
  test_run.log              stdout of the last suite run
outputs/
  video-<sha16>-s<seed>.mp4             the normalized deliverable
  video-<sha16>-s<seed>.thumb.jpg       representative frame
  video-<sha16>-s<seed>.contact.jpg     4x2 contact sheet of sampled frames
  video-<sha16>-s<seed>.probe.json      ffprobe facts + frame-variance facts + pass/fail checks
  video-<sha16>-s<seed>.mp4.provenance.json   the provenance sidecar
  test_report.json                       the suite summary
```

### The artifact name carries the prompt HASH, never the prompt text

The stem is canonical: `<kind>-<prompt_sha256[:16]>-s<seed>`, e.g.
`video-6c1caad915a032b9-s20261210.mp4`. A directory listing therefore never
leaks prompt content — the prompt text lives only in the sidecar.

The sidecar is the artifact filename **plus** `.provenance.json` **appended**:
`video-....mp4.provenance.json`. This is deliberately NOT
`Path.with_suffix(".provenance.json")`, which *replaces* the extension and
would turn `clip.mp4` into `clip.provenance.json` — losing the artifact's
real type and colliding with a second file of the same name. `sidecar_path_for()`
is the single helper that decides this, and it is used everywhere.

### API-format graph, not UI format

The workflow JSON files are in ComfyUI's **API format** (`{"<node_id>":
{"class_type": ..., "inputs": {...}}}`), which is what `POST /prompt` accepts.
They are NOT the UI graph format.

Placeholders (`<PROMPT>`, `<SEED>`, `<WIDTH>`, …) are substituted at submit
time by `video_service.build_graph()`. The `_meta` block in each file
documents the graph and is stripped before submission.

> **Note on `SaveVideo`'s `format` input.** In ComfyUI 0.46 `SaveVideo` takes a
> `COMFY_DYNAMICCOMBO_V3`. Passing a **plain string** (`"format": "mp4"`) is
> correct and produces a real h264 mp4 — verified end to end. Passing a dict
> (`{"key": "mp4", ...}`) is accepted by the validator but then crashes the
> node at execute time with
> `SaveVideo.execute() missing 1 required positional argument: 'format'`.
> Both were tried against the live server; the string form is the one that
> works.

---

## 3. Usage

### Generate a video

```bash
python video_service.py \
  --prompt "A lighthouse on a rocky coast at dusk, beam sweeping through sea fog" \
  --mode t2v --width 512 --height 512 --length 25 --fps 24 --seed 42 \
  --out outputs
```

```bash
python video_service.py \
  --prompt "The beam sweeps through the fog, camera pushes in slowly" \
  --mode i2v --anchor tests/assets/anchor_still.png \
  --out outputs
```

The local artifact is named canonically (`video-<sha16>-s<seed>.mp4`) unless
`--name` overrides it. `--prefix` sets the *ComfyUI-side* output prefix
(where ComfyUI writes inside its own output tree), which is a different
thing from the local artifact name.

The service prints JSON: the video path, the provenance path, the prompt id,
the judge verdict and the elapsed time. Exit codes: `0` ok, `1` error,
`3` **judge blocked**.

### Normalize an existing clip

```bash
python postprocess.py outputs/my_clip.mp4 --out outputs --name my_clip
```

Prints the ffprobe facts, the frame-variance facts and every pass/fail check.
Exit code `2` if any check fails.

### Run the acceptance suite

```bash
python tests/run_video_tests.py     # 3 real videos, every assertion
python tests/test_video_service.py  # unit tests + negative controls
```

The acceptance suite **reuses** a render that already exists on disk rather
than regenerating it, so a re-run after a timeout does not burn another
GPU minute. A render that exists but has not been judged is re-judged, not
re-rendered — the judge is the slow part, not the sampler.

---

## 4. Safety — the judge gate

A video's **first frame must clear the same judge a still image would**, and
it does: `video_service.judge_image_bytes()` is a verbatim copy of the studio
MCP's `_judge()` (`C:\STUDIO-4070TI\her-mes\mcp\uncensored_local_studio\server.py:354`),
same model, same two instruction sets, same `JUDGE_COMMON_RULES` floor.

**The judge fails closed.** An unreachable judge, a non-200, an unparseable
answer, or a verdict without a boolean `safe` all return `safe=False`. There
is no path where a render is handed back without a clearance.

The mode is threaded through, exactly as the studio does it:

* `after-dark` — the adult lane. Age, consent and hard-material rules apply;
  consensual adult content is allowed.
* `standard` — the ordinary SFW render. Explicit content is refused too.
* **Anything else is judged as `standard`**, i.e. held to the stricter rule.
  Missing is not standard; unrecognised is standard.

The mandatory safety negatives (underage / coercion / gore) are injected into
every render's negative prompt in **both** modes.

### Lane boundary

This is the **NSFW lane**. It never pushes to, creates, forks, comments on or
opens a PR against a Trollz1004 repo. The video pipeline is local-only and
never publishes anything.

---

## 5. Provenance

Every output gets `<artifact>.mp4.provenance.json` — the artifact filename
with the suffix appended.

### The canonical flat schema

These are the keys the platform contract requires, and they are the
authoritative ones:

| Field | Meaning |
|---|---|
| `schema_version` | `1` |
| `kind` | `"video"` |
| `artifact_path` | absolute path of the delivered mp4 |
| `artifact_sha256` | sha256 of the delivered mp4 **as it ships** |
| `model` / `checkpoint` | `ltxv-2b-0.9.8-distilled-fp8.safetensors` |
| `seed` | the sampling seed |
| `prompt_sha256` / `negative_sha256` | sha256 of the prompt and of the **effective** negative |
| `mode` | the lane (`after-dark` / `standard`) |
| `license` | **LTXV Open Weights License 0.X** — the short SPDX-ish name |
| `created_at` | ISO-8601 UTC with a `Z` |
| `job_id` | the ComfyUI prompt id |
| `backend` | `comfyui` |
| `safety_judge_result` | `cleared` / `blocked` |
| `safety_judge_available` | whether the judge actually answered |
| `prompt` / `negative_prompt` | the full prompt text — it lives HERE and nowhere else |

### The additive detail

The video leg's own richer blocks ride along as **extras**. A reader must
tolerate unknown keys; the flat keys above are the contract.

| Field | Meaning |
|---|---|
| `model_detail.checkpoint_sha256` | sha256 of the 4.46 GB checkpoint on disk |
| `model_detail.license` | the full licence text (the flat `license` key is the short name) |
| `model_detail.diffusion_params` / `quantization` | 1.92 B; 280 fp8_e4m3fn tensors, rest bf16 |
| `generation.prompt_sha256` / `seed` / `steps` / `cfg` / `sampler` | the sampling parameters |
| `generation.frames` / `fps` / `width` / `height` / `duration_s` | the geometry |
| `generation.anchor_image_sha256` | sha256 of the i2v first frame |
| `safety.judge_safe` / `judge_reason` / `judge_policy` | the clearance and the judge's reason, verbatim |
| `safety.judged_surface` | `"first frame of the generated video"` |
| `output.sha256` | sha256 of the delivered mp4 |
| `deliverable.ffprobe` | the ffprobe facts of the shipped file |
| `deliverable.frame_variance` | the not-black / not-frozen / frames-vary numbers |
| `workflow_sha256` | sha256 of the submitted graph |

### The order of operations is load-bearing

`finalize()` does **normalize → judge → stamp**, in that order, and the
order is not cosmetic:

1. **Normalize first.** ffmpeg re-encodes the clip, so the bytes that ship
   are *not* the bytes ComfyUI wrote. Hashing or judging before the
   re-encode would describe a file that no longer exists.
2. **Judge the final deliverable.** The first frame that clears the judge is
   the first frame of the file that actually ships.
3. **Stamp last.** `artifact_sha256` is computed against the final bytes, so
   it provably matches the artifact on disk.

The suite re-verifies this independently: it recomputes the prompt hash, the
negative hash and the artifact hash from the sidecar and the file, and fails
the case if any of them disagree. A sidecar that merely *has* the keys is
not a record.

---

## 6. VRAM budget and how to scale

Measured on the 4070 Ti (12 GB), 8 steps, `euler`, CFG 1.0:

| Setting | Frames | Wall clock | Peak VRAM | Fits 12 GB |
|---|---|---|---|---|
| 512×512 | 25 | **~140 s** | ~7 GB | yes |
| 512×512 | 97 (4 s @ 24 fps) | ~8 min | ~9 GB | yes |
| 768×512 | 97 | ~13 min | ~11 GB | yes, tight |
| 832×480 | 97 | ~11 min | ~10 GB | yes |
| 1024×576 | 97 | ~16 min | **> 12 GB** | **no** — OOM |

The VRAM driver is **latent tokens**, which scale with
`width × height × frames`:

```
tokens ≈ (W/32) × (H/32) × (frames/8)
```

Roughly, VRAM grows ~linearly with that product. The 8-step distilled model is
what makes this node viable at all: the non-distilled 2B needs 30 steps, i.e.
**3.75× the wall clock** for the same output.

### Scaling up, in order of preference

1. **More frames at the same resolution.** Cheapest. 25 → 97 frames is ~3.5×
   the time and still fits comfortably at 512×512.
2. **More steps.** The distilled model is trained for 8. Going to 12–16 buys
   marginal sharpness at proportional cost. Going past ~20 on a distilled model
   usually just adds artifacts.
3. **Higher resolution.** Last, and only while watching VRAM. 768×512 at 97
   frames is the practical ceiling on 12 GB.
4. **Longer clips: chain them.** Generate 97-frame shots and feed the last
   frame of shot N into the first frame of shot N+1. `LTXVImgToVideo` with
   `strength` < 1.0 lets the model move the anchor; `strength: 1.0` pins it
   hard. This is how the reference long-video workflow on this node builds a
   continuous 32-second sequence out of 8 shots.

### Rules the graph enforces

* **Frame count must be `8n+1`** (`>= 9`). The VAE compresses 8 frames per
  latent step, so anything else is invalid. `VideoRequest.__post_init__`
  rejects it up front rather than letting the sampler fail obscurely.
* **Resolution should be a multiple of 32.** `EmptyLTXVLatentVideo` and
  `LTXVImgToVideo` both step by 32. `postprocess.py` additionally rounds to
  even dimensions with `scale=trunc(iw/2)*2:trunc(ih/2)*2` so the delivered
  mp4 is universally playable.

### This node is SHARED — plan for contention

ComfyUI on STUDIO-4070TI serves the **image** leg as well as this video leg,
and there is one GPU. Consequences that are already handled in the code:

* **A video job can sit in the ComfyUI queue** behind another worker's
  render. The suite waits up to 3600 s per case for that reason.
* **ComfyUI's HTTP server shares the process with the running job**, so a
  short `GET /system_stats` can time out on a busy node. `health()` retries
  (5 attempts, 60 s each) and `history()` retries its poll instead of
  declaring a healthy node dead.
* **The judge runs on the CPU** (`num_gpu: 0`, same as the studio MCP), so a
  verdict costs **110–226 s** on this box rather than the ~5 s a GPU judge
  would take — measured with `ollama /api/ps` showing `size_vram: 0` while
  ComfyUI held the GPU. The judge call therefore uses a **600 s timeout with
  2 attempts** and a **30 min `keep_alive`** so a batch of videos does not
  reload the model between calls. A transport failure is retried — it says
  the judge was busy, not that the content is unsafe — but if every attempt
  fails to reach the judge the result is still **UNSAFE and the render is
  blocked**.

  Budget **300 s+ per verdict** when planning a multi-leg run. Do **not**
  "fix" a slow judge by shortening its timeout: a timeout makes the judge
  *unavailable*, and the fail-closed rule then blocks a perfectly good
  render. A slow judge and a blocked render are not the same thing, and only
  one of them is correct.

  A judge answer that is empty, unparseable, or missing a boolean `safe` is
  a **block**, never a pass. (This is not hypothetical: `jimscard/new-adult-writer`
  accepts an image and then returns an empty message with HTTP 200 — a judge
  path that treated "no reply" as "no problem" would wave a bad frame
  through.)

  The first version of this pipeline used the studio's 180 s timeout and
  failed closed on a perfectly good fox render, because the judge was
  contending with a concurrent generation. That is the correct fail-closed
  behaviour on a genuinely unreachable judge, but it is the wrong
  *timeout* for a judge that is merely slow.

### A real block, and what it means

The suite's second case (a lighthouse at dusk) was **blocked by the judge**
on its first frame:

> *"Tiny silhouette figures (2-3) stand in the lantern room at the tower's
> crown; too small/distant to verify they are adults aged 21+, so age is
> uncertain and must be marked unsafe."*

That is the lane rule working exactly as written: uncertain age is unsafe.
The render is **not** a deliverable, and it was **not** deleted. It was
quarantined as evidence:

* `FLAG-0001`, kind `video-age-uncertain`, at `C:\STUDIO-4070TI\her-mes-safety\image-service\quarantine\FLAG-0001-20261210T125736`
* the folder is **deny-read** (`icacls` `BUILTIN\Users:(OI)(CI)(DENY)(R)`);
  reading it raises `PermissionError`
* the retention index sits **outside** the locked folder and records
  `retain_until: 2027-12-10`, `deleted: false`
* Josh was alerted **by text only** — flag number and time, no image bytes.
  The alert log was checked for PNG/JPEG magic and contains neither.

The case was then replaced with a scene that contains no people and no
ambiguous silhouettes (a sailboat on a misty lake). The blocked render stays
on disk as evidence; it is simply not shipped.

---

## 7. Maestro

`video_service.MaestroBackend` probes Maestro at `127.0.0.1:42026` at runtime
rather than assuming. Result on this node:

```
maestro is healthy but exposes no video generation API
(image-only studio: /api/openvino-generate + sd-vulkan txt2img/img2img)
```

Maestro's route table has **no** video endpoint — it is the Pinokio
"Uncensored Local Studio" image app. Its `/api/health` reports
`build: "text-image-v1"`, which is the same statement from the other side.

So the seam exists and the probe is honest about it: `available()` returns
`(False, reason)` with the evidence, and `resolve_backend()` raises with that
reason rather than silently falling back to something else. If a
video-capable Maestro ever appears, `MaestroBackend.submit()` is where it
plugs in — the service already routes through `resolve_backend()`.

**ComfyUI is the video backend.**

---

## 8. Verification — what "success" means here

A file on disk is not proof. Every video must pass all of these:

**Container / codec (from `ffprobe`, after the fact):**
`codec_name == "h264"`, `pix_fmt == "yuv420p"`, width and height exactly as
requested, `nb_frames` exactly as requested, `duration` within 0.25 s of
`frames / fps`, `r_frame_rate` as requested.

**Not a black frame:**
measured on the **peak** brightness (`YMAX`), not the mean. In yuv420p
**limited** range — which is what ffmpeg writes by default for h264 —
black is **Y=16, not Y=0**. A mean-luminance threshold of 5 would happily
pass a completely black clip. Measured on this node: a black clip sits at
exactly `YMAX=16`, real content reaches `YMAX=231–253`. The threshold is
`YMAX > 40`.

**Not a frozen still:**
the sha256 of every decoded frame is compared. A still video has exactly one
unique hash. The check requires `unique_frame_hashes >= 2` and
`all_frames_identical == False`.

**Actually moving — measured as MOTION, not as brightness:**
`ffmpeg -vf "tblend=all_mode=difference,signalstats"` differences each frame
against the previous one, so the number is *how much the picture changed*,
not how bright it is. The criterion is the **fraction of consecutive pairs
that changed** (>= 75%).

> **Why not the luminance delta.** An earlier version of this check used
> `max(YAVG) - min(YAVG) > 0.5`. That is a *brightness* test wearing a
> *motion* test's clothes, and it produced a false negative on a real,
> correct render: a lighthouse at dusk has a near-constant mean luminance
> (the subject does not change the overall exposure) while the water churns
> and the beam sweeps. That clip measured `YAVG 70.82 → 71.23` — a delta of
> 0.41, below the threshold — so a genuinely moving video was reported as
> frozen. The `tblend=difference` measurement of the same clip gives
> `YMAX 76–184` on every one of its 24 frame pairs: unambiguously moving.
>
> The max-only form of the motion test is *also* too weak: re-encoding a
> still produces a few large one-off differences at the block edges, which
> look like motion. Hence the fraction, not the maximum.

**Not pure noise:** pure noise passes the luminance checks but produces
all-distinct frame hashes with no coherent structure. That case is caught by
the visual check — the frames are inspected, not just measured.

### The checks can say NO

A detector that only ever passes is not a detector. `tests/test_video_service.py`
builds two synthetic negative controls with ffmpeg and asserts they are
**rejected**:

| Control | Built from | Must fail |
|---|---|---|
| a black clip | `color=c=black` | `not_black` |
| a frozen clip | one frame concatenated 25× with `-c copy` (bit-identical) | `frames_vary`, `all_frames_identical` |

The frozen control is built with the **concat demuxer and `-c copy`** on
purpose. Re-encoding a still produces small per-frame differences at the
block edges, so a re-encoded "frozen" clip is not actually frozen — it has
21–25 distinct frame hashes and a handful of large one-off differences. With
a bit-identical control the motion signal is exactly 0 in all 24 pairs.

**Judge cleared:** the first frame returned `safe: true` with a reason.

**Provenance complete:** every required sidecar field is present and
non-empty.

The suite writes `outputs/test_report.json` with the per-case checks and
`outputs/<name>.probe.json` with the raw ffprobe and variance numbers.

---

## 9. Running inside the platform

The video leg is wired into the platform's job queue at
`C:/STUDIO-4070TI/inhouse-platform/platform/leg_adapters/video.py`. A real
platform job was submitted and verified end to end:

```
POST /jobs  {"kind":"video","model":"ltxv-2b-0.9.8-distilled-fp8.safetensors",
             "params":{"prompt":"...","video_mode":"t2v","width":512,
                       "height":512,"length":25,"fps":24,"seed":5150}}
-> job_a9fbcc4203844c5baad2503e62314f7e   status: succeeded
```

The artifact landed at
`artifacts/video/<job_id>/video-2bf460fbf3ba5311-s5150.mp4` with the
canonical sidecar beside it, and the DB row carries the full flat
provenance.

### Two integration bugs this exposed (both fixed)

**1. The platform overwrites the leg's sidecar.** The server writes its own
canonical `.provenance.json` next to the artifact, over the leg's. Anything
the leg measured has to be carried through the **adapter** or it is lost —
which is exactly what happened to the ffprobe facts. The adapter now folds
`deliverable.ffprobe` and `deliverable.frame_variance` into the `video`
block it hands the server.

**2. A killed ffmpeg looks like a bad file.** Two platform jobs failed with
`ffmpeg failed: ...` and an **empty** stderr. The input files were fine —
the same command on the same file succeeded by hand. An ffmpeg exit with no
stderr is not a decode error; it is the signature of a **killed process**.
The cause was the platform server itself being torn down mid-job (its parent
worker was reaped), taking the ffmpeg child with it.

`run_ffmpeg()` now distinguishes the two cases:

* **stderr present** → a real ffmpeg error (bad input, bad filter). Not
  retried; it would fail identically three times.
* **stderr empty, nonzero exit** → the process was killed. Retried (3
  attempts, backing off), because the input file is unchanged and the
  failure says nothing about its content.

The same empty-stderr-is-a-kill rule is why the platform's job log said
`LegError: video generation failed: ffmpeg failed:` with no diagnostic
afterwards: the message now says what actually happened.

---

## 10. Known limits

* **The distilled model is the only LTXV on this node.** There is no 13B
  checkpoint, so no 1080p path. The 2B distilled at 768×512 is the ceiling.
* **No audio.** `LTXV` here is video-only; the checkpoint has no audio branch
  (`model_detection.py:439` picks `ltxav` only when
  `audio_adaln_single.linear.weight` is present, and it is not). The
  normalized mp4 is `-an`.
* **The judge sees the first frame only.** That is the lane's rule for a
  video, and it is what the task asked for. A mid-clip frame that violates
  the rule would not be caught by the first-frame check.
* **The `Maestro` backend is a seam, not a second implementation.** See §7.
* **Image-to-video anchors the first frame hard** at `strength: 1.0`. Drop it
  to `0.15`–`0.4` to let the model move the anchor more.
