# AGENTS.md — MachineMax Blockbench 插件

## 全局约定

### 技术栈
- **语言**: ES6+ JavaScript（无 TypeScript）
- **模块系统**: CommonJS（`require` / `module.exports`）
- **构建工具**: esbuild（`scripts/build.js`），打包为 IIFE
- **测试框架**: bun test（`test/` 目录）
- **UI 框架**: Vue 2（Blockbench 内嵌）

### 导入图

```
plugin.js                      # 插件入口（103行）
  ├── utils/logger.js           # 统一日志
  ├── utils/persistence.js      # 配置保存/加载（Project Property；scheduleSave 300ms）
  │     ├── core/config.js      # 工厂函数 + 版本迁移引擎（433行）
  │     │     └── core/config_defaults.js  # 已废弃的默认值快照（88行，无人引用）
  │     └── core/content_pack.js  # 内容包目录 I/O（548行）
  │           └── utils/file_writer.js  # 文件写入封装
  ├── core/undo.js              # 原生撤销桥 + runConfigEdit/withUndoEdit + mm_config_changed（约640行）
  ├── core/project_scale.js     # 工程级缩放 config.scale：默认 1.0 / float32 合法性 / 导出解析
  ├── ops/                      # 业务操作层：31 个动作 + 撤销边界
  │     ├── index.js            # 聚合导出（ops.createPart / ops.setField …）
  │     ├── field.js            # setField + 字段级副作用
  │     ├── part.js / variant.js / sub_part.js / subsystem.js / element.js
  │     └── pack.js / project.js / session.js / shared.js
  │           ├── core/config.js      # 零件/变体/子零件等工厂
  │           ├── core/element_markers.js
  │           ├── core/naming.js
  │           ├── doc/                # 路径 / 投影 / 引用 / 值校验 / 读盘宽容解码（load.js）
  │           └── core/undo.js        # 每个操作内部 runConfigEdit
  ├── utils/notify.js            # 用户通知（Toast）
  ├── services/                  # 文件系统 / 导出闸门 / 图标渲染 / 方块 UV / 程序化做旧贴图
  │     ├── issues.js            # collectAllIssues / dedupeIssues / toProblem / probeEncodable（问题清单单一真源）
  │     ├── export.js            # canExport（清单 + 编码试跑） + executeExport 聚合出口
  │     ├── export_pipeline.js   # executeExport（生成器 + 写盘）
  │     ├── safe_part_ids.js     # 写盘前 partId 断言
  │     ├── import.js            # 文件读取 + 带注释 JSON 解析（解析在 lib/json_text.js）
  │     │     └── lib/json_text.js  # 纯文本：去 BOM / 剥 // 注释后 JSON.parse（无 fs）
  │     ├── import_plan.js       # 纯策略：导入计划 + 整批冲突决议 + 变体倍率评估（无 I/O）
  │     ├── pack.js              # 内容包创建/打开 + 依赖链解析
  │     ├── icon_paths.js        # 纯 planner：图标三态 / resource location
  │     ├── icon_visibility.js   # 纯函数：start/end/auto_end → 可见 UUID 集
  │     ├── icon_fit.js          # 纯函数：AABB → 正交 zoom / target
  │     ├── icon_generator.js    # 离屏渲染 + PNG 写盘（不写 _uiState）
  │     ├── aging_surface_sampler.js # Cube UV → 模型空间采样；共享 UV 覆盖报告与非 Cube 使用检查
  │     ├── aging_surface_graph.js # SurfacePatch 像素节点、共边缝合与测地到达时间
  │     ├── aging_texture_generator.js # 确定性涂层风化 / 成核-生长掉漆与锈蚀及 16 阶段像素生成
  │     ├── aging_texture_preview.js # 原生 TextureLayer 临时叠加与载具截图状态恢复
  │     ├── aging_texture_project.js # Project 清单、普通纹理写入、手绘修改检测与撤销快照
  │     ├── aging_texture_export.js # 当前贴图画布 → 完整 16 阶段 PNG 集的路径检查与批量写盘
  │     ├── cube_uv.js           # 清空方块六面 UV（碰撞几何不可见化，原生 uv_only 撤销）
  │     └── validate.js          # collectIssues（业务规则；P4 从 mode/ 下沉）
  ├── import/                    # 导入编排（docs/15）
  │     ├── drag_import.js       # importParts：菜单多选 + 拖拽共用（一次撤销 / 一次决议 / 一条提示）
  │     ├── conflict_dialog.js   # 整批冲突决议（overwrite / skip / rename / cancel）
  │     ├── scale_dialog.js      # 变体倍率与 config.scale 不一致时的采用/保留决议
  │     └── bone_resolver.js     # 骨骼名反查 → element_markers + _unresolved_bones
  ├── mcp/                       # MCP 工具层（P5；docs/12）
  │     ├── index.js             # MCP_QUEUE 注册/注销 + 生命周期
  │     ├── tools.js             # 15 个工具实现（只读/定义目录/细粒度/整件/validate/方块 UV）
  │     ├── params.js            # MCP.z 参数形状
  │     └── result.js            # OpResult → MCP 返回信封
  ├── mode.js                    # 模式生命周期 + 注册（344行）
  │     ├── core/element_markers.js  # 标记类型系统 + 缺失配置修复（约990行）
  │     ├── core/content_pack.js
  │     ├── utils/persistence.js
  │     ├── utils/notify.js
  │     ├── mode/icons.js        # Outliner 图标刷新（82行）
  │     ├── mode/patches.js      # 原型猴子补丁 + 右键菜单（623行）
  │     ├── mode/validation_check.js # Problems → 原生清单适配
  │     ├── mode/toolbar.js      # 工具栏 Action 注册（185行）
  │     └── ui/App.vue.js        # Vue 属性面板（懒加载，约1844行；计算属性只读）
  │           ├── ui/SubPartPanel.vue.js
  │           ├── ui/HitBoxPanel.vue.js
  │           ├── ui/SignalFlowPanel.vue.js  # 信号流图面板（579行）
  │           │     └── lib/signal_graph.js  # 信号拓扑图数据模型（445行）
  │           ├── ui/KeyNameEditor.vue.js    # 两段式键名编辑（命名空间 + 名称，四面板共用）
  │           ├── ui/components/field_issues.js # 终端字段校验标注 mixin
  │           ├── ui/tag_dialog_helper.js
  │           └── ui/dialogs/    # 对话框子组件
  │                 ├── icon_generator_dialog.js # 生成图标：设置 → 预览 → 写入
  │                 ├── aging_texture_dialog.js # 选涂装 / 三强度 / seed / 阶段预览 / 入贴图列表 / PNG 导出
  │                 ├── pack_setup_dialog.js    (805行)
  │                 ├── subsystem_dialog.js     (600行)
  │                 └── connector_dialog.js     (506行)
  └── ui/menu.js                 # BarMenu（319行）
        ├── utils/persistence.js  # saveConfig / scheduleSave（300ms 防抖）
        ├── services/issues.js    # 问题清单单一真源（面板 / 原生校验 / 闸门）
        ├── import/drag_import.js # 导入入口：importParts（菜单多选，docs/15）
        ├── utils/file_writer.js
        ├── core/content_pack.js
        ├── mode.js (runValidation)
        ├── generators/          # 导出格式生成器
        │     ├── part_generator.js (48行)
        │     ├── subsystem_generator.js (56行)
        │     ├── connector_generator.js (57行)
        │     ├── material_generator.js (44行)
        │     ├── lang_generator.js (47行)
        │     └── meta_generator.js (58行)
        ├── managers/            # 内容包 CRUD 管理器
        │     ├── subsystem_manager.js (287行)
        │     ├── connector_manager.js (202行)
        │     └── material_manager.js (183行)
        └── codec/               # 序列化/反序列化框架
              ├── Codec.js       # 核心组合子库（567行）
              ├── codecs/        # 类型级 Codec 定义（8个）
              └── index.js
```

### 导出模式
```js
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ... };
}
```

### 日志
- 使用 `createLogger('ModuleName')` 创建模块日志器
- `log.debug()` 在生产构建中被 `DEBUG_ENABLED=false` 守卫短路

### 撤销（Blockbench 原生）
- **结构性动作**（新建/删除零件、变体、子系统、标记、内容包路径/元数据/依赖）与
  **字段编辑**一律写成 `src/ops/` 的操作函数：校验前置 → 内部 `runConfigEdit(label, ...)`
  → 返回 `OpResult`。对话框 / 菜单 / 工具栏 / 面板**只调用操作函数**，不要在自己的
  `onConfirm`/`click` 上再包撤销。
- 面板字段编辑统一走 `ops.setField`（`SubsystemPanel` / `ConnectorPanel` 只 emit
  `field-change`，不直接写 `config`）。
- **字段编辑**统一走 `ops.setField`；不再新增 `wrapMethodMap` 包装（旧入口若仍保留包装，
  必须保证内部只调用一次 `runConfigEdit`，避免双记录）。
- **批量动作**（如批量导入）在外层用一次 `runConfigEdit`，内层操作作为嵌套编辑并入。
  导入已在 0.5.5 收口为 `importParts`：冲突决议先于开记录，整批一次编辑、**无嵌套**（docs/15）。
- **变更事件单一出口**：`runConfigEdit` 提交后派发 `mm_config_changed`；UI 只订阅一次做
  `refreshOutlinerIcons()` + `markerVersion.v++` + `scheduleSave()`。不要在 op 里 toast/落盘/刷新。
- **计算属性只读**：`App.vue.js` 的 computed 不得 `$set` / `delete` 配置；缺失条目由
  `loadConfig.repairMarkerConfigs` 一次性补建，运行时用面板「创建配置」按钮走 `ops.mark*`。
- 面板模板不要用 `v-model` 直接绑配置字段：改用 `:value` / `:checked` + `@change`，
  否则快照拿到的是"改完之后"的值，撤销记录变成空记录
- 只改 `_uiState` / 本地状态的逻辑不要包装（`_uiState` 不进快照）
- 撤销合并默认关闭：`runConfigEdit(label, fn, { coalesce: true, mergeKey })` 才合并；
  结构性动作与 MCP 调用一律 `coalesce:false`（docs/13 §6.4）
- 新增变更入口后自测：改一次 → `Ctrl+Z` 能回退、`Ctrl+Y` 能重做
- 设计文档：[docs/11-接入Blockbench原生撤销.md](./docs/11-接入Blockbench原生撤销.md)
- 分层约定（P1–P5 已落地）：[docs/13-业务逻辑层与配置文档API.md](./docs/13-业务逻辑层与配置文档API.md)
- MCP 工具（P5 已实现）：[docs/12-MCP工具接入.md](./docs/12-MCP工具接入.md)

### 测试
- 测试文件位于 `test/`，模式 `test/**/*.test.js`
- Mock 层在 `test/mocks/blockbench.js`，模拟 Blockbench 全局对象
- 夹具在 `test/helpers.js`

### 版本发布与上游技能包

插件 `dist/machine_max_bb_plugin.js` 会作为随包插件进入兄弟仓库 Machine-Max 的
`skills/blockbench-content-pack`。三处内容必须与发布版一致：资产
`assets/plugins/machine_max_bb_plugin.js`、`bundle-manifest.json` 的 `plugin` 块
（revision / version / bytes / sha256）、`SKILL.md` 的版本与 schema 快照数量文案。

- **触发时机**：`package.json` 版本号变更并重建 dist 后，同步一次；普通开发构建不动上游。
- **同步命令**：`node scripts/sync-skill-bundle.js --apply`（默认写
  `<repo>/../Machine-Max/skills/blockbench-content-pack`，可用 `--source` 指定）；
  `node scripts/sync-skill-bundle.js` 为只读校验，零漂移退出 0。
- **上游提交**：只含上面三个文件，提交信息沿用
  `chore(skill): 随包 Blockbench 插件更新至 <version>`。
- **schema 快照不归本脚本管**：`references/schemas/` 由上游 `./gradlew syncSchemas`
  生成；本脚本只校验 `manifest.schemas.file_count` 与 SKILL.md 的数量文案一致。
- **先问用户再动上游的情况**：上游仓库有他人未提交改动、这次版本号变更还属于 WIP
  不确定是否对外发布、或无法确认是否应该跨仓库写盘/提交。跨仓库操作会碰到别人的
  工作区，不要默认代为提交。

### 子模块文档
- [src/ops/AGENTS.md](./src/ops/AGENTS.md) — 业务操作层
- [src/core/AGENTS.md](./src/core/AGENTS.md) — 数据模型层
- [src/ui/AGENTS.md](./src/ui/AGENTS.md) — 用户界面层
- [src/mode/AGENTS.md](./src/mode/AGENTS.md) — 模式层
- [src/codec/AGENTS.md](./src/codec/AGENTS.md) — 序列化/反序列化层
- [src/services/AGENTS.md](./src/services/AGENTS.md) — 服务层（导出闸门）
- [src/mcp/AGENTS.md](./src/mcp/AGENTS.md) — MCP 工具层（协议适配）
