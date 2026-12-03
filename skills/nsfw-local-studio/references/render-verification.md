# Verifying a local-studio render

Use after `poll_job` returns `state: "done"`. The judge gates *safety*; nothing
in the pipeline gates *fidelity* to the prompt. You are the fidelity check.

## The three checks

1. **File exists** — `ls -l "C:/pinokio/api/uncensored-local-studio/app/app/outputs/<result.filename>"`.
   Native forward-slash path only; MSYS path translation is off, so `/c/...`
   fails when passed to a native binary.
2. **No new flag** — call `safety_quarantine_status` again, compare `flagCount`
   to the pre-submit value. Equal count means this render is not in quarantine.
3. **Prompt fidelity** — `vision_analyze` on the output path. Ask for the
   subject, framing, lighting, background, and every attribute the request
   named.

## Prompt-fidelity checklist

Compare the render against the request, item by item:

| Requested | What to look for |
|---|---|
| Framing | head-and-shoulders / half body / full body, camera distance |
| Lighting | soft key + fill, direction, hardness of shadows |
| Background | colour, seamless vs contextual, depth of field |
| Hair | length, colour, styling, part |
| Expression | calm, smiling, neutral, intense |
| Age bracket | apparent age vs requested bracket (see below) |
| Wardrobe | garment type, colour, neckline |

## Age brackets on this checkpoint

The checkpoints drift **younger** than the prompt. A request for "mid thirties"
frequently lands in the mid-20s to early-30s range.

Levers that push apparent age up, roughly in order of effect:

- Life-wear cues: "fine lines", "crow's feet", "visible skin texture",
  "subtle nasolabial folds", "mature skin".
- Stated bracket, spelled out: "in her late thirties" beats "mid thirties".
- Realism cues: "unretouched", "natural skin texture", "editorial photograph"
  — these pull the whole render off the smoothed-synthetic look.
- Context: professional or lived-in settings age a face more than a studio
  backdrop does.

Levers that pull apparent age **down** (avoid unless wanted):

- "flawless", "poreless", "perfect skin", "airbrushed".
- Youth-coded wardrobe: crop tops, denim, "fresh-faced".

Never stack age-down terms into a request for an older subject — the render
collapses toward the same default young face regardless of the stated number.

## Reporting

Give the user three things:

1. The absolute output path (plus the loopback URL from `result.outputsUrl`).
2. The judge's `result.reason` **verbatim** — it is a safety verdict, not a
   description of the render.
3. Any fidelity gap you found, in plain language, with an offer to re-render
   and the specific prompt tweak that would fix it.

A judge reason that praises mature features does not mean the age bracket
landed. Report what you saw, not what the judge implied.