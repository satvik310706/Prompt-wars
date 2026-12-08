# AEGIS-Swarm — Autonomous Emergency Response & Supply Chain Logistics Swarm

**PromptWars x NIAT KKH Submission — PS 02**  
**Live Deployment:** [https://prompt-wars-jet.vercel.app/](https://prompt-wars-jet.vercel.app/)  
**Public Repository:** [https://github.com/satvik310706/Prompt-wars](https://github.com/satvik310706/Prompt-wars)

AEGIS-Swarm is an AI-powered emergency response and disaster supply chain coordination platform that continuously monitors regional weather hazards and fleet locations, identifies available supplies across regional depots, computes hazard-safe delivery routes, and autonomously coordinates relief orders through a collaborative network of **seven specialized AI agents** with **human-in-the-loop approval** and **external cloud persistence**.

---

## 1. Chosen Vertical

- **Challenge**: **PS 02 — Autonomous Emergency Response & Supply Chain Logistics Swarm**
- **Vertical**: **Disaster Relief & Critical Essential Supply Chain Logistics** (cold-chain pharmaceuticals/insulin, sterile potable water, high-energy MRE rations, trauma/dialysis kits, and portable emergency solar power).
- **Persona & Decision Logic**: Operates as an accountable, explainable emergency operations swarm (`TriageAgent`, `WeatherHazardAgent`, `InventoryAgent`, `RoutingAgent`, `SupervisorAgent`, `CommunicationAgent`, `CoordinatorAgent`) that:
  - Protects life-critical clinic reserves via configurable reserve floors (`25%` non-critical floor)
  - Avoids flooded/blocked corridors using live/simulated hazard telemetry
  - Matches specialized vehicles (`amphibious_4x4`, `medical_van`, `cargo_truck`, `relief_drone`) to terrain, range, payload, and cold-chain constraints
  - Validates every dispatch plan with a deterministic Supervisor Policy gate before stock deduction
  - Clearly distinguishes **LIVE** external telemetry (`Open-Meteo`, `Firebase RTDB`, `Gemini/Groq/OpenRouter`) from **SIMULATED** disaster scenarios
  - Requests targeted clarification (`NEEDS_CLARIFICATION`) whenever distress reports omit critical destination or supply details

---

## 2. Architecture

```mermaid
flowchart LR
  UI["React 19 + Vite Editorial Command UI<br/>(Leaflet/SVG Maps · Live RAG Copilot · WCAG 2.1 AA)"] -->|HTTPS + RBAC Headers| API["Express + Serverless API<br/>(Helmet CSP · Zod · Rate Limit · Trust Proxy)"]
  API <-->|SSE /api/events| UI
  API --> SWARM["7-Agent Relief Swarm<br/>Triage → Weather → Inventory → Routing → Supervisor → Comms"]
  SWARM --> AI["4-Tier AI Failover + RAG Engine<br/>Gemini → Groq → OpenRouter → Deterministic"]
  SWARM --> GEO["Google Maps Nav · Routes/OSRM · Open-Meteo Weather"]
  API <--> DB["External Cloud Persistence<br/>Firebase RTDB · PostgreSQL/Neon · Firestore"]
```

---

## 3. Approach and Logic

### Multi-Agent Collaborative Swarm (`src/agents/`)
1. **Triage & Context Agent (`triageAgent.ts`)**:
   - Parses structured or natural-language distress reports through a 4-tier resilient AI stack (`Google Gemini` -> `Groq` -> `OpenRouter` -> `Deterministic Domain Parser`) with strict `zod` schema validation and prompt-injection isolation.
   - Scores priority (`0–100`, `CRITICAL | HIGH | MODERATE | LOW`) from life-safety urgency, affected headcount, cold-chain sensitivity, and destination zone weather severity.
   - Detects missing zone/supply context and raises clarifying questions (`NEEDS_CLARIFICATION`) before committing scarce stock.
2. **Weather & Hazard Intelligence Agent (`weatherHazardAgent.ts`)**:
   - Monitors live **Open-Meteo** telemetry (`src/services/weatherService.ts`) and deterministic disaster scenario overrides across 7 regional delta zones and 11 road/aerial corridors.
   - Classifies corridors (`CLEAR`, `CAUTION`, `HAZARD`, `CLOSED`) and inspects remaining downstream route edges of active vehicles to flag impacted convoys for rerouting.
3. **Inventory & Depot Agent (`inventoryAgent.ts`)**:
   - Ranks operational depots by proximity and cold-chain readiness, enforces safety `reserveFloor` protection for non-critical requests, executes **multi-depot split fulfillment**, and provides atomic `rollback()` guarantees on failed routing or order cancellation.
4. **Routing & Fleet Logistics Agent (`routingAgent.ts`)**:
   - Runs hazard-weighted **binary min-heap Dijkstra shortest-safe-path** search (`O((V + E) log V)`) enforcing road closures, flood terrain capabilities, cold-chain parity, payload limits, and vehicle range.
   - Autonomously recalculates safe detours (`AUTONOMOUS_REROUTE`) when live weather closes an active corridor mid-journey.
5. **Supervisor Policy Agent (`supervisorAgent.ts`)**:
   - Deterministic policy gate verifying zero closed corridors, certified cold-chain transport, exclusive vehicle assignment, reserve-floor protection, and stale-plan rejection before human sign-off.
6. **Communication Agent (`communicationAgent.ts`)**:
   - Generates verified dispatch bulletins listing exact allocations, vehicle callsigns, ETAs, unmet shortfalls, and excluded closed corridors without fabricated confirmations.
7. **Coordinator Agent (`coordinatorAgent.ts`)**:
   - Orchestrates agent handoffs, supports `auto` dispatch and `supervised` (`PENDING_APPROVAL` -> `approve` / `reject` / `cancel` rollback) with `Idempotency-Key` protection, calculates baseline demand (`population * per_person_rate`), transitions `DISPATCHED` / `PARTIAL_DISPATCH` orders to `DELIVERED` on arrival, generates **Google Maps Turn-by-Turn Navigation URLs** (`maps/dir/?api=1`), and records immutable `AuditLogEntry` records.

### Google Services, Live RAG & AI Failover
- **Google Gemini API (`@google/genai`)**: Primary structured NLU, coordinator briefing, and RAG synthesis (`src/services/ai/llmOrchestrator.ts`) with timeout cleanup and UTC daily call tracking.
- **Live RAG Operations Copilot (`src/services/ai/ragEngine.ts`, `RagCopilotWidget.tsx`)**: Hybrid BM25 + entity retriever indexing live zones, weather, closed corridors, depot reserves, fleet ETAs, relief orders, audit logs, and SOPs — protected by deterministic security guardrails (`secret-extraction`, `off-topic`) and provenance citations (`LIVE`, `SIMULATED`, `SOP`).
- **Google Firebase (`FIREBASE_DATABASE_URL` RTDB + `firebase/firestore`)**: Primary external Firebase Realtime Database (`network_snapshots/current`, `relief_orders`, `audit_logs`) with snapshot normalization + optional Firestore client mirroring (`src/client/services/firebaseClient.ts`).
- **Google Maps Platform (`src/services/google/mapsService.ts`)**: Generates valid waypoint-aware `https://www.google.com/maps/dir/?api=1...` turn-by-turn links for every convoy route, plus optional Google Routes API v2 / OSRM road-distance verification in parallel.
- **4-Tier AI Circuit Breaker**: Rotates seamlessly across `GEMINI_API_KEY` -> `GROQ_API_KEY` -> `OPENROUTER_API_KEY` -> `deterministic` rules on `401`/`402`/`429`/`5xx` or malformed JSON.

---

## 4. How the Solution Works

### Key Modules
- **`src/shared/`**: Strongly typed domain contracts (`types.ts`) and 7-zone / 11-corridor coastal flood network (`networkData.ts`) + 3 one-click Disaster Stories.
- **`src/server/`**: Express + SSE API (`app.ts`) with `trust proxy`, `helmet` CSP, allowlisted `cors`, `express-rate-limit`, `64kb` body cap, `zod` validation, RBAC (`VIEWER` blocked with `403` across all write/AI-rotation endpoints while permitting read-only `/api/chat`), bounded SSE connections, sanitized 500 error handler, and serverless Vercel adapter (`vercelEntry.ts` -> `api/index.js`).
- **`src/client/`**: Editorial Command UI featuring `Introduction`, `Overview`, `Map & corridors` (Leaflet + accessible SVG tactical map), `Relief dispatch` (voice/text composer, approval toggle, demand calculator), `Stories & hazards`, `Operations & governance` (swarm feed, approval center, fleet, depots, audit logs, AI rotation), and persistent `AEGIS Copilot` RAG drawer.

### Quickstart (Local)
```bash
cp .env.example .env   # Optional: add GEMINI_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY / FIREBASE_DATABASE_URL
npm install
npm run dev            # Starts API (:8080) + Vite UI (:5173)
```
Works out of the box with **zero paid API keys** via the deterministic swarm engine.

### Verification, Build & Compliance
```bash
npm run typecheck
npm test               # Unit, routing, 3-key failover, RAG guardrails, RBAC/API & axe-core WCAG tests
npm run build          # Builds dist/client, dist/server/index.mjs, and api/index.js
npm start              # Serves full production app on http://localhost:8080
npm run check:compliance
```

### REST API & RBAC Surface
- **Read-Only (`VIEWER` + all roles)**: `GET /api/health`, `GET /api/database/status`, `GET /api/state`, `GET /api/events` (SSE, max 5/IP), `GET /api/audit-logs`, `GET /api/orders/demand-estimate`, `GET /api/location/search`, `POST /api/chat` (zero state mutation for `VIEWER`).
- **Write-Protected (`EMERGENCY_COORDINATOR`, `LOGISTICS_MANAGER`, `SUPER_ADMIN` — `403` for `VIEWER`)**: `POST /api/orders`, `POST /api/orders/:id/approve|reject|cancel`, `POST /api/stories/:id/run`, `POST /api/scenarios/inject`, `POST /api/simulation/tick`, `POST /api/simulation/weather-sync`, `POST /api/location/anchor`, `POST /api/providers/test-rotation`.
- **Optional Production Token (`OPERATOR_API_TOKEN`)**: When set in `.env`, all write roles require `Authorization: Bearer <token>` or `x-operator-token` (constant-time `crypto.timingSafeEqual`); missing/invalid tokens automatically downgrade to read-only `VIEWER`.

---

## 5. Hack2Skill Evaluation Alignment

| Parameter | Impact | Implemented Safeguards & Proof |
|---|---|---|
| **Problem Statement Alignment** | High | Full PS 02 loop: weather/hazard monitoring, vehicle tracking, depot reserve stock checks, safe routing, 7-agent swarm, human approval, live RAG, Google Maps nav. |
| **Code Quality** | High | Strict TypeScript (`tsc --noEmit`), modular `agents/`, `services/`, `server/`, `client/` separation, explicit schemas, zero tracked secrets. |
| **Security** | High | `helmet` CSP, `express-rate-limit` with `trust proxy`, `zod` payload + LLM output schemas, RBAC `403` across all write endpoints, RAG secret-extraction guardrails, sanitized errors. |
| **Efficiency** | Medium | Binary min-heap Dijkstra `O((V+E) log V)`, parallel route distance checks (`Promise.all`), bounded buffers (`MAX_ORDERS=100`, `MAX_AGENT_EVENTS=250`), repo `< 6 MB` (`< 10 MB` cap). |
| **Testing** | Medium | Automated Vitest suite covering all 7 agents, `PARTIAL_DISPATCH` completion, order rollback, 3-key failover, RAG guardrails, full RBAC matrix, and `axe-core` accessibility. |
| **Accessibility** | Low | WCAG 2.1 AA landmarks, skip link, keyboard-navigable map/tabs, dialog focus restoration, `aria-live` updates, high-contrast dark mode, non-color status badges. |

---

## 6. Assumptions Made

1. **Regional Network Topology**: Models a 7-zone coastal river-delta network (3 supply depots, 4 clinics/shelters/outposts, 11 corridors) with real lat/lng coordinates so live Open-Meteo weather, Leaflet tiles, OSRM/Routes checks, and Google Maps driver links operate coherently without paid GIS licenses; users can also re-anchor the network to any live GPS coordinate or searched city globally.
2. **External Service Resilience**: External LLM APIs (`Gemini`, `Groq`, `OpenRouter`), Open-Meteo weather, and OSRM/Routes estimates are treated as optional/unreliable dependencies; deterministic validation and offline fallbacks preserve 100% core functionality.
3. **External Cloud Persistence (`< 10 MB` Repo Compliance)**: `HybridStateRepository` (`src/server/repository.ts`) stores operational state externally in **Firebase Realtime Database**, **PostgreSQL/Neon**, or **Cloud Firestore** (or stateless memory offline) so zero local database files are ever committed to GitHub.
4. **Safety Boundaries**: Untrusted natural-language distress text or chat prompts can never override closed-road physics, cold-chain/payload limits, or depot reserve floors; deterministic domain validators enforce all operational invariants.
