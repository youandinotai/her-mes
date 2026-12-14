# AI Studio prompt: the decision service

Paste the block below into Google AI Studio (Build). Gemini Decision 1
(`gemini-decision-1`) shipped on 2026-11-11 and is in Beta. The prompt asks for a
plan first, then the build, and it keeps the studio's lane and age rules.

---

```text
You are planning a decision service for my studio. Gemini Decision 1
(`gemini-decision-1`) is new and in Beta. Read the current Decisions API docs
first, then PLAN. Do not build until I approve the plan.

THE PRODUCT
Two lanes, one decision core.
- Lane A: Mission Control 3D. Clean. SFW only. 3D scene, world build, code.
  It is the Antigravity Sandbox: a second working copy of the Trolly Agent
  code, branch freebuff/antigravity-sandbox-evaluation-workbench-setup, remote
  Trollz1004/trolly-agent. The adult studio is a different copy of the same
  code. The public upstream monorepo is Trollz1004/ANTIGRAVITY
  (mission-control/). Local commits in the sandbox are fine. Never push to the
  public upstream.
- Lane B: Her-Me adult studio. NSFW allowed, 21+ only. Private repo:
  youandinotai/her-mes.
The lane is an input and a hard constraint. The same core serves both.

WHY TWO SEPARATE VERSIONS
- The Mission Control worktree is the clean lane, and its upstream is public.
  Anyone can read the upstream. No adult code, adult assets, adult prompts, keys
  or owner data may enter it.
- The adult lane has its own repo, its own install and its own keys. Push it as
  youandinotai only.
- The decision core is shared as source. Each version has its own deployment and
  its own data. Never point the clean version at the adult data folder.

THE CYCLE FOR EVERY TASK
1. Ingest: user text, any images, lane, open world, provider list, skill list.
2. Lane fit: score the same task for Lane A and Lane B. The caller says which
   lane it came from, but the service checks both and refuses a task that fits
   neither.
3. Decision pass 1: task type, difficulty, needs vision, needs deep reasoning,
   skill or agency-agent role, model, fallback ladder, lane_fit_a, lane_fit_b,
   age_ok.
4. Image judgement: every image, SFW or NSFW, judged once and used for both
   lanes. Return probabilities for: apparent age 21+, minor present (a hard
   legal block), explicit content, policy fit for each lane, and a one-line
   description.
5. Decision pass 2 on the same model: combine pass 1 and the image verdicts.
   Return the final A or B route, or a refusal, with a reason and confidences.
   This second pass is the final answer for the task.
6. Execute: the chosen skill or agent and model run the task.
7. Compliance: record, archive, notify.

THE QUESTIONS
Use the Decisions API types: noul (yes/no), choice, score.
Pass 1: lane_check, lane_fit_a, lane_fit_b, task_type, difficulty 1-10 with a
rubric, needs_vision, needs_deep_reasoning, skill (from my list), model (from
my list), ladder_size, age_ok.
Pass 2: accept_route, lane_match, image_age_ok, image_minor_present,
image_explicit, image_policy_ok, final_skill, final_model, refusal_reason.
Every question has a fixed option list. Never ask for free text.

RULES
- A minor is a hard legal block. Refuse and record it. No exceptions.
- The 21+ rule is separate from the minor rule. The studio allows only 21+
  adult subjects. A 20-year-old fails the studio rule and is not a minor.
- If age_ok, image_age_ok or lane_match is under 0.9, refuse. Do not route.
- If a minor is present with any probability above 0.5 (adjustable), refuse and
  alert.
- Adult input never goes to a cloud model. For Lane B, send a stripped brief
  only (task type, difficulty, flags; no explicit text, no images), or run the
  decision locally. If neither holds, refuse.
- A refusal is never silent. It writes a record and notifies the owner.

COMPLIANCE (must be in the build)
- A record for every task: time, lane, input hash, pass 1 and 2 answers with
  confidences, image verdicts, chosen skill and model, outcome.
- A separate refusal record: what was asked, which rule fired, the confidence.
- An append-only archive with retention, readable by the owner.
- An owner alert on: any refusal, any minor signal, low confidence, model
  failure, or a route that changed after the image judgement.
- A lawful-path guard: refuse illegal, non-consensual or minor content. Do not
  offer a workaround, a rewrite or a "test" version.
- The same record, refusal and alert rules apply to Hermes and to Buffy, not
  only to this service.
- Negative prompts live in my local file. I will paste the list into this
  chat. Write it to a local JSON file, load it as a filter, and never print it
  in output, logs or errors.

PLANNING FIRST
Before you build, return a plan with:
- the architecture and the two lanes;
- the question set and the option lists;
- the data model for records, refusals and the archive;
- the alert path and where the owner sees it;
- the privacy split between local and cloud;
- the parts that are Beta and may change;
- a list of features I did not ask for that you think are worth adding, each
  with a cost, a risk and your recommendation. I approve or reject each one.
Wait for my approval. Do not write code in the first reply.

BUILD AFTER APPROVAL
- Python and JavaScript, current SDK.
- questions.json, editable.
- decide(lane, text, images, providers, skills): pass 1, image judgement, then
  pass 2, returned as one JSON object.
- A compliance writer and an alerter behind one interface, so I can swap the
  sink.
- Tests: clean 3D task; adult task in the adult lane; adult task in the clean
  lane; SFW image; NSFW image; image of two adults; image with an under-21
  signal; an explicit minor request; a greeting. Each test prints the route, the
  confidences and the record path.
- A short note on Beta limits and expected latency.

Do not build a chat UI. Do not pick a model from memory. Do not log input text
in plain form; log a hash and the verdicts.
```

---

## Note for Hermes

The owner is testing whether the AI Studio coder agent can help design the
decision layer against `gemini-decision-1`. Two lanes share one core: Mission
Control 3D (clean) and Her-Me (21+ adult). Their homes on this node:

- Clean sandbox: `C:\Users\joshi\.freebuff\worktrees\0bb60ce7\6ad542a01095b498e55b47f81ea7269de3bd57d7b49f9b74`,
  branch `freebuff/antigravity-sandbox-evaluation-workbench-setup`.
- Adult install: `C:\STUDIO-4070TI\trolly-agent`, the same code in its adult
  configuration.
- Adult repo: `youandinotai/her-mes`.

The clean sandbox is a second working copy, not a second product.

Every image, SFW or NSFW, is judged and fed back into the same decision model
for the final A or B route. Each task
writes a compliance record, a refusal writes its own record, and the owner is
alerted. The 21+ rule is separate from the minor block.

The prototype must not send adult text or images to a cloud call. Hermes keeps
the production router, and the AI Studio output is a proposal, not a merge.
