# orc-model-fingerprint

An Orca `trusted-worker` plugin that detects silent model downgrades and routing swaps for your active Orca models using dual MIT-licensed statistical fingerprinting engines:

- **TraceOne (`pairs48`)**: Offline 1-probe 48-pair behavioral classifier calibrated for **OpenAI Codex** (11 GPT routes including GPT-6.3 Astra) and **Google Antigravity** (6 Gemini routes).
- **Dubias (`lmfpd-sdk@0.4.0`)**: 3 independent integer-generation challenges scored with calibrated closed-set probabilities across 80+ models (GPT, Claude, Gemini, DeepSeek, Qwen, GLM, Grok, and more). Reference data (`~7.5 MB`) is downloaded on demand into the OS cache directory and never bundled in the plugin folder.

## Interface & Experience

- **Multica-inspired calm UI**: Neutral monochrome primary actions, floating rounded page canvas in Tab mode, and compact full-bleed 420px sidebar mode with Dark and Light theme support (English & Simplified Chinese).
- **Grouped subscriptions & multi-account switching**: Collapsible Codex, Antigravity, and Claude groups with inline account/plan popovers and 1-click group checks.
- **Progressive disclosure**: Single-layer header with on-demand search/filter strip (`/` shortcut or clicking the alert pill), hover-revealed checkboxes for custom multi-model subsets, and hover quick-run buttons.
- **Slide-over inspector**: Click any model or history entry to inspect recent 20-run status tiles, verdict confidence/support gates, 2-column property telemetry, candidate weight bars, and collapsible sample diagnostics.
- **Built-in Methodology guide**: Open **Logs & Tools → Methodology** inside the plugin for a concise explanation of TraceOne `pairs48`, Dubias `lmfpd-sdk`, automatic routing, anti-false-positive verdict rules, and quota/privacy guarantees.

## Channels

1. **Subscription CLI**: Automatically detects your focused workspace's active agent, model, reasoning effort, account label, and zero-cost passive clues (`swapped`, recent TPS, errors). Probes run via isolated, read-only, tool-disabled subprocesses (`codex exec`, `claude -p`, `agy --print`) with zero credential file access.
2. **Custom API Relay**: Test OpenAI Responses, Chat Completions, Anthropic Messages, or Gemini endpoints. Optional API keys are stored strictly in `orca.secrets` (OS keychain).
3. **Manual / In-Pane**: Generate challenge prompts, copy or safely push them (without auto-submit) into the focused Orca terminal pane, and score pasted replies offline.

## Security & Privacy

- Manual trigger only — never runs background/scheduled probes or auto-downloads banks on activation.
- Never reads credential files, auth vaults, OS keychains, or undocumented local HTTP ports.
- Strictly confines local session transcript scans via `realpath` allowlists.
- Out-of-bank models return **Inconclusive** rather than false downgrade alerts.
- Copied diagnostic summaries omit API keys, URLs, and raw prompt text.

## Installation (Orca Marketplace)

Install `JRBaggins/orc-model-fingerprint` from the **Orca Community Plugins** marketplace in Orca (`Settings → Plugins`), or via CLI:

```bash
orca plugin install https://github.com/JRBaggins/orc-model-fingerprint.git
```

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
