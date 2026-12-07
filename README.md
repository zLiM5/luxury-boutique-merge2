# 二奢老板娘（Luxury Boutique Merge-2）

一款基于 **TypeScript + PixiJS v8 + GSAP + Vite** 构建的竖屏二合（Merge-2）模拟经营小游戏项目，融合“二奢鉴真翻新二合棋盘 + 短剧剧情推进 + 连锁店铺与店员养成”。

本仓库同时包含完整的策划文档（`docs/`）、跨项目可复用的游戏研发规范体系（`standards/`、`AGENTS.md`）以及配置驱动的自动化 QA 门禁套件（`game/qa/`）。

---

## 核心特性

- **二合核心棋盘与奢护玩法**：支持多条奢品合成链、障碍清理、订单交付、图鉴系统与奢护小游戏（`MergeBoardView` / `BoardSkinBaker` / `CodexModal` / `LuxuryCareMinigame`）。
- **短剧演出与店铺经营**：基于 PixiJS 的短剧舞台与大厅场景（`PixiDramaStage` / `PixiLobbyView`），配合章节剧情、顾客订单、分店扩张与主角换装（`game/src/data/*.json`）。
- **店员招募系统**：内置招募引擎与抽卡演出表现（`StaffGachaEngine` / `StaffGachaModal` / `GachaRevealOverlay`）。
- **音频与跨端支持**：独立 `SoundManager` 音频管理、`PlatformAdapter` 宿主能力收口，以及 Vite 插件自动生成的 PWA 离线缓存与版本清单（`sw.js` / `version.json`）。
- **全流程自动化 QA 门禁**：涵盖静态代码与安全区审计、图片资产白边/包体审计、WAV 音频 DSP 审计、真实 `GameState` 经济仿真、叙事配置校验以及 Playwright 端到端压测。

---

## 技术栈

- **渲染与动效**：PixiJS `^8.8.1`、GSAP `^3.12.7`
- **语言与构建**：TypeScript `^5.7.3`、Vite `^6.1.1`
- **自动化测试**：Playwright `^1.65.1`、Node.js、Python 3（资产与音频 DSP 审计）

---

## 快速开始

### 环境要求

- Node.js 18+（建议 20+）
- npm 9+
- （可选）Python 3（仅运行资产/音频 DSP 审计或资产处理脚本时需要）

### 本地开发与构建

```bash
cd game
npm install

# 启动本地开发服务器（默认端口 8800）
npm run dev

# 类型检查并构建生产包（输出至 game/dist/）
npm run build

# 本地预览生产构建
npm run preview
```

---

## 自动化 QA 门禁命令

在 `game/` 目录下可执行以下审计与测试套件：

```bash
# 静态规范、设计系统与平台隔离审计
npm run qa:static

# 全资产尺寸、体积与边缘质量审计（需 Python 3）
npm run qa:assets

# WAV 音频响度、削波与频谱审计（需 Python 3）
npm run qa:audio-dsp

# 基于真实 GameState.ts 的多画像经济仿真
npm run qa:economy

# 叙事情绪对齐、立绘映射与系统配置校验
npm run qa:design

# Playwright 自动化试玩与扩展压测（首次使用需先 npx playwright install chromium）
npm run qa:playtest
npm run qa:extended

# 一键运行完整 QA 套件
npm run qa:full
```

---

## 目录结构

```text
.
├── AGENTS.md              # 研发宪法、全局不变量与质量闸门索引
├── LICENSE                # MIT 开源协议
├── README.md              # 项目说明
├── art_concepts/          # 立项阶段视觉概念参考图
├── docs/                  # 完整游戏设计文档、资产清单与开发避坑复盘
├── standards/             # 跨项目通用研发总纲与准入模板（策划/美术/音频/架构/合规/QA）
└── game/                  # 游戏主工程
    ├── index.html
    ├── package.json
    ├── vite.config.ts     # Vite 构建配置与 PWA Service Worker 生成插件
    ├── public/            # 成品静态资源（场景、角色、道具、UI、音效、PWA 图标）
    ├── src/               # TypeScript 游戏源码（audio / board / core / data / lobby / qa / sdk / story）
    ├── qa/                # 配置驱动的自动化 QA 审计与 Playwright 测试套件
    └── tools/             # 资产与音频生成处理工具脚本
```

---

## 概念视觉参考

| 店铺主界面 | 二合核心棋盘 | 鉴真打假 |
| :---: | :---: | :---: |
| ![店铺主界面](art_concepts/04_%E5%BA%97%E9%93%BA%E4%B8%BB%E7%95%8C%E9%9D%A2.jpg) | ![二奢二合核心棋盘页](art_concepts/05_%E4%BA%8C%E5%A5%A2%E4%BA%8C%E5%90%88%E6%A0%B8%E5%BF%83%E6%A3%8B%E7%9B%98%E9%A1%B5.jpg) | ![鉴真打假页](art_concepts/01_%E9%89%B4%E7%9C%9F%E6%89%93%E5%81%87%E9%A1%B5.jpg) |

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
