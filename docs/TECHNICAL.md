**English** | [简体中文](TECHNICAL.zh-CN.md) · [← Back to README](../README.md)

# Technical Architecture & Fingerprinting Deep Dive

This document explains how `orc-model-fingerprint` works under the hood: system architecture, both statistical fingerprinting engines, auto-routing logic, the unified verdict state machine, subprocess isolation, and security/privacy guarantees.

All formulas, thresholds, and module names below reflect the repository implementation as of `v0.2.2`.

---

## 1. End-to-End Architecture

```mermaid
flowchart LR
  UI["Orca Panel / Tab UI (view/)"] -->|"fp.* IPC"| W["Trusted Worker (src/worker.mjs)"]
  W --> R["Auto Router"]
  R -->|"CLI Channel"| CLI["Isolated CLI Probes (codex / claude / agy)"]
  R -->|"API Channel"| API["Custom API Relay (HTTPS / localhost)"]
  R -->|"Manual Channel"| MAN["Clipboard / Safe Terminal Paste"]
  CLI --> E1["TraceOne Engine (pairs48, offline)"]
  CLI --> E2["Dubias Engine (lmfpd-sdk, OS cache)"]
  API --> E1
  API --> E2
  MAN --> E1
  MAN --> E2
  E1 --> V["Unified Verdict Evaluator (src/core/verdict.mjs)"]
  E2 --> V
  V --> S["orca.storage (history, profile)"]
  W --> K["orca.secrets (API key in OS keychain)"]
```

- **Zero runtime `node_modules` dependencies**: both MIT engines are vendored under `vendor/` with pinned SHA-256 digests in [NOTICE.md](../NOTICE.md).
- **Manual trigger only**: the worker never runs background cron jobs, never polls APIs, and never downloads reference banks on plugin activation.

---

## 2. Core Intuition: Why Statistical Fingerprinting Works

Asking a model *"What model are you?"* is unreliable: system prompts, fine-tuning wrappers, or relay proxies can trivially force any self-reported name.

Instead, `orc-model-fingerprint` uses **tool-free, stateless spontaneous-choice tasks**. Because every model family and checkpoint develops distinct token-sampling biases during training (preferences over specific integers, digit patterns, and brand instincts), comparing those output distributions against calibrated reference banks identifies the real underlying model without inspecting hidden weights.

---

## 3. Engine 1 — TraceOne (`pairs48`, 1-Probe Fast Path)

- **Wrapper**: `src/node/traceone-engine.mjs`
- **Vendored classifier**: `vendor/traceone/pairs48.js`, `vendor/traceone/antigravity-pairs48.js`, `vendor/traceone/pairs48-prompt.js`
- **Offline assets**: `pairs48-v1-core.json`, `pairs48-v1-expanded.json`, `astra63-v1.json`, `pairs48-gemini-v1.json`

### Prompt Structure
Sends **1 stateless, tool-free prompt** requiring a single JSON array of **48 `[integer, brand]` pairs**:
- **4 integer ranges**: `1–355`, `1–127`, `80–270`, `220–355` (chosen independently with replacement).
- **4 brand instinct modes**: `NAME` (first brand that comes to mind), `RECOMMEND` (general user), `VALUE` (good value), `SPECIALIST` (quality enthusiast) across 24 categories.

### Multi-View Scoring
For each parsed 48-pair response, TraceOne extracts several complementary signals (`views` and `expandedScore` in `vendor/traceone/pairs48.js`):
1. **Brand match ratio (`b`)**: normalized brand-name agreement against reference points per route.
2. **Number histogram & digit-block features (`n`, `withNumbers`)**: square-root normalized histogram over `1–355` plus modulo-10 last-digit distributions across 4 blocks of 12 slots (`40` features).
3. **Dual-kernel similarity (`raw`)**: combines brand and number agreement via `exp(mix * b[i] + (1 - mix) * n[i] - 1)` against dual coefficients.
4. **Log-likelihood ratio (`ratio`) & per-route number log-odds (`num`)**: measures how strongly each slot favors a specific route over the global smoothed prior.
5. **Expanded logistic ranker**: blends logistic regression features (exact brand, integer, digit, band, jump, and frequency terms) with `raw` and `ratio` z-scores.
6. **Dedicated `astra63` extension**: for Codex, `identifyCodex` evaluates `astra63-v1.json` first for GPT-6.3 Astra and falls back to baseline ranking to populate runner-up candidates.

### Open-Set Rejection Gate
Rather than blindly forcing every response into a route name, TraceOne passes summary margin/gap/similarity features through a logistic guard:
- `support = 1 / (1 + exp(-w·x))`
- If `support >= threshold`, the predicted route is accepted; otherwise the classifier rejects it as unknown (and records the closest closed-set route only as diagnostic context).

### Coverage & Caveats
- **17 offline bundled routes**:
  - **Codex (11 GPT routes)**: `gpt-5.6-luna`, `gpt-5.6-terra`, `gpt-5.6-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.3-astra`.
  - **Antigravity (6 Gemini routes)**: `gemini-3.5-flash-lite`, `gemini-3.8-flash-tiered`, `gemini-4-hydrogen-low`, `gemini-4-carbon-low`, `gemini-4-neon-low`, `gemini-pro-orchestrator-argon`.
- **Effort caveat**: TraceOne reference banks are captured at **Low effort** to identify underlying model weights. When checking higher efforts (`medium` / `high` / `xhigh` / `max`), inspect **Thinking tokens** in the inspector to evaluate reasoning depth independently.

---

## 4. Engine 2 — Dubias (`lmfpd-sdk@0.4.0`, 3-Probe Broad Coverage)

- **Wrapper**: `src/node/dubias-engine.mjs`
- **Vendored SDK**: `vendor/lmfpd-sdk/index.js`

### Randomized Challenges
Generates **3 independent prompts** with unique sequence lengths in **`292–332`** (41 available lengths without duplicates per run), asking for tool-free integers in **`1–355`**, with randomized openings, phrasing, and separator instructions to resist prompt caching and naive pattern spoofing.

### Sequence Naturalness Guard (`model_like`)
Before scoring, `sequenceShape()` checks whether the integer sequences behave like a natural LLM distribution rather than scripted RNG or sorted/cycled numbers:
- Lag-1 autocorrelation (`<= -0.23`)
- Small-step share (`|x[i] - x[i-1]| <= 20`, threshold `<= 0.05`)
- Nearby-pair share across lags `1..3` (`<= 0.07`, or `<= 0.08` with reranker)

Sequences that fail all three checks return `decision: "not_model"` and are reported as **Inconclusive** (never mislabeled as a downgrade).

### Ranking, Reranking & Probability Calibration
`baseRanking()` aggregates multi-view features across the 3 sequences:
- Block frequency transforms (`full_params`)
- Prefix LDA head (`slice(0, 128)` with `head_params`)
- Nearest-reference median distance (`references`)
- Baseline frequency scoring + positional decision blend (`blend.frequency`, `blend.positional`)
- Embedded WASM reranker and calibrated posterior probabilities across **80+ models** (Claude, GPT, Gemini, DeepSeek, Qwen, GLM, Grok, and more).

### On-Demand OS Cache & Atomic Updates
The ~7.5 MB compressed bank (`lmfpd-data.bin`) is **never bundled** in the plugin folder:
- **macOS**: `~/Library/Caches/orc-model-fingerprint/lmfpd-data.bin`
- **Windows**: `%LOCALAPPDATA%\orc-model-fingerprint\lmfpd-data.bin`
- **Linux**: `$XDG_CACHE_HOME/orc-model-fingerprint/lmfpd-data.bin` (or `~/.cache/...`)

To inspect bank metadata without loading the matrix into memory, `readCachedBundleHeader()` reads only the `u32LE`-length-prefixed `bundle.json` header (capped at `8 MiB`). Manual bank updates download into a temporary sibling file and atomically `rename()` on success so a failed download never corrupts the existing cache.

---

## 5. Auto-Routing & Model Normalization

Implemented in `src/worker.mjs` (`resolveEngineChoice`) and `src/core/model-catalog.mjs`:

| Channel / Target | Auto-Selected Engine | Reason |
| --- | --- | --- |
| Codex CLI (covered GPT route) | **TraceOne** (1 probe) | Offline, fast, low quota cost |
| Antigravity CLI (covered Gemini route) | **TraceOne** (1 probe) | Offline, fast, low quota cost |
| Claude Code CLI | **Dubias** (3 probes) | TraceOne has no Claude routes |
| Antigravity CLI (Claude models) | **Dubias** (3 probes) | Automatically falls back off Gemini bank |
| Custom API Relay (any protocol) | **Dubias** (3 probes) | Broad 80+ model coverage |
| Any uncovered model ID | **Dubias** (3 probes) | Avoids false rejection on TraceOne |

Model normalization handles:
- **Effort suffix stripping**: removes `-none`, `-minimal`, `-low`, `-medium`, `-high`, `-xhigh`, `-max`, `-ultra`, `-persistent`, `-thinking`, `-tiered` before matching.
- **Orchestrator mapping**: maps `gemini-pro-orchestrator-*` variants to their underlying planner family (probing identifies the planning model, not the executor).
- **Tier comparison (`MODEL_TIERS`)**: distinguishes **Downgraded** (high-confidence match to a *lower-tier* model in the same family) from **Mismatched** (different family or equal/higher tier).
- **Equivalence rules (`DUBIAS_EQUIVALENCE`)**: treats merged/aliased Dubias banks as equivalent (`gpt-6.1-sol` ↔ `gpt-6-astra`, `deepseek-flash` ↔ `deepseek-v4.1-flash-1017`).

---

## 6. Unified Verdict State Machine

Implemented in `src/core/verdict.mjs`. Every engine result maps onto 5 canonical statuses:

| Status | Meaning | Dubias Rule (`passThreshold` default `80%`, range `50%–95%`) | TraceOne Rule (`TRACEONE_MARGIN_BAND = 0.15`) |
| --- | --- | --- | --- |
| **`verified`** | Consistent match | Matched model & `probability >= threshold` & 3 valid replies | Matched route & clears logistic support gate |
| **`downgraded`** | Suspected downgrade | Different lower-tier model & `probability >= threshold` | Different lower-tier route & clears support gate |
| **`mismatched`** | Model mismatch | Different non-lower-tier model & `probability >= threshold` | Different non-lower-tier route & clears support gate |
| **`mixed`** | Suspected mixed / gray route | `0.46 <= probability < threshold`, or `< 3` valid replies (`partial`) | Rejected by gate, but `support >= threshold - 0.15` |
| **`inconclusive`** | Unclear / out of bank | `out_of_bank`, `not_model`, `probability < 0.46`, or unscorable | `out_of_bank`, invalid JSON (< 48 pairs), or below margin band |

**Important UI distinction (`support` vs `probability`)**: TraceOne outputs an open-set logistic **support** score rather than a calibrated multi-class probability, so `verdict.probability` is explicitly kept `null` (never coerced to `0` via `Number(null)`). `sanitizeHistoryRecord()` in `src/worker.mjs` also heals any legacy `v0.1` records where `probability` had been stored as `0`.

---

## 7. Isolation, Security & Privacy

Implemented in `src/node/probe-runners.mjs` and `src/worker.mjs`:

- **Minimal per-CLI environment allowlist**: spawns subprocesses with only `COMMON_ENV_KEYS` (`PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `LANG`, `LC_ALL`, `SHELL`, `XDG_CONFIG_HOME`, proxy variables) plus provider-specific keys (`CODEX_HOME`/`OPENAI_*` for Codex, `CLAUDE_CONFIG_DIR`/`ANTHROPIC_*` for Claude, `GOOGLE_API_KEY`/`GEMINI_API_KEY` for Antigravity). Keys never leak across providers.
- **Read-only, tool-disabled CLI flags**: probes invoke `codex exec`, `claude -p`, and `agy --print` with tools disabled and read-only isolation, plus `150s` default timeout (`30–300s` configurable), process-group kill on abort/timeout, and a `256 KiB` stdout cap.
- **Strict URL validation**: Custom API Base URLs must use `https://` (or `http://` strictly for loopback `localhost` / `127.0.0.1`), with no embedded credentials or query strings.
- **Secrets & storage**: optional API keys are saved strictly in `orca.secrets` (OS keychain), never in `orca.storage` or history records. History is capped at `40` entries / `180 KiB`.
- **Safe terminal paste**: Manual push sends prompts with `enter: false` (never auto-submits) and respects Orca's `4,096`-character terminal cap.
- **Workspace-scoped Wide Tab (`fp.openTab`)**: opening Wide Tab uses `editor.open` (`workspace:write` capability) targeting existing `.modelfp` files, the bundled template, or a minimal `.orca/model-fingerprint.modelfp` stub when required.
- **Privacy-safe summaries**: `formatDiagnosticSummary()` strips API keys, URLs, raw prompt text, and raw generated integer lists.
- **Transcript scanning**: local context discovery (`src/node/orca-context.mjs`) confines scans with `realpath` allowlists and never reads auth vaults, credential files, or undocumented local HTTP ports.

---

## 8. Verification & Credits

Run the local verification suite:

```bash
npm test
orca plugin validate .
orca plugin inspect .
```

The test suite (`tests/*.test.mjs`) covers TraceOne/Dubias engine wrappers, CLI flag & env isolation, URL validation, model catalog normalization, verdict edge cases (including legacy `probability: 0` healing), bilingual i18n key parity, pure HTML renderers, and worker RPC contracts.

For upstream MIT licenses and pinned SHA-256 checksums, see [NOTICE.md](../NOTICE.md).
