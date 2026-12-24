**English** | [简体中文](README.zh-CN.md) · [Technical Deep Dive](docs/TECHNICAL.md)

# Model Fingerprint (`orc-model-fingerprint`)

**Know whether your AI model is really the model you selected.**

An Orca plugin that detects **silent model downgrades** and **routing swaps** across your active **Codex**, **Antigravity**, and **Claude** subscriptions — plus custom API relays and manual offline checks.

![Model Fingerprint overview showing grouped Orca subscriptions, calm monochrome controls, and the slide-over verdict inspector in dark mode](assets/cover.png)

---

## What Is This?

Sometimes an AI provider or third-party API relay quietly serves a weaker or different model than the one you picked (for example, selecting a flagship model and getting routed to a lighter one). Simply asking *"Which model are you?"* does not work because system prompts or relays can easily fake the answer.

**Model Fingerprint** runs a quick, one-click, **manual** statistical check inside Orca to tell you:

- **Verified Match** — the responses match the model you selected.
- **Suspected Downgrade / Mismatch** — responses strongly match a weaker or different model.
- **Suspected Mixed / Gray Route** — confidence is borderline (possible A/B or mixed routing).
- **Inconclusive / Out of Bank** — the model is not in the reference bank yet, so the plugin **refuses to raise a false downgrade alert**.

---

## Screenshots

*All screenshots use sanitized placeholder accounts (`@example.com`).*

| Downgrade Alert (Dark) | Light Mode |
| --- | --- |
| ![Model Fingerprint dark mode detecting a suspected model downgrade with inline attribution diff and candidate weight bars](assets/screenshot-dark.png) | ![Model Fingerprint light mode featuring calm neutral monochrome styling and verified verdict panel](assets/screenshot-light.png) |

| 420px Sidebar & Check History (zh-CN) | Built-in Methodology Guide |
| --- | --- |
| ![Compact 420px sidebars showing grouped subscriptions, wide-tab button, and vertical Check History view in Simplified Chinese](assets/screenshot-zh.png) | ![In-app Methodology view explaining TraceOne, Dubias, thresholds, and privacy](assets/screenshot-method.png) |

---

## How to Use It

### 1. Install

Install **`Model Fingerprint`** (`JRBaggins/orc-model-fingerprint`) from **Settings → Plugins** (Orca Community Plugins), or via CLI:

```bash
orca plugin install https://github.com/JRBaggins/orc-model-fingerprint.git
```

### 2. Switch Between Sidebar & Wide Tab

Model Fingerprint starts in Orca's right sidebar (`420px`). To open the spacious **Wide Tab** view, you can:

- Click the **`↗`** (**Open in wide tab**) button in the top-right corner of the sidebar header.
- Open the sidebar scope menu and pick **Open in wide tab**.
- Run **`Model Fingerprint: Open Wide Tab`** from the Command Palette.
- Drag the sidebar wider than **`760px`** to switch to the dual-pane Tab layout automatically.

### 3. Run Checks (3 Channels)

1. **Subscription CLI** *(default)*: Auto-detects your Orca subscriptions, accounts, active model, and reasoning effort.
   - Click **`▶`** on any row to check one model.
   - Click **Check group** on a provider header to check one subscription.
   - Hover row icons to check multiple models at once, or click a model row → **All Efforts** inside the slide-over inspector.
2. **Custom API Relay**: Test OpenAI Responses, Chat Completions, Anthropic Messages, or Gemini-compatible endpoints. Optional API keys are stored strictly in `orca.secrets` (OS keychain).
3. **Manual / In-Pane**: Generate a challenge prompt, copy or safely push it into the focused Orca terminal (never auto-submitted), and paste the reply to score offline.

---

## How It Works (Plain-Language Overview)

Think of it like **recognizing someone's handwriting** rather than asking for their ID card.

Every AI model develops subtle, repeatable habits when asked to make spontaneous choices with tools turned off — which numbers feel "random" to it, and which brands come to mind first. We compare those statistical habits against offline reference profiles built from known models.

| Engine | Probes | Coverage | Plain-Language Summary |
| --- | --- | --- | --- |
| **TraceOne (`pairs48`)** | **1 probe** *(fast)* | **17 routes offline** (11 Codex GPT + 6 Antigravity Gemini) | Asks for 48 `[number, brand]` pairs in one shot and matches them locally against bundled profiles. Saves quota. |
| **Dubias (`lmfpd-sdk`)** | **3 probes** *(broad)* | **80+ models** (Claude, GPT, Gemini, DeepSeek, etc.) | Asks for 3 random integer lists (`292–332` numbers in `1–355`), filters fake RNG sequences, and calculates calibrated probabilities. Downloads a ~7.5 MB cache on demand. |
| **Auto Router + Safety Gate** | Automatic | All channels | Picks fast TraceOne for covered Codex/Gemini models and Dubias for Claude, Custom APIs, or new models. Out-of-bank models return **Inconclusive** to prevent false alarms. |

> **Want the math, architecture, exact thresholds, and isolation design?**
> Read the dedicated **[Technical Architecture & Fingerprinting Deep Dive](docs/TECHNICAL.md)** (also available in **[简体中文](docs/TECHNICAL.zh-CN.md)**), or open **Logs & Tools → Methodology** inside the plugin.

---

## Security & Privacy

- **Manual trigger only** — never runs background or scheduled checks, and never auto-downloads fingerprint banks on activation.
- **No credential file access** — probes run in isolated, read-only, tool-disabled CLI subprocesses with minimal per-provider environment allowlists.
- **Keys stay in OS keychain** — Custom API keys are stored only in `orca.secrets` (never in history or plain settings).
- **Safe summaries** — copied diagnostic reports strip API keys, URLs, raw prompts, and raw generated sequences.

---

## Development & Validation

```bash
npm test
orca plugin types .
orca plugin validate .
orca plugin inspect .
orca plugin dev load . --approve
```

## License & Third-Party Notices

MIT License. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for vendored engine attributions and pinned SHA-256 digests.
