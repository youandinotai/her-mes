# Routing and bind ownership

Which loopback endpoints the adult lane uses, who actually publishes each port, and
where LAN exposure is configured. Verified on STUDIO-4070TI by `netstat` plus
per-PID command-line inspection.

## Endpoint map

| Purpose | Use | Never use |
|---|---|---|
| Studio UI / settings | `http://127.0.0.1:42019/#/settings` | LAN IPs, `*.trollz1004.localhost` |
| Studio REST API (what the MCP talks to) | `http://127.0.0.1:42020/api/*` | `42019.localhost` — frontend SPA-fallback routes |
| Image backend | `http://127.0.0.1:8080` (A1111-style `/sdapi/v1/txt2img`) | — |
| Safety judge | `http://127.0.0.1:11434` (ollama `robit/ornith-1.5-obliterated:9b`) | — |
| Neutral HTTPS aliases | `42019.localhost`, `uncensored-local-studio.localhost` | `42019.trollz1004.localhost`, `uncensored-local-studio.trollz1004.localhost` |

Adult traffic is loopback-only, so an adult render is never reachable from another
device on the network. The MCP already targets `127.0.0.1:42020`. Never hand the user
a LAN URL for an adult render, and never put one into a skill, screenshot, or share
message. The `*.trollz1004.localhost` aliases belong to the clean lane.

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
Verified: `curl http://192.168.0.74:42020/api/health` → `200`,
`curl http://192.168.0.74:42020/api/outputs` → `200`.

**Both levers sit outside Hermes:**
- the API exposure is Pinokio's route config (the LAN / QR-code toggle in its UI);
- the judge exposure is ollama's `OLLAMA_HOST`.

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
