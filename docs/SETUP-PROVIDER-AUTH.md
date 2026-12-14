# Setup page: provider sign-in handoff

Notes for Hermes. The owner wants the Setup page to sign in to providers with a
browser login, not only a pasted key. Some of this is his plan, not code that
exists yet. Each item says which it is.

## What the app has now

- The Setup tab is `app/src/components/SettingsPanel.tsx`. A provider has a
  label, a base URL, a model, an API key and a kind (`openai` or `ollama`).
- Keys live on the server in `app/data`, which is gitignored. The server sends
  only `hasKey` to the browser (`publicProvider()` in `app/server/index.mjs`).
- Default models are in `app/server/store.mjs`: Kimi K3.1 Pro and MiniMax M3 as
  cloud entries, both through the Ollama host.
- The image studio defaults to `https://api.x.ai/v1` with
  `grok-imagine-image-2.0`. The key is empty until someone sets it.
- Public image prompts are preset-only (`IMAGE_PRESETS` in
  `app/server/index.mjs`). Owner access can test a custom prompt.
- The server listens on `127.0.0.1` by default. `HM_LAN=1` exposes it. The owner
  then needs `HM_ADMIN=1` or `HM_ADMIN_KEY`.

## What the owner wants next

- **Grok image** is part of the Hermes agent. He wants to sign in with the xAI
  account, the same way OpenAI is used for voices in the cloud path, instead of
  pasting a key.
- **The Hermes subscription** has many features, tools, skills and plugins. He
  wants one sign-in state that all of them share.
- **OmniRoute** runs on the other node at `http://192.168.0.15:20128/v1` (see
  `skills/lane-nsfw/SKILL.md`). Most of its providers use browser sign-in. This
  node has little set up and few accounts signed in.
- **OpenCode** is a possible provider and harness. He thinks Hermes can use
  OpenCode as the harness, with the DeepSeek harness (browser based) and Ollama
  behind it. OpenCode has already built a lot of the repo and URL features.
- **Ollama** stays the local path: the two cloud models through the Ollama host,
  and local models on the 4070 Ti 12 GB and the 3070 8 GB.
- He says Hermes has a skill named **hermes agent authoring** and can edit his
  own config with it. So the config side is Hermes' job; the studio side is the
  Setup page.

## Where to wire it

- **UI:** `SettingsPanel.tsx`. The `Draft` type, the Add endpoint form and the
  provider rows. A sign-in row would sit next to the key field.
- **API:** the provider routes in `app/server/index.mjs` and the defaults in
  `app/server/store.mjs`. Store a token the same way as a key: server only.
- **Agent:** `runAgent` in `app/server/agent.mjs` speaks OpenAI-compatible chat.
  OpenCode needs an OpenAI-compatible base URL, or a small adapter.
- **Image:** `generateImage` in `app/server/assets.mjs` reads
  `db.studio.image`. A sign-in would fill that key on the server.

## Rules that must not break

- No key or token in the browser, in git, or in logs.
- The 21+ gate and the NSFW lane stay.
- Public image prompts stay preset-only.
- Owner access stays loopback-only unless `HM_ADMIN=1` or `HM_ADMIN_KEY` is set.

## Questions to settle before code

1. Which sign-in flow does each provider allow: redirect OAuth, device code, or
   a browser cookie handoff?
2. Can OpenCode serve an OpenAI-compatible endpoint, or does it need an adapter?
3. Does the Hermes subscription give an API token, or only a logged-in session?
4. Which host owns OmniRoute now? `192.168.0.15` was offline on 2026-12-14.

## Check after the work

- `cd app && npm run build` passes.
- The Setup tab lists every provider and says signed in or not signed in.
- `GET /api/providers` never returns a key or a token.
- A signed-in image call reaches `grok-imagine-image-2.0`.
- A signed-out user still gets only the preset images.
