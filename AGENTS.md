# PromptWars Project System Guidelines

These persistent rules govern every session, design decision, code change, test, and commit in this repository for **PromptWars x NIAT KKH**. Goal: **1st Place** overall across all evaluation tiers.

## 1. Non-Negotiable Competition Rules (Disqualification Prevention)

1. **Single Branch Only (`main`)**:
   - Work exclusively on `main`. Never create, switch to, or push feature/dev branches locally or on `origin`.
2. **Repository Size Strictly `< 10 MB`**:
   - Keep total repository size (working tree + `.git` object history) strictly below **10 MB** (target `< 5 MB` safety margin).
   - Never commit `node_modules/`, `.venv/`, build outputs, binaries, raster media packs, or large datasets.
   - Always maintain `.gitignore` before installing dependencies or running builds.
3. **Public GitHub Repository**:
   - Keep `origin` (`https://github.com/satvik310706/Prompt-wars.git`) public and synchronized with regular commits on `main`.
4. **2-Attempt Iterative Submission Discipline**:
   - Maximum **2 attempts** (strict ceiling; no appeals, no extras).
   - **Strategy**: Make Attempt 1 complete, clean, tested, and verified -> read AI scoring feedback across all 7 parameters -> fix the weakest parameters with concrete engineering improvements -> submit Attempt 2 as final. Never submit Attempt 2 back-to-back without targeted fixes.

## 2. Chosen Challenge & Vertical

- **Challenge**: **Autonomous Emergency Response & Supply Chain Logistics Swarm**
- **Problem Statement**: Develop an AI-powered emergency response and supply chain platform that coordinates essential supply distribution during disasters. The system must monitor weather conditions and vehicle locations, identify available supplies, determine safe delivery routes, and autonomously coordinate relief orders and deliveries through a collaborative network of specialized AI agents.
- **Chosen Vertical**: **Disaster Relief & Critical Essential Supply Chain Logistics** (medical cold-chain, potable water, rations, emergency power, and hazard-aware fleet dispatch).
- **Persona & Decision Logic**:
  - Operate as an intelligent, transparent multi-agent relief operations swarm (`Triage`, `Weather/Hazard`, `Inventory/Depot`, `Routing/Fleet`, `Coordinator`).
  - Make context-aware decisions based on urgency, medical fragility/cold-chain needs, live/simulated weather hazards, road closures, vehicle terrain capability/range, and depot stock conservation.
  - Explain reasoning clearly and ask targeted clarifying questions when incoming relief requests omit critical context.

## 3. Challenge Expectations

- **Smart, Dynamic Assistant**: Natural-language + structured dispatch assistant that adapts autonomously when weather, roads, vehicles, or inventory change.
- **Logical Decision Making**: Every routing, allocation, and priority choice must follow verifiable domain logic—never fake or hardcoded canned responses.
- **Practical Real-World Usability**: Run cleanly out of the box with **zero mandatory paid API keys** (100% functional deterministic swarm engine, plus optional live Open-Meteo weather / optional LLM NLU enhancement with safe deterministic fallback).
- **Clean, Maintainable Code**: Modular, strongly typed, easy to read, and straightforward to run in 1-2 commands.

## 4. The 7 AI Scoring Parameters (Evaluation Focus Areas)

### High Impact (Primary Score Drivers)
1. **Problem Statement Alignment**:
   - Deliver every element of PS 02 end-to-end: continuous weather & vehicle location monitoring, regional supplier stock identification, hazard-safe route calculation, and autonomous multi-agent coordination.
2. **Code Quality**:
   - Clear separation of concerns (shared domain types, specialized agents, Google service adapters, API layer, UI components).
   - Small, single-purpose functions with shallow nesting, no duplicated logic, and concise docstrings/comments explaining non-obvious invariants.
3. **Security**:
   - Validate and bound every external input and LLM response with strict schemas (`zod`).
   - Never hardcode secrets or commit `.env` files (provide `.env.example` only; `.env` must remain gitignored).
   - Guard against prompt injection (natural-language parsing must never bypass route safety, inventory bounds, or authorization checks).
   - Apply security headers (`helmet`), request body limits, rate limiting, and sanitized error responses (never leak stack traces or internal secrets).
4. **Google Services (Effective Use of Google Services)**:
   - Integrate genuine Google services solving core workflow steps cleanly: **Google Gemini API (`@google/genai`)** for triage NLU & coordinator reasoning, **Google Maps Platform** (turn-by-turn navigation links + optional Routes/Geocoding/Maps JS view), and **Google Cloud Run / Firebase** ready deployment + Cloud Logging JSON format—always preserving deterministic zero-key fallback so offline tests never break.

### Medium Impact (Under-the-Surface Excellence)
5. **Testing**:
   - Maintain exhaustive automated unit, invariant, security, API integration, and UI/accessibility tests covering all 5 agents, graph pathfinding, hazard re-routing, atomic inventory conservation, Google service mocks/fallbacks, and interactive stories.
   - Never mark a task complete unless tests pass after the final edit without skipped core assertions.
6. **Efficiency**:
   - Optimize graph search (`O(E log V)`), bounded ring-buffer logs, memory footprint, and asset size (inline lightweight SVG tactical map alongside optional Maps view) to stay fast and well under 10 MB.

### Low Impact (Final Polish for a Perfect Score)
7. **Accessibility (WCAG 2.1 AA)**:
   - Semantic HTML landmarks, logical heading hierarchy, full keyboard navigation with visible focus indicators, compliant contrast, explicit form labels, `aria-live` alert announcements, and non-color-only status indicators (combine icons + text labels + patterns).

## 5. Mandatory `README.md` Submission Content

Before final submission, `README.md` MUST clearly and accurately document:
1. **Chosen Vertical** (Disaster Relief & Critical Essential Supply Chain Logistics + persona)
2. **Approach and Logic** (multi-agent coordination, triage scoring, weather hazard weighting, inventory allocation, A*/Dijkstra safe routing)
3. **How the Solution Works** (architecture, setup, usage, APIs, test suite, compliance check)
4. **Assumptions Made** (network topology, deterministic baseline vs optional live weather/LLM modes, state persistence scope, safety boundaries)

## 6. Mandatory Pre-Push Verification Gate

Before every `git push` to `main` (and before any submission):
1. Run `node scripts/check-compliance.mjs` (add `--require-readme` before submission) to confirm single branch `main`, `< 10 MB` repo + `.git` size, no tracked secrets, and valid structure.
2. Run project typecheck, full automated test suite, and production build.
3. Verify `git status` is clean, only `main` exists (`git branch -a`), and pushed changes match local `HEAD`.
