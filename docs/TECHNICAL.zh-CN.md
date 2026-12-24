[English](TECHNICAL.md) | **简体中文** · [← 返回 README](../README.zh-CN.md)

# 技术原理与架构深度解析

本文档详细介绍 `orc-model-fingerprint` 的底层实现：整体架构、双统计指纹引擎、自动路由策略、统一判定状态机、子进程隔离以及安全隐私边界。

下文所有公式、阈值与模块路径均与仓库 `v0.2.2` 实现一一对应。

---

## 1. 端到端架构

```mermaid
flowchart LR
  UI["Orca 侧栏 / 标签页 UI (view/)"] -->|"fp.* IPC"| W["Trusted Worker (src/worker.mjs)"]
  W --> R["自动路由器"]
  R -->|"CLI 通道"| CLI["隔离子进程探针 (codex / claude / agy)"]
  R -->|"API 通道"| API["自定义 API 中转 (HTTPS / localhost)"]
  R -->|"手动通道"| MAN["剪贴板 / 安全推入窗格"]
  CLI --> E1["TraceOne 引擎 (pairs48 离线内置)"]
  CLI --> E2["Dubias 引擎 (lmfpd-sdk 本地缓存)"]
  API --> E1
  API --> E2
  MAN --> E1
  MAN --> E2
  E1 --> V["统一判定器 (src/core/verdict.mjs)"]
  E2 --> V
  V --> S["orca.storage (历史记录与配置)"]
  W --> K["orca.secrets (系统钥匙串密钥)"]
```

- **零运行时 `node_modules` 依赖**：两套 MIT 开源引擎均内置于 `vendor/` 目录，并在 [NOTICE.md](../NOTICE.md) 中固定了 SHA-256 校验和。
- **纯手动触发**：worker 绝不执行后台定时任务、绝不静默轮询 API、激活时也绝不自动下载指纹库。

---

## 2. 核心直觉：为什么统计行为指纹有效？

直接问模型“你是谁”非常不可靠——系统提示词、微调包装层或中转代理可以轻易伪造任何自报名称。

因此 `orc-model-fingerprint` 采用**无状态、禁用工具的自发选择任务**。不同模型家族与版本在训练后会对特定整数取值、尾数分布、品牌联想形成稳定的统计词元采样偏好。把这些输出分布与离线校准参考库比对，就能在不接触模型权重的前提下辨识真实底层模型。

---

## 3. 引擎一：TraceOne（`pairs48` · 1 轮快测）

- **封装模块**：`src/node/traceone-engine.mjs`
- **内置分类器**：`vendor/traceone/pairs48.js`、`vendor/traceone/antigravity-pairs48.js`、`vendor/traceone/pairs48-prompt.js`
- **离线模型文件**：`pairs48-v1-core.json`、`pairs48-v1-expanded.json`、`astra63-v1.json`、`pairs48-gemini-v1.json`

### 挑战题设计
发送 **1 道无状态禁工具提示词**，要求返回恰好 **48 对 `[整数, 品牌]` 的 JSON 数组**：
- **4 个整数区间**：`1–355`、`1–127`、`80–270`、`220–355`（各自独立选择，允许重复）。
- **4 类品牌直觉**：`NAME`（第一反应）、`RECOMMEND`（推荐给普通用户）、`VALUE`（高性价比）、`SPECIALIST`（发烧友品质优先），覆盖 24 个常见品类。

### 多视角打分
TraceOne 会从 48 对结果中同时提取多组互补特征（对应 `vendor/traceone/pairs48.js` 中的 `views` 与 `expandedScore`）：
1. **品牌匹配率 (`b`)**：与各路由参考样本逐槽位比对品牌一致比例。
2. **整数直方图与尾数块特征 (`n`, `withNumbers`)**：对 `1–355` 取平方根归一化直方图，并统计 4 个 12 槽分段内的个位模 10 分布（共 40 维）。
3. **双核相似度 (`raw`)**：通过 `exp(mix * b[i] + (1 - mix) * n[i] - 1)` 加权融合品牌与数字相似度。
4. **对数似然比 (`ratio`) 与数字对数优势 (`num`)**：衡量当前回答相比全局平滑先验是否明显偏向某一特定路由。
5. **扩展逻辑回归排序器**：融合品牌、整数、数字位、区间段、相邻跳变和频次特征，并与 `raw`、`ratio` 的 z-score 组合排名。
6. **专属 `astra63` 分类器**：Codex 场景下 `identifyCodex` 会优先运行 `astra63-v1.json` 辨别 GPT-6.3 Astra，并同步跑基线排名以填充候选模型分布。

### 开集拒识门控
为了避免把库外新模型强行归类成错误模型，TraceOne 把得分、领先差值（gap）、最近邻相似度等特征送入逻辑回归门控：
- `support = 1 / (1 + exp(-w·x))`
- 只有 `support >= threshold` 时才输出正式归因标签；否则判定为拒识（仅把最接近的闭集路由保留作诊断参考）。

### 覆盖范围与说明
- **17 路离线内置路由**：
  - **Codex（11 路 GPT）**：`gpt-5.6-luna`、`gpt-5.6-terra`、`gpt-5.6-sol`、`gpt-6-astra`、`gpt-6-sol`、`gpt-6-luna`、`gpt-6.1-sol`、`gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.2-astra`、`gpt-6.3-astra`。
  - **Antigravity（6 路 Gemini）**：`gemini-3.5-flash-lite`、`gemini-3.8-flash-tiered`、`gemini-4-hydrogen-low`、`gemini-4-carbon-low`、`gemini-4-neon-low`、`gemini-pro-orchestrator-argon`。
- **Effort 档位说明**：TraceOne 参考库统一在 **Low 档** 采集，用于鉴别底层权重本身。测 `medium` / `high` / `xhigh` / `max` 时，请结合详情面板里的 **Thinking Token** 判断思考深度是否达标。

---

## 4. 引擎二：Dubias（`lmfpd-sdk@0.4.0` · 3 轮广谱覆盖）

- **封装模块**：`src/node/dubias-engine.mjs`
- **内置 SDK**：`vendor/lmfpd-sdk/index.js`

### 随机化挑战
每轮生成 **3 条独立提示词**，长度从 **`292–332`**（41 个不重复长度）中随机抽取，要求禁用工具输出 **`1–355`** 区间整数，并随机轮换开头、措辞和分隔符说明，以防止缓存复用或简单模式作弊。

### 自然分布防伪门控 (`model_like`)
正式评分前，`sequenceShape()` 会检测序列是否符合自然大模型的输出规律，过滤掉脚本伪随机或人为排序序列：
- 滞后 1 阶自相关系数（`<= -0.23`）
- 相邻小步长占比（`|x[i] - x[i-1]| <= 20`，门槛 `<= 0.05`）
- 近邻对占比（lag `1..3`，门槛 `<= 0.07`；启用 reranker 时 `<= 0.08`）

未通过检测的回复会返回 `decision: "not_model"` 并标记为 **无法判定**，绝不会误报成降智。

### 排名、重排与概率校准
`baseRanking()` 综合 3 组序列的多视角特征：
- 区块频次变换 (`full_params`)
- 前 128 个数字的 LDA 线性判别头 (`head_params`)
- 与参考样本的中位最近邻距离 (`references`)
- 基线频次得分与位置判别融合 (`blend.frequency`, `blend.positional`)
- 内置 WASM reranker 与校准后验概率，覆盖 **80+ 主流模型**（Claude、GPT、Gemini、DeepSeek、Qwen、GLM、Grok 等）。

### 按需系统缓存与原子更新
约 7.5 MB 的压缩参考库（`lmfpd-data.bin`）**不会打包进插件目录**，仅在用户触发时按需下载到系统缓存：
- **macOS**：`~/Library/Caches/orc-model-fingerprint/lmfpd-data.bin`
- **Windows**：`%LOCALAPPDATA%\orc-model-fingerprint\lmfpd-data.bin`
- **Linux**：`$XDG_CACHE_HOME/orc-model-fingerprint/lmfpd-data.bin`（或 `~/.cache/...`）

读取库元信息时，`readCachedBundleHeader()` 只解析文件头部的 `u32LE` 长度前缀与 `bundle.json`（上限 `8 MiB`），不会加载完整矩阵；手动更新时会先写入同目录临时文件，校验成功后再原子 `rename()`，下载中断不会损坏旧缓存。

---

## 5. 自动路由与模型归一化

实现位于 `src/worker.mjs`（`resolveEngineChoice`）与 `src/core/model-catalog.mjs`：

| 通道 / 目标模型 | 自动选用的引擎 | 原因 |
| --- | --- | --- |
| Codex CLI（TraceOne 已覆盖的 GPT 路由） | **TraceOne**（1 轮） | 本地离线、更快、省额度 |
| Antigravity CLI（已覆盖的 Gemini 路由） | **TraceOne**（1 轮） | 本地离线、更快、省额度 |
| Claude Code CLI | **Dubias**（3 轮） | TraceOne 不覆盖 Claude |
| Antigravity CLI 中的 Claude 模型 | **Dubias**（3 轮） | 自动从 Gemini 库切换 |
| 自定义 API 中转（任意协议） | **Dubias**（3 轮） | 覆盖 80+ 模型库 |
| 其他库外模型 ID | **Dubias**（3 轮） | 避免 TraceOne 误拒识 |

归一化逻辑包括：
- **Effort 后缀剥离**：比对前自动剥离 `-none`、`-minimal`、`-low`、`-medium`、`-high`、`-xhigh`、`-max`、`-ultra`、`-persistent`、`-thinking`、`-tiered`。
- **Orchestrator 映射**：将 `gemini-pro-orchestrator-*` 映射到对应的规划模型家族（探测反映规划器身份而非执行器）。
- **相对档位比较 (`MODEL_TIERS`)**：区分 **疑似降智 (`downgraded`)**（高置信命中同家族*更低档位*）与 **模型不匹配 (`mismatched`)**（跨家族或同/更高档位）。
- **等价库规则 (`DUBIAS_EQUIVALENCE`)**：将 Dubias 中合并/别名的模型视为等价（`gpt-6.1-sol` ↔ `gpt-6-astra`、`deepseek-flash` ↔ `deepseek-v4.1-flash-1017`）。

---

## 6. 统一判定状态机

实现位于 `src/core/verdict.mjs`，所有引擎输出都会归一到 5 个状态：

| 状态 | 含义 | Dubias 规则（默认 `passThreshold = 80%`，可配 `50%–95%`） | TraceOne 规则（`TRACEONE_MARGIN_BAND = 0.15`） |
| --- | --- | --- | --- |
| **`verified`** | 一致通过 | 命中目标模型且 `probability >= threshold`（3 轮有效） | 命中目标路由且通过支持度门控 |
| **`downgraded`** | 疑似降智 | 高置信命中同家族更低档位且 `probability >= threshold` | 命中同家族更低档路由且通过支持度门控 |
| **`mismatched`** | 模型不匹配 | 高置信命中其他模型且 `probability >= threshold` | 命中其他路由且通过支持度门控 |
| **`mixed`** | 疑似灰测 / 混流 | `0.46 <= probability < threshold`，或有效样本不足 3 份 | 被门控拒识，但 `support >= threshold - 0.15` |
| **`inconclusive`** | 无法判定 / 库外 | `out_of_bank`、`not_model`、`probability < 0.46` 或无法解析 | `out_of_bank`、JSON 无效（不足 48 对）或低于边界带 |

**关键语义区分（`support` vs `probability`）**：TraceOne 输出的是开集逻辑回归**支持度 (`support`)**而非校准后验概率，因此 `verdict.probability` 严格保持 `null`（绝不用 `Number(null)` 误转为 `0.0%`）。`src/worker.mjs` 中的 `sanitizeHistoryRecord()` 还会自动修复旧版 `v0.1` 历史记录中残留的 `probability: 0`。

---

## 7. 隔离、安全与隐私边界

实现位于 `src/node/probe-runners.mjs` 与 `src/worker.mjs`：

- **按 CLI 最小环境变量白名单**：子进程仅继承 `COMMON_ENV_KEYS`（`PATH`、`HOME`、`USER`、`LOGNAME`、`TMPDIR`、`LANG`、`LC_ALL`、`SHELL`、`XDG_CONFIG_HOME` 及代理变量）与对应 CLI 的专属变量（Codex 仅 `CODEX_HOME`/`OPENAI_*`，Claude 仅 `CLAUDE_CONFIG_DIR`/`ANTHROPIC_*`，Antigravity 仅 `GOOGLE_API_KEY`/`GEMINI_API_KEY`），绝不跨供应商泄漏密钥。
- **只读且禁用工具的子进程**：探测通过 `codex exec`、`claude -p`、`agy --print` 以只读禁工具模式运行，默认超时 `150s`（可配 `30–300s`），中断/超时时按进程组清理，stdout 上限 `256 KiB`。
- **严格 URL 校验**：自定义 API Base URL 必须使用 `https://`（仅本机 `localhost` / `127.0.0.1` 允许 `http://`），拒绝内嵌账号密码或查询参数。
- **密钥与存储**：可选 API Key 仅加密保存在 `orca.secrets`（系统钥匙串），绝不写入 `orca.storage` 或历史记录。历史记录上限为 `40` 条 / `180 KiB`。
- **安全推入窗格**：手动模式推入提示词严格使用 `enter: false`（绝不自动发送），并遵守 Orca `4,096` 字符终端限制。
- **宽屏标签页入口 (`fp.openTab`)**：使用 `editor.open`（`workspace:write` 权限），优先打开工作区已有 `.modelfp` 或内置模板，必要时仅在 `.orca/model-fingerprint.modelfp` 写入最小占位文件。
- **隐私安全摘要**：`formatDiagnosticSummary()` 会自动剔除 API Key、URL、原始提示词与生成的原始数字列表。
- **受限目录扫描**：`src/node/orca-context.mjs` 读取本地会话元信息时使用 `realpath` 白名单约束范围，绝不读取凭证文件、授权库或未公开本地 HTTP 端口。

---

## 8. 校验与开源致谢

在插件目录运行本地验证：

```bash
npm test
orca plugin validate .
orca plugin inspect .
```

测试套件（`tests/*.test.mjs`）覆盖了 TraceOne/Dubias 引擎封装、CLI 参数与环境变量隔离、URL 校验、模型归一化、判定边界（含旧记录 `probability: 0` 修复）、中英 i18n 键对齐、纯 HTML 渲染器以及 worker RPC 契约。

上游 MIT 许可证与固定 SHA-256 校验和详见 [NOTICE.md](../NOTICE.md)。
