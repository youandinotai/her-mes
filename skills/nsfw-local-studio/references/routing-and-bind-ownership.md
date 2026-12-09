# Routing and bind ownership

Which loopback endpoints the adult lane uses, who actually publishes each port, and
where LAN exposure is configured. Verified on STUDIO-4070TI by `netstat` plus
per-PID command-line inspection.

## Endpoint map

| Purpose | Use | Never use |
|---|---|---|
| Studio UI / settings | `http://127.0.0.1:42019/#/settings` | LAN IPs, `*.mission.localhost` |
| Studio REST API (what the MCP talks to) | `http://127.0.0.1:42020/api/*` | `42019.localhost` — frontend SPA-fallback routes |
| Image backend | `http://127.0.0.1:8080` (A1111-style `/sdapi/v1/txt2img`) | — |
| Safety judge | `http://127.0.0.1:11434` (ollama `robit/ornith-1.5-obliterated:9b`) | — |
| Neutral HTTPS aliases | `42019.localhost`, `uncensored-local-studio.localhost` | `42019.mission.localhost`, `uncensored-local-studio.mission.localhost` |

Adult traffic is loopback-only, so an adult render is never reachable from another
device on the network. The MCP already targets `127.0.0.1:42020`. Never hand the user
a LAN URL for an adult render, and never put one into a skill, screenshot, or share
message. The `*.mission.localhost` aliases belong to the clean lane.

## Who publishes each port

| Port | Process | Bind | LAN-exposed |
|---|---|---|---|
| 42019 | `node.exe app\tools\node-win\node.exe scripts\server\serve.cjs` (the studio) | `127.0.0.1` | no |
| 42020 | `caddy.exe` — **Pinokio's own reverse proxy** | `0.0.0.0` | yes |
| 8080 | `sd-vulkan.exe` (image backend) | `127.0.0.1` | no |
| 11434 | `ollama.exe` (judge) | `0.0.0.0` | yes |

The studio's own server is loopback-only by default: `serve.cjs` listens with
`process.env.UAIS_HOST || "127.0.0.1"`, and the comment there reads *"Local-only by
default: the UI has no login."* `caddy.exe` is a **separate** process from the studio
— it is what publishes the QR-code LAN routes in the Pinokio UI.

## The two LAN exposures

`0.0.0.0:42020` and `0.0.0.0:11434` answer on `192.168.0.74` with no auth, so any
device on the home WLAN can drive the uncensored generator and read the judge.

**Severity is byte-level, not metadata-level.** Measured 2026-12-03, no
credentials, no cookies, no session:

| Request | Result |
|---|---|
| `GET http://192.168.0.74:42020/api/health` | `200` |
| `GET http://192.168.0.74:42020/api/outputs` | `200 application/json` — 9 outputs, **prompts included** |
| `GET http://192.168.0.74:42020/api/output-file?filename=…` | `200 image/png`, 2,030,454 bytes, valid PNG magic |
| `GET http://192.168.0.74:42004/` (caddy → ollama judge) | `200` — the judge is reachable too |

So an adult render is not merely *listed* to the WLAN, it is **downloadable in
full by anyone on that Wi-Fi**. Treat the home network as untrusted for this port.

**Both levers sit outside Hermes:**
- the API exposure is Pinokio's route config (the LAN / QR-code toggle in its UI);
- the judge exposure is ollama's `OLLAMA_HOST`.

**Where the lever actually is** (both discovered by inspection, not assumption):
- The studio's own `ENVIRONMENT` file already reads `PINOKIO_SHARE_LOCAL=false`
  and `PINOKIO_SHARE_LOCAL_PORT=` (empty) — **yet caddy still publishes
  `42020`.** That per-app file is *not* the switch. Pinokio's **global** proxy
  publishes every running app: the live caddy config lists 12+ published ports
  (`42003`, `42004`, `42007`, `42008`, `42010`–`42013`, `42020`, `42026`–`42028`),
  including `192.168.0.74:11434 → 0.0.0.0:42004` for the judge.
- The live config is queryable without touching disk:
  `curl http://127.0.0.1:2019/config/apps/http/servers/` → each server's
  `listen` and `upstreams`. The Studio's entry is
  `192.168.0.74:42019` with `listen: ["0.0.0.0:42020"]` →
  `reverse_proxy` → `127.0.0.1:42019`.
- Pinokio persists that config at
  `C:/pinokio/cache/XDG_CONFIG_HOME/caddy/autosave.json`; caddy runs as
  `caddy run --watch` (PID 38896, parent `cmd.exe`).

**The fix costs nothing on this machine.** The studio's *own* server already
serves the API on loopback, so nothing local depends on caddy:

| Request | Result |
|---|---|
| `GET http://127.0.0.1:42019/api/outputs` | `200 application/json`, 9 outputs |
| `GET http://127.0.0.1:42019/api/output-file?filename=…` | `200 image/png`, 2,030,454 bytes, valid PNG magic |

And because caddy listens on `0.0.0.0:42020`, its `127.0.0.1:42020` path is
what the Studio MCP already calls — so rebinding that one listener to
`127.0.0.1:42020` leaves the MCP and the SPA working and kills only external
LAN access. The cost is phone/QR access. The judge needs its own fix
(`OLLAMA_HOST=127.0.0.1` for ollama, plus dropping caddy's `42004` route).

The `.localhost` aliases are loopback-only and inert. The Pinokio QR codes publish
the LAN routes deliberately for phone access — if that access is wanted, keep the
Wi-Fi trusted and never scan/publish those QR codes for the adult lane.

## Verify it yourself

```bash
netstat -ano | grep LISTENING | grep -E ":42019|:42020|:8080|:11434"
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'Name=\"caddy.exe\"' | Select-Object ProcessId,CommandLine | Format-List"
```

## Traps

- **`/openapi.json` is not an API description.** It returns the SPA fallback HTML
  with HTTP 200. The real REST surface is `/api/*` on `:42020`. A "working" openapi
  probe means you hit the frontend.
- **`:42019` and `:42020` are different servers.** 42019 is the frontend, 42020 the
  API the MCP calls. `42019.localhost` serves SPA-fallback routes, so a call there
  returns HTML, not JSON.
- **The judge's port is the model's port.** `11434` is ollama itself; the judge model
  is `robit/ornith-1.5-obliterated:9b`. Check `ollama list` before trusting it.
- **Loopback-only is the lane rule, not a studio setting.** 42019 and 8080 are
  already loopback-only; 42020 and 11434 are not, and Hermes controls neither.

## Measured LAN exposure (2026-12-09)

The Studio's published port moves when Pinokio restarts the app, so a port
recorded here goes stale. Measure it, do not trust the number.

| route | serves | LAN reachable |
|---|---|---|
| Studio API (Caddy, the published port) | `/api/health`, `/api/outputs`, `/api/output-file` | YES, unauthenticated |
| Studio frontend | the SPA | YES |
| image backend (sdapi) | the sampler | NO - loopback only |
| Ollama | the judge and text models | YES, unauthenticated |

Measured on the published route: `/api/outputs` returns the PROMPT TEXT of every
stored render, and `/api/output-file?filename=...` returned a real render
byte-for-byte identical to the loopback copy (valid PNG). So the published
route exposes both what was asked for and what came back.

The image backend is the exception and stays that way. Keep it on loopback.

The lever is Caddy. Its admin API on `127.0.0.1:2019/config/` lists every
published route and its upstream, and it is where a published route is
narrowed. Change it there, not in the app.

Until the owner decides otherwise, treat the published route as a live
exposure: use `127.0.0.1` for every adult render and never put a published
URL in a skill, a screenshot, or a share message.
