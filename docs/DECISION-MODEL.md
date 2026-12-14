# The decision model: brainstorming with reasoning and vision

Owner's ask, 2026-12-14: a decision model that brainstorms and is intelligent,
with advanced reasoning and vision. He points at Gemini's decision model and
says Panda Router's use of it is too small.

## What a decision model is

- **Verified:** a decision model scores a closed set of answers in one pass. It
  does not write text or hold a conversation.
- **Verified:** Gemini Decision 1 (`gemini-decision-1`) takes text, images,
  audio, video and PDFs, up to 262,144 tokens, and answers up to 1,000 yes/no,
  single-choice or rubric questions per call. It returns calibrated
  probabilities, has zero output tokens, and costs $0.10 per million input
  tokens. It is on Vercel AI Gateway as `google/gemini-decision-1`.
  Sources: blog.google, the Gemini API docs, the Vercel changelog (all
  2026-11-11).
- **Verified:** other decision models exist: OpenAI's Decisions API on GPT-6
  Luna, TypeSafe Jev, and Amazon Strands Decider. Google's Agent Development Kit
  added a classifier API for them on 2026-12-10.
- **Verified:** Panda Router is a 31 MB ONNX text profiler with about 65 model
  cards. It answers in 10 to 25 ms on a CPU. It is a good model, with a small
  scope.

## The limit to design around

A decision model cannot brainstorm. It can decide that this turn is a
brainstorm, which model should run it, which skill to load, and whether vision
is needed. Then a reasoning model does the work.

So the platform needs two layers, not one:

1. **Decision layer, about 200 ms.** Closed questions: which lane, what task
   type, how hard (1 to 10), does it need vision, does it need deep reasoning,
   which skill, which model, what fallback.
2. **Reasoning layer.** The picked model, with vision, writes the answer or the
   plan.

## What "smarter than Panda" means here

- Vision in the decision input, not only text.
- A skill or agent option set. Agency Agents roles and the installed skills are
  the menu.
- An escalation ladder when the first pick fails.
- Outcome logging, so the pick calibrates to this owner over time.
- A written reason for the pick, one or two lines, shown in the UI.
- Two budgets: a fast route (about 200 ms) and a deep plan (1 to 3 s on the
  4070 Ti).

## Where the lanes live

- **Clean sandbox (Mission Control 3D):**
  `C:\Users\joshi\.freebuff\worktrees\0bb60ce7\6ad542a01095b498e55b47f81ea7269de3bd57d7b49f9b74`,
  branch `freebuff/antigravity-sandbox-evaluation-workbench-setup`, remote
  `Trollz1004/trolly-agent`. Local commits are fine. The public upstream is
  `Trollz1004/ANTIGRAVITY` (`mission-control/`); never push to it.
- **Adult install:** `C:\STUDIO-4070TI\trolly-agent`, the same Trolly Agent
  code in its adult configuration, described in `PROMPT_HANDOFF.md`.
- **Adult repo:** private `youandinotai/her-mes`. 21+ only.

The router code is shared as source. The deployments, data and keys are not.

## Privacy, and the adult lane

Gemini Decisions is a cloud call. It sends the input to Google. The adult lane
must not ship adult text or images to a cloud decision model.

Pick one before code:

- run the decision layer locally, as a small vision model on the 4070 Ti; or
- send a stripped brief that carries no adult content.

## Where it would wire

- **Agent:** `runAgent` in `app/server/agent.mjs`.
- **Setup:** a Router card in `app/src/components/SettingsPanel.tsx`, next to
  Harness.
- **Server:** one `decide()` module with a local path and a cloud path, so the
  lane can choose. It returns `{ model, skill, reason, ladder }`.

## Questions before code

1. Local or cloud decision layer for the adult lane?
2. Which model runs the deep brainstorm: Gemini, Kimi, MiniMax, or a local one?
3. Does the router pick a skill too, or only a model?
4. Is a 1 to 3 s plan acceptable before the first token?

## Check after the work

- The router returns a model, a skill and a reason.
- The adult lane never calls a cloud decision model with adult text or images.
- A failed pick escalates to the next rung and logs the outcome.
