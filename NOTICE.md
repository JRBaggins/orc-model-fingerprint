# Third-Party Notices

`orc-model-fingerprint` vendors the following MIT-licensed upstream components with zero runtime `node_modules` dependencies.

## 1. `lmfpd-sdk` (Dubias)
- Upstream: https://github.com/Ikaleio/dubias (`npm: lmfpd-sdk@0.4.0`)
- License: MIT (`vendor/lmfpd-sdk/LICENSE`)
- Reference data (`data.bin`, ~7.5 MB compressed) is NOT bundled inside this plugin; it is downloaded on demand into the OS cache directory when requested by the user.

| File | SHA-256 |
| --- | --- |
| `vendor/lmfpd-sdk/LICENSE` | `238afb57e498990742f84b9ce6167b4e256ac06104a9938ce953bc41c14bea51` |
| `vendor/lmfpd-sdk/index.js` | `2b5811a23c500aef2eccd493175bb27ef634db02c745a151725bf872d6584b1c` |

## 2. `TraceOne`
- Upstream: https://github.com/wangchao0708/TraceOne
- Pinned commit: `b0e0649a5032902d3656e17bc3977d5412bade2d`
- License: MIT (`vendor/traceone/LICENSE`)

| File | SHA-256 |
| --- | --- |
| `vendor/traceone/LICENSE` | `1bd7f31c61e7d7b5d627351a206b6b6f7e5c10245431d3abed7dec80add4421e` |
| `vendor/traceone/antigravity-pairs48.js` | `4cd06486d4bfcf483967d597e86aacd0bb33608d799f7dff0a083bef8e18cbe6` |
| `vendor/traceone/pairs48-prompt.js` | `4a7a880a9207cac991ad01dd5b7c7a11b1fea5552a73802f5d3e70d44908ba45` |
| `vendor/traceone/pairs48.js` | `39b82642293d8ab072fae4b397c42804f8fc840c7f102862155a6619c78415b1` |
| `vendor/traceone/data/astra63-v1.json` | `c15938e8fb7461b0344561ec3e671f8f1e8c2c7c2896b44831c9c20aaf62610a` |
| `vendor/traceone/data/pairs48-gemini-v1.json` | `1efe5506d4b3c33e36c245d39f56a7dff975f35b81ab0b846b49bc35e722d064` |
| `vendor/traceone/data/pairs48-v1-core.json` | `cdd6d94d37e12065bcf46587ca251d616c37171f11f059b44b5ea01a3c8f9676` |
| `vendor/traceone/data/pairs48-v1-expanded.json` | `45eacae70bc33c940d3915721a7c9a9ff57f0d55396128c599b4fecfbcba3678` |

## Attribution Note
`TraceOne` acknowledges `xqy2006/ModelTrace` (MIT) and `wangchao0708/Trace_AGY` for the foundational statistical fingerprinting approach and Antigravity reference data. Equivalence rules follow `EvanZ-2001/cprs-plugin-codex-fingerprint` (MIT).
