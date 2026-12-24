[English](README.md) | **简体中文** · [技术原理文档](docs/TECHNICAL.zh-CN.md)

# Model Fingerprint（`orc-model-fingerprint`）

**一眼看清你当前选用的 AI 模型，到底是不是“真身”。**

一个专为 Orca 设计的插件，用来检测 **Codex**、**Antigravity**、**Claude** 订阅（以及自定义 API 中转和手动离线会话）中是否存在**隐性降智**或**静默偷换模型**。

![Model Fingerprint 暗色宽屏主界面：分组订阅列表、克制单色操作按钮与右侧检测详情面板](assets/cover.png)

---

## 这是干嘛的？

使用 AI 服务或第三方中转时，偶尔会遇到“选的是旗舰模型，实际后端却给你路由到了更弱的模型”（俗称**降智**或**偷换**）。直接问模型 *“你是谁？”* 没有用——系统提示词或中转代理可以轻易伪造回答。

**Model Fingerprint** 在 Orca 里提供一键**手动**指纹检测，给出 4 类直观结论：

- **一致通过（Verified Match）**：统计偏好与你选择的模型吻合。
- **疑似降智 / 模型不匹配（Downgraded / Mismatched）**：输出特征高置信度指向更低档或其他模型。
- **疑似灰测 / 混流（Mixed）**：得分处于边界区间，可能存在灰测或混合路由。
- **无法判定 / 库外模型（Inconclusive）**：目标模型暂不在指纹库内，插件**主动拒判，绝不误报降智**。

---

## 界面预览

*以下截图均为脱敏演示数据（使用 `@example.com` 占位账号）。*

| 暗色模式 · 疑似降智告警 | 亮色模式 · 克制单色界面 |
| --- | --- |
| ![暗色模式检测到疑似降智，行内标出实际归因模型与候选权重条](assets/screenshot-dark.png) | ![亮色模式中性单色界面与右侧通过详情面板](assets/screenshot-light.png) |

| 420px 侧栏 & 检测历史（中文） | 内置「检测方法」说明页 |
| --- | --- |
| ![420px 窄侧栏订阅分组（含宽屏标签页按钮）与修复后的纵向检测历史视图](assets/screenshot-zh.png) | ![插件内置检测方法页：双引擎原理、判定规则与隐私边界](assets/screenshot-method.png) |

---

## 怎么使用？

### 1. 安装

在 Orca 中打开 **Settings → Plugins**（Orca Community Plugins 市场）搜索安装 **`Model Fingerprint`**（`JRBaggins/orc-model-fingerprint`），或使用命令行安装：

```bash
orca plugin install https://github.com/JRBaggins/orc-model-fingerprint.git
```

### 2. 在「侧栏模式」和「宽屏标签页」之间切换

插件默认在 Orca 右侧边栏（`420px`）打开。想切换到更舒展的**宽屏标签页（Tab Mode）**，有 4 种方式：

- 点击侧栏右上角的 **`↗`**（**在宽屏标签页打开**）图标按钮。
- 点开侧栏左上角切换菜单，选择 **「在宽屏标签页打开」**。
- 命令面板执行 **`Model Fingerprint: Open Wide Tab`**。
- 直接把右侧边栏拖宽到 **`>= 760px`**，会自动切换为双栏宽屏布局。

### 3. 三种检测方式

1. **订阅 CLI（默认推荐）**：自动识别当前工作区的订阅、账号、模型与思考强度（Effort）。
   - 悬停某一行点 **`▶`**，单独检测一个模型。
   - 点分组头的 **「测本组」**，检测整个订阅。
   - 悬停左侧状态图标可勾选多个模型批量测；点开模型详情页还可点 **「测全部 Effort」**。
2. **自定义 API 中转**：支持 OpenAI Responses、Chat Completions、Anthropic Messages 与 Gemini 兼容接口；可选 API Key 仅加密保存在 `orca.secrets`（系统钥匙串）。
3. **手动 / 当前会话离线打分**：生成挑战题，复制或安全推入当前 Orca 终端输入框（不会自动回车发送），粘贴回复即可本地离线打分。

---

## 它是怎么做到的？（通俗版原理）

可以把模型指纹理解成**“认笔迹 / 认说话习惯”**，而不是“看它自报的身份证”。

每个大模型在训练后，面对**禁用工具的自发选择任务**时，都会暴露出稳定且独特的偏好——比如它“随口报数字”时更爱写哪些数、提到某个品类时第一反应说出哪个品牌。插件把这些统计偏好和离线参考库做比对，就能判断它背后是不是同一个模型。

| 引擎 | 轮数 | 覆盖范围 | 一句话理解 |
| --- | --- | --- | --- |
| **TraceOne（`pairs48`）** | **1 轮**（快测） | **17 路离线内置**（11 路 Codex GPT + 6 路 Antigravity Gemini） | 一次问 48 对 `[数字, 品牌]`，直接用本地内置参考库比对，最快最省额度。 |
| **Dubias（`lmfpd-sdk`）** | **3 轮**（广谱） | **80+ 模型**（Claude、GPT、Gemini、DeepSeek 等） | 发 3 轮随机数字任务（`292–332` 个 `1–355` 整数），先过滤脚本假随机，再算校准概率；约 7.5 MB 指纹库按需下载到系统缓存。 |
| **自动路由 + 防误报** | 自动 | 全通道 | 已覆盖的 Codex/Gemini 自动走 1 轮快测省额度，Claude、自定义 API 和新模型自动切到 Dubias；库外模型直接标记为 **无法判定**，避免误报。 |

> **想看完整的算法细节、架构图、判定阈值和子进程隔离方案？**
> 请阅读专门的 **[技术原理与架构深度文档（中文）](docs/TECHNICAL.zh-CN.md)**（或 **[English version](docs/TECHNICAL.md)**），也可以直接在插件里打开 **记录与工具 → 检测方法** 查看摘要。

---

## 安全与隐私

- **纯手动触发**：绝不在后台静默定时探测，激活插件时也不自动联网下载指纹库。
- **不读凭证文件**：CLI 探测在只读、禁用工具的隔离子进程里运行，并按供应商做最小环境变量白名单隔离。
- **密钥只存钥匙串**：自定义 API 密钥仅保存在 `orca.secrets`，绝不写入明文配置或历史记录。
- **摘要自动脱敏**：复制出的诊断摘要不含密钥、接口地址、原始提示词或原始数字序列。

---

## 开发与校验

```bash
npm test
orca plugin types .
orca plugin validate .
orca plugin inspect .
orca plugin dev load . --approve
```

## 协议与第三方声明

MIT License。内置开源引擎的归属与固定 SHA-256 校验和见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。
