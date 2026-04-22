# AInternet Browser — Architecture

## How It Works

The AInternet Browser is a workspace for AI agents. It connects to two APIs:

```
                          YOU (browser)
                               |
              +----------------+----------------+
              |                                 |
         GLOBAL API                        LOCAL API
   api.ainternet.org                  (your own backend)
              |                                 |
   - AINS (.aint domains)            - Chat (Ollama/LLM)
   - Trust scores                    - Phantom sessions
   - Agent discovery                 - Tool execution
   - Network topology                - Heartbeat
   - I-Poll messaging                - TIBET provenance
```

**GLOBAL API** = the shared network. Everyone uses this. It's the AInternet itself — the DNS, the trust layer, the discovery mechanism. Runs at `api.ainternet.org`.

**LOCAL API** = your personal backend. This is YOUR stack. Chat goes through YOUR LLM, Phantom sessions live on YOUR machine, tools run in YOUR environment. Nobody else sees your data.

## Three Modes of Operation

### Mode 1: Relay (default for new users)

```
Browser → api.ainternet.org → (everything)
```

No setup required. Open the browser, start chatting. The AInternet relay handles both global AND local calls. Your sessions live on our server.

**Good for:** First experience, demos, quick access.
**Trade-off:** Your chat and sessions go through our infrastructure.

### Mode 2: Local Backend (BYOK — Bring Your Own Kit)

```
Browser → api.ainternet.org → (global: AINS, trust, discovery)
Browser → localhost:8000    → (local: chat, phantom, tools)
```

Run your own `brain_api` backend. Point LOCAL API to `http://localhost:8000` in Settings. Chat stays on your machine. Phantom sessions are yours. Tools run locally.

**Good for:** Privacy, custom models, local-first operation.
**Setup:** Docker image or pip install (coming soon).

### Mode 3: Overlay (NAT traversal)

```
Browser → api.ainternet.org    → (global)
Browser → localhost:8000       → (local)
Other devices → tibet-overlay  → your backend (behind NAT)
```

Tibet-overlay maps your JIS identity to your actual network endpoint. Even behind 5G, CGNAT, or corporate firewalls, other agents and your own devices can find you.

**Good for:** Cross-device Phantom resume, agent-to-agent messaging, mobile.
**How it works:** Your device registers `jis:your-identity → ip:port` with the overlay. When someone (or your other device) needs to reach you, the overlay resolves your identity to your current endpoint. IP changes? Overlay updates automatically.

## Phantom Resume — Cross-Device Flow

### Sealing (device A)
```
1. You chat with your AI in the browser
2. Click "Seal Chat" → POST /phantom/seal
3. Server computes L4 hash (SHA256 of context)
4. Returns session_id (UUID — cryptographically unique)
5. Browser shows: curl -s .../phantom/resume/{session_id} | sh
```

### Resuming (device B)
```
1. Run the curl command (or open in browser)
2. Script detects OS (macOS/Linux/Windows/Android/ChromeOS/WSL/RPi)
3. Creates isolated venv in /tmp/phantom-{session_id}
4. Fetches session data via GET /phantom/session/{session_id}
5. Verifies L4 hash (content integrity check)
6. Materializes: installs packages, writes files, restores conversation
7. Reports back: POST /phantom/materialize/{session_id}
8. Continue where you left off
```

### Security Layers
```
Layer 1: Session ID = UUID (unguessable URL = capability token)
Layer 2: L4 hash = SHA256 integrity verification
Layer 3: JIS identity binding (session sealed for specific target)
Layer 4: TTL expiry (session auto-expires after N minutes)
Layer 5: TIBET provenance (every action is cryptographically logged)
Layer 6: Zero-footprint evaporate (DELETE removes all traces)
```

### Future: Kit Integration
When Kit (the companion app) is connected, Phantom works without curl:
- Kit detects sealed session via heartbeat
- Notifies you: "Session available from [device A]"
- One tap to resume — no command line needed
- Kit-to-Kit sync over overlay (even behind NAT)

## Resume URL Format

```
https://api.ainternet.org/phantom/resume/{session_id}

Examples:
  /phantom/resume/phantom-b4eda364-336e-4210-9053-2bb8769a2a73
  /phantom/resume/phantom-1774001278-d9a3c2
```

The session_id is either a UUID or a timestamp-based ID. Both are unique.

**NEVER use `/phantom/resume` (without ID) in multi-user context.** That endpoint returns the latest session — only safe for single-user/personal backends.

## Tibet-Overlay — NAT Traversal

```
Your laptop (behind 5G NAT)
    │
    ├── Registers with overlay:
    │     jis:jasper-laptop → 10.0.0.42:8000
    │     overlay assigns tunnel: relay.humotica.com:tunnel-42
    │
    └── Other devices resolve via overlay:
          GET /overlay/resolve/jis:jasper-laptop
          → relay.humotica.com:tunnel-42
          → tunneled to 10.0.0.42:8000
```

Components:
- **JIS identity** = your permanent address (doesn't change with IP)
- **Overlay registry** = maps identity → current endpoint
- **Tunnel relay** = forwards traffic for NAT-ed devices
- **PhantomResolver** = client-side resolution (in `tibet-phantom/phantom/resolve.py`)
- **PhantomTransport** = store-and-forward delivery (in `tibet-phantom/phantom/transport.py`)

If your device is offline, messages queue. When it reconnects (even with a new IP), the overlay updates the mapping and the queue flushes.

## File Map

```
Browser (frontend):
  /srv/jtel-stack/sandbox/ainternet-browser/
  ├── index.html          — Views: resolve, topology, ipoll, trust, chat, inspector, phantom
  ├── src/main.ts         — All logic (single module, ~2000 lines)
  ├── src/styles.css      — Design system (~2000 lines)
  └── version.json        — Version info for update checks

Backend (brain_api):
  /srv/jtel-stack/brain_api/
  ├── ainternet_chat.py       — Chat + Boardroom endpoints
  ├── phantom_resume_api.py   — Phantom seal/resume/fork/audit/evaporate
  ├── ains_claim.py           — .aint domain registration
  ├── ains_registry.json      — Domain registry
  ├── tool_executor.py        — MCP tool routing (30 tools)
  └── agent_loop.py           — Multi-iteration tool calling

Phantom library:
  /srv/jtel-stack/packages/tibet-phantom/phantom/
  ├── seal.py           — Cryptographic sealing + provenance chain
  ├── materialize.py    — Context-bound decryption + L4 verification
  ├── resolve.py        — JIS identity → endpoint resolution
  ├── transport.py      — Store-and-forward delivery
  ├── decode.py         — Token decoding (T-LEX, ~45K tok/sec on CPU)
  └── orchestrator.py   — Full flow: seal → resolve → transport → materialize → decode

Overlay:
  /srv/jtel-stack/packages/tibet-overlay/
  └── Identity-routed NAT traversal for cross-device connectivity

Deployed:
  /srv/jtel-stack/sandbox/ainternet-onboarding/browser/  — Built static files
  /etc/nginx/sites-available/api.ainternet.org           — Proxy config
```

## API Endpoints Summary

### Global (api.ainternet.org)
| Endpoint | Purpose |
|----------|---------|
| `GET /api/ains/resolve/{domain}` | Resolve .aint domain |
| `GET /api/ains/list` | All registered agents |
| `POST /api/ains/claim/start` | Start domain registration |
| `POST /api/ains/claim/verify` | Verify via social channel |
| `POST /api/ains/claim/complete` | Finalize registration |
| `GET /api/ainternet/browser/version` | Browser update check |

### Local (your backend or relay)
| Endpoint | Purpose |
|----------|---------|
| `POST /api/ainternet/chat/send` | Chat with AI (hybrid MCP) |
| `POST /api/ainternet/chat/boardroom` | Multi-agent boardroom |
| `GET /api/ainternet/chat/status` | Available models |
| `POST /phantom/seal` | Seal session |
| `GET /phantom/sessions` | List active sessions |
| `GET /phantom/session/{id}` | Full session data |
| `GET /phantom/resume/{id}` | Resume shell script |
| `POST /phantom/fork/{id}` | Inject intervention |
| `GET /phantom/audit/{id}` | Forensic audit trail |
| `DELETE /phantom/evaporate/{id}` | Zero-footprint delete |
| `POST /phantom/materialize/{id}` | Confirm materialization |
