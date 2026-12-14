# Setup page: provider sign-in handoff

Notes for Hermes. Facts marked **Verified** were read in this repo on
2026-12-14. Everything else comes from the owner and must be checked before it
becomes code.

## What exists now

- **Verified:** the Setup tab is `app/src/components/SettingsPanel.tsx`. A
  provider has a label, base URL, model, API key and a kind (`openai` or
  `ollama`).
- **Verified:** the Grok image card already exists in
  `app/src/components/SafetySettings.tsx:114-138`. It has base URL, model and an
  xAI key field. It saves through `POST /api/studio/settings`
  (`app/server/index.mjs:841`) to `saveStudioSettings`
  (`app/server/assets.mjs:540-558`), which stores `imageApiKey`,
  `imageBaseUrl` and `imageModel`.
- **Verified:** the image defaults are `https://api.x.ai/v1` and
  `grok-imagine-image-2.0` (`app/server/store.mjs:291`). The key is empty until
  someone sets it.
- **Verified:** the card tells the user: "Needs an xAI API key. The Grok website
  sign-in cannot be used by the API." (`SafetySettings.tsx:117`, repeated in
  `NodePanel.tsx:561`.) The owner's brief disputes this for his account. Confirm
  before changing the copy.
- **Verified:** keys stay on the server. `publicProvider`
  (`app/server/index.mjs:128`) sends only `hasKey`, and the image settings do the
  same (`app/server/assets.mjs:532`). The store is plain JSON under `app/data`,
  which is gitignored. There is no token, expiry or refresh field.
- **Verified:** public image prompts are preset-only (`IMAGE_PRESETS` in
  `app/server/index.mjs`). Owner access can test a custom prompt.
- **Verified:** the server listens on `127.0.0.1` by default. `HM_LAN=1` exposes
  it. `HM_ADMIN=1` makes every verified session the owner. `HM_ADMIN_KEY` does
  nothing on its own: the key must be sent at sign-in or to
  `/api/admin/unlock`.

## What the owner wants (his claims, not checked)

- **Grok image** is part of the Hermes agent. He wants to sign in with the xAI
  account, the same way OpenAI is used for voices in the cloud path, instead of
  pasting a key. There is no voice or audio route in `app/`; that path belongs to
  Hermes.
- **One Hermes subscription sign-in** should cover his tools, skills and
  plugins. He says they are all auth logged.
- **OmniRoute** runs on the other node at `http://192.168.0.15:20128/v1` (see
  `skills/lane-nsfw/SKILL.md`). He says most of its providers use browser
  sign-in, and that this node has little set up and few accounts signed in. That
  host was offline on 2026-12-14.
- **OpenCode** is a possible provider and harness. He also says the DeepSeek
  harness in OpenCode is browser based and has already built a lot of the repo
  and URL features. Keep the two claims apart.
- **Panda Router** (`aicodeking/PandaOrchestrator`, used by PandaCode) is the
  model router he wants in front of the harness. It runs a 31 MB ONNX profiler on
  the CPU, scores about 65 model cards, and returns a model name and an
  escalation ladder in 10 to 25 ms. It has an HTTP API, a CLI, a Python API and
  an MCP `route_task` tool. Nothing leaves the machine. He wants more than
  this: see `docs/DECISION-MODEL.md` for the reasoning and vision design.
- **Ollama** stays the local path: the two cloud models through the Ollama host,
  and local models on the 4070 Ti 12 GB and the 3070 8 GB.
- He says Hermes has a skill named **hermes agent authoring** and can edit his
  own config with it. The studio side is still the Setup page.

## Where to wire it

- **Image sign-in:** the existing Grok form in `SafetySettings.tsx` and
  `saveStudioSettings` in `app/server/assets.mjs`. Do not add a second key field.
- **Chat providers:** `SettingsPanel.tsx`, the provider routes in
  `app/server/index.mjs`, and the defaults in `app/server/store.mjs`.
- **Agent:** `runAgent` in `app/server/agent.mjs` posts to
  `/chat/completions`. OpenCode needs an OpenAI-compatible base URL, or a small
  adapter.
- **Panda Router:** it is not a chat endpoint. It returns a model name and the
  harness runs that model. Call `/route` (default `panda-router-serve --port
  8765`) or the MCP `route_task`, then send the task to the picked provider. Do
  not add it as an OpenAI-compatible base URL.
- **Token storage:** a browser sign-in gives a token with expiry, refresh and
  revoke. The store has no shape for that yet. Adding it is real work, not a new
  text field.

## Rules that must not break

- No key or token in the browser, in git, or in logs.
- The 21+ gate and the NSFW lane stay.
- Public image prompts stay preset-only.
- Owner access stays loopback-only unless `HM_ADMIN=1` is set, or the owner key
  is presented.

## Questions to settle before code

1. Does the xAI account allow a browser sign-in for API image calls, or only an
   API key? This decides whether the Grok card copy changes.
2. Which sign-in flow does each provider allow: redirect OAuth, device code, or
   a browser cookie handoff?
3. Can OpenCode serve an OpenAI-compatible endpoint, or does it need an adapter?
4. Does the Hermes subscription give an API token, or only a logged-in session?
5. Which host owns OmniRoute now?
6. Which node runs `panda-router-serve`, and on which port?

## Check after the work

- `cd app && npm run build` passes.
- `GET /api/providers` and `GET /api/studio/settings` never return a key or a
  token.
- The Grok card says signed in or not signed in, and a signed-in call reaches
  `grok-imagine-image-2.0`.
- A signed-out user still gets only the preset images.
