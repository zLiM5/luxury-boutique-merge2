# 工作室研发宪法、任务路由与项目红线（AGENTS.md）

本文件是 **L0 宪法与路由层**：定义跨项目通用的**六大架构与产品不变量**、**全生命周期 5 道质量闸门（Gate 0–4）**与**按任务触发的规范索引**。任何新特性开发或跨项目复用均须严格遵守。

---

## 1. 四层规范架构与成熟度分级（T1 / T2 / T3）

| 层级 | 文件路径 | 定位与复用规则 |
| :--- | :--- | :--- |
| **L0 宪法路由** | `AGENTS.md`（本文件） | 核心不变量、5 道闸门与必读路由，新项目几乎零改直接复用 |
| **L1 通用标准** | `standards/01`–`06_*.md` | 6 大专业学科总纲（零项目专有名词），100% 跨项目直接复制 |
| **L2 准入模板** | `standards/templates/*.md` | 《新特性 RFC》《视觉圣经》《发版签收单》，表单化防漏项 |
| **L3 项目实例** | `docs/08_开发避坑复盘与高复用规则规范.md` + `game/qa/qa.config.json` | 本项目专属风格参数、数值阈值、历史踩坑案例与 QA 驱动配置 |

**成熟度分级裁剪**：立项或开新功能时先确认目标级别——`T1 原型验证`（保核心手感与不崩溃）、`T2 Demo/MVP`（全闭环体验 + 视觉对标 + 自动化门禁）、`T3 商业化上线`（补全埋点、LiveOps、防作弊、平台合规与真机压测）。详见各 `standards/` 末尾裁剪矩阵。

---

## 2. 按任务类型必读路由表（Task Routing）

- **新特性立项 / 策划案 / 数值 / 商业化 / 活动 / 叙事**：先读 [游戏设计总纲](standards/01_game_design_standard.md)，填写 [Feature RFC 模板](standards/templates/feature_rfc_template.md) 过 Gate 0 后方可开工。
- **美术原画 / 生图 / 角色场景道具 / UI 排版 / 动效特效**：先读 [美术与 UI 总纲](standards/02_art_and_ui_standard.md) 与 [视觉圣经模板](standards/templates/art_bible_template.md)，并核对本作风格与防侵权参数（`docs/08`）。
- **音频资产 / DSP / 交互手感与 Juice**：先读 [音频与手感总纲](standards/03_audio_and_feel_standard.md)。
- **功能编码 / 重构 / 存档 / 渲染 / 多端构建**：先读 [技术架构总纲](standards/04_engineering_architecture_standard.md) 与本作 `docs/08` 避坑案例。
- **埋点 / Remote Config / LiveOps / 隐私版权审核**：先读 [数据、LiveOps 与合规总纲](standards/05_liveops_analytics_compliance_standard.md)。
- **QA 门禁 / 验收评审 / 发版**：先读 [QA 与发版治理总纲](standards/06_qa_and_release_governance.md)，执行 `qa:*` 套件并填写 [发版签收单](standards/templates/release_signoff_template.md)。

---

## 3. 六大不可违背的全局不变量（Global Invariants）

1. **架构与生命周期不变量**：
   - **SSOT 单一真相源**：渲染永远是动态状态的投影，禁硬编码进度下标；状态改变须立即触发统一刷新。
   - **完备流契约**：任何阻塞交互流必须同构实现 `enter / complete / cancel / error` 四条路径，跳过/取消必同步推进指针、清定时器并释放模态锁。
   - **统一栈与零泄漏**：新弹窗/场景/音轨须注册到统一调度中心（禁止散落手写互斥布尔）；临时特效统一入受控瞬态层，销毁前递归停止关联动效，异步回调首行校验对象存活，及时释放离屏纹理与事件监听；高频刷新保留节点基准坐标。
   - **安全与幂等**：`SaveState` 新增字段必带旧档默认值迁移；离线/倒计时防时钟倒拨；UI 展示数值与结算函数同源；领奖/购买/广告加幂等锁；资源引用一律使用相对路径（禁 `/assets/...`）；宿主 API（存储/音频/震动/分包/广告 3 态）全收口至 `PlatformAdapter`。
2. **游戏设计与经济不变量**：
   - 任何新系统必声明 `Sink → Core Action → Source → Flywheel` 正向反哺，**禁止孤岛付费系统与纯台词伪选项**；遵循渐进披露，严控主屏入口密度。
   - 经济平衡必由真实业务代码跑多画像仿真（`0` 软锁、`0` 死单、主动核心玩法占收益主导），概率系统有保底；调数值必跑 FTUE 全引导回归。
3. **美术、UI 与体验不变量**：
   - **图文分离**（禁将需本地化的可读文字烤死在贴图里）与**商标防侵权改形**；场景底图零残留 AI 假 UI/乱码/重影；抠图无白边且闭合内孔镂空。
   - 按钮全走统一工厂（禁裸 `Graphics` 充当按钮、禁泄漏未处理 Emoji、禁死资产），全控件热区 `>= 44×44px`，全部视图/弹窗显式接入 `safeTop`/`safeBottom`、开启 `wordWrap`+`breakWords` 并防大屏孤立标点换行；弹窗时横幅排队；负向操作统一“震动 + 音效 + Toast”。
4. **音频与手感不变量**：
   - 5 轨分类清晰，清单 100% 实装入缓存；多工具独立音色 + 连续反馈升调；静音状态持久化且静音下 100% 可玩；DSP 零削波、零直流、响度达标、循环音轨零接缝爆音、SFX 频谱去重。
5. **数据、LiveOps 与合规不变量**：
   - 核心漏斗与 Source/Sink 埋点随功能同步交付；关键阈值与活动配置化并具备 Kill Switch 降级能力；随机概率公示、广告标识清晰、高危操作二次确认、隐私合规。
6. **可观测性与 QA 不变量**：
   - 测试探针仅在 `DEV`/`?qa=1` 激活且 `?qa=1` 跳过 SW 缓存；所有可交互元素标注语义前缀（`qa:*`），**新特性必须同 PR 附带回归/Chaos 用例**。

---

## 4. 新特性开发 5 道强制闸门（Gate 0–4）

1. **Gate 0 立项**：填完 `Feature RFC`（明确支柱、循环闭环、数值、解锁、埋点、架构方案）→ **未过不开工**。
2. **Gate 1 入库**：资产过 `Art Bible` + 版权图文分离 + 物理/DSP 脚本（0 失败）→ **未过不进交付目录**。
3. **Gate 2 编码**：接入统一调度栈、旧档迁移、账实同源、资源释放、相对路径与 `qa:*` 探针 → **未过不合入**。
4. **Gate 3 回归**：跑通配置驱动自动化全门禁（目标 `0 FAIL / 0 WARN`）。
5. **Gate 4 签收**：反拍马屁视觉对比评审 + L4 真机手感/GPU 帧率/混音/盲测签收。

---

## 5. 本项目自动化 QA 命令速查（在 `game/` 目录执行）

- `npm run build`：TypeScript 零报错编译与生产构建
- `npm run qa:static`：设计系统、配置驱动安全区自动发现、绝对路径、JSON 图谱与平台隔离（M01 / M11 / M14）
- `npm run qa:assets`：全资产尺寸、KB 上限、白边与硬裁切审计（M07）
- `npm run qa:audio-dsp`：WAV 响度、削波、循环接缝与频谱相似度（M08）
- `npm run qa:economy`：真实 `GameState.ts` 三画像百局经济仿真（M09）
- `npm run qa:design`：叙事情绪对齐、立绘映射全覆盖与系统飞轮（M16）
- `npm run qa:playtest` / `npm run qa:extended`：Playwright 全流程、44px 热区、安全区、Chaos、抖音广告 3 态与包体审计
- `npm run qa:full`：一键全谱系 17 项门禁验收（目标 `17 PASS / 0 WARN / 0 FAIL`）
