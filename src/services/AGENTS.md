# AGENTS.md — src/services/（服务层）

## 概览

以文件系统 / 导出闸门等「不参与配置撤销、不暴露给 MCP」的用例为主；做旧纹理另将资源清单接入 Blockbench 原生纹理撤销。依赖顺序固定：
`core → doc → ops → services → ui/mcp`。

```
src/services/
├── issues.js          # collectAllIssues / dedupeIssues / toProblem / probeEncodable（问题清单单一真源）
├── export.js          # canExport（清单 + 编码试跑） + executeExport 聚合出口
├── export_pipeline.js # executeExport（生成器 + 写盘 + schema 注入）
├── safe_part_ids.js   # assertSafePartIds
├── import.js          # readTextFile / parseJSONWithComments / readJsonFile（解析在 lib/json_text.js）
├── import_plan.js     # 纯策略：planImports / resolvePlan / assessImportScales（导入计划、整批冲突与变体倍率，无 I/O）
├── pack.js            # createPack / openPack / readPackMeta / 依赖链解析
├── icon_paths.js      # 纯 planner：part.icon 三态 / resource location
├── icon_visibility.js # 纯函数：start/end/auto_end → visible（含祖先）/ retained（不含祖先）
├── icon_fit.js        # 纯函数：AABB → 正交 zoom / target
├── icon_generator.js  # 离屏渲染 + PNG 写盘（128 / 256 / 512，默认 128）
├── cube_uv.js         # clearCubeUv / resolveCubes：清空方块六面 UV（碰撞几何不可见化）
├── aging_surface_sampler.js # Cube UV → 独立 SurfacePatch/像素 incidence、材质排除与共享 UV 统计
├── aging_surface_graph.js # 纯几何共边拓扑、像素邻接、边缘风险与 Dijkstra 到达时间
├── aging_texture_generator.js # 确定性风化 / 掉漆 / 锈蚀像素场与 16 阶段生成
├── aging_texture_preview.js # 原生 TextureLayer 临时叠加与截图后的状态恢复
├── aging_texture_project.js # Project 生成清单、Texture 写入、手绘保护与撤销 / 重做快照
├── aging_texture_export.js # 当前 Texture.canvas → 完整 16 PNG 批量落盘
└── validate.js        # collectIssues（唯一校验实现）
```

## 查找指引

| 任务 | 文件 | 说明 |
|---|---|---|
| 导出前校验 | `export.js` → `canExport(config)` | `issues.js` 的 `collectAllIssues`（`collectIssues` + `validateTree` 去重）+ `probeEncodable` 编码试跑，返回 `{ok, errors, warnings, issues}` |
| 导出前 partId 断言 | `safe_part_ids.js` → `assertSafePartIds(config)` | 任何 `mkdir` / `writeFile` 前调用；不安全 partId 直接抛错，不产生半个包 |
| 执行导出 | `export.js` → `executeExport(...)` | 聚合自 `export_pipeline.js`；`export_dialog` 只从 `export.js` 进入。写盘范围：`parts` / `lang` / `meta` / `geo` 由生成器重写；`recipe` 只改 `$schema` 行（未知 `type` 跳过）；`connectors` / `subsystems` / `materials` 原地导出时原样不动；`docs/schemas` 仅给还没有 docs 的新包铺副本 |
| 段数组转 Problem | `issues.js` → `toProblem(error, config)`（`export.js` 仍转出） | 固定层级 `parts/<id>/variants/<v>/sub_parts/<sp>/<container>/<item>/<field...>` |
| 问题合并 | `issues.js` → `dedupeIssues(primary, schema)`（`export.js` 仍转出） | `collectIssues` 优先，`validateTree` 只补空缺；不同字段不合并 |
| 导入文件读取 | `import.js` → `readTextFile` / `parseJSONWithComments` | 去 BOM、剥 `//` 注释（实现在 `src/lib/json_text.js`，无 fs）；冲突对话框与 ops 编排在 `import/drag_import.js` |
| 导入计划与冲突决议 | `import_plan.js` → `planImports(inputs, parts)` / `resolvePlan(plan, action)` | 纯函数：`new/existing/duplicate` 判定、`takenIds`、两遍 `finalId` 分配；不读盘、不写配置、不弹框。编排与 I/O 在 `drag_import.importParts`（docs/15） |
| 导入变体倍率 | `import_plan.js` → `assessImportScales(entries, currentScale)` / `describeScaleProblems` / `stripVariantScales` | 纯函数：收集各变体声明的 `scale`（缺省按 1.0）。非法值或批内不一致 → `ok:false` 并给出 `文件名 → variants.<名>.scale` 路径；全批一致但与 `config.scale` 不同 → `needsPrompt`，由 `import/scale_dialog.js` 问采用/保留。写入前用 `stripVariantScales` 收敛掉变体自带值（工程里只留 `config.scale`） |
| 内容包 fs | `pack.js` | 创建/打开/读 meta 的薄包装；`createPack(dirPath, meta, { namespace })` 的命名空间是导出目录名（省略时按 id 后缀推断，非法值在 mkdir 前拒绝）；`findPackInSiblings` / `resolveChainDependencies`（跳过内置 `machine_max:builtin`，返回 `unresolved`）/ `resolveDeclaredDependencies`（按 `meta.dependencies` 在父目录解析直接 + 一层间接依赖，返回 `declaredCount` 以区分"没声明"和"声明了但没找到"） |
| 图标生成 | `icon_generator.js` | `generate(config, options)`：离屏渲染 + PNG 写盘（`outputSize` 128/256/512，默认 128）；元素级显隐按 `icon_visibility.buildVisibility` 的 `retained` 判定；`icon_paths` / `icon_visibility` / `icon_fit` 为纯函数；`part.icon` 由 UI 调 `ops.setPartIcons` |
| 做旧表面采样 | `aging_surface_sampler.js` → `buildSurfaceMap(sources, excludedMaterials)` | CubeFace 仅作 Blockbench 适配输入；每个“面 × texel”保留独立 incidence，patch 用模型空间基点/步向量表示；输出 winner 保持共享 UV 后采样覆盖语义；拒绝被 Mesh 等非 Cube 几何共用的源纹理 |
| 做旧表面图 | `aging_surface_graph.js` → `buildSurfaceGraph(surface)` / `computeArrivalTimes[Async](...)` | 纯 SurfacePatch 图；面内 8 邻居按物理步长计价，几何共边做共线区间匹配并支持 T junction；真实空隙不连；边缘风险由匹配边类型近似；多源 Dijkstra 支持透明像素屏障 |
| 做旧像素生成 | `aging_texture_generator.js` → `generateAgingStages[Async](sources, surface, settings)` | 多尺度模型空间易损场、表面积归一化的独立成核时钟与表面图传播共同产生掉漆/锈蚀到达场；掉漆露底延迟提供锈源，锈蚀也可在涂层下独立成核；winner incidence 回写共享 UV，多涂装共享损伤位置但读取各自 RGB；输出 16 个二值 alpha 的完整结果 |
| 做旧模型预览 | `aging_texture_preview.js` → `withOverlayLayers(overlays, render)` | 临时使用 Blockbench `TextureLayer` 叠加阶段图；截图回调后恢复图层栈、画布像素和材质，不修改 CubeFace 或撤销栈 |
| 做旧纹理项目集成 | `aging_texture_project.js` → `commitGeneratedTextures(results, options)` | 生成普通可编辑 `Texture` 并记录 Project Property；用像素哈希识别手绘修改；自定义 Blockbench undo save 随纹理撤销 / 重做恢复 |
| 做旧 PNG 导出 | `aging_texture_export.js` → `planExport(root, sources)` / `writePlan(plan)` | 从纹理列表当前画布编码 PNG，检查完整阶段集、尺寸、资源路径与二值 alpha；写盘前暂存并在失败时回滚 |
| 业务校验 | `validate.js` → `collectIssues(config)` | P4 从 `mode/validation.js` 迁入，只覆盖业务规则；面板 / 原生校验 / 闸门统一取 `issues.js` 的 `collectAllIssues` |
| 方块 UV | `cube_uv.js` → `resolveCubes(ids)` / `clearCubeUv(cubes)` | 清空六面 `texture=null` + `uv=[0,0,0,0]` 并调 `preview_controller.updateFaces(cube)`；走原生 `uv_only` 撤销，标签 `清空方块 UV`。MCP 工具 `clear_cube_uv` 是它的唯一调用方 |

## 约定

- `services/` 可以 `require('fs')` / `require('path')`、可以 async，但**不进配置撤销栈**；工具层可以直接调用（`validate` / `export` / `cube_uv`），协议适配与信封留在 `src/mcp/`。
- 做旧纹理属于 Blockbench 资源编辑而非 Machine-Max 配置编辑：不走 `ops`，但 `aging_texture_project` 将 Project 清单纳入同一次原生纹理撤销 / 重做，避免清单与 Texture 列表分叉。
- 导出闸门只做只读校验，不修改 `config`；提示文案由调用方（`export_dialog`）决定。
- P4 已完成：`executeExport`、`drag_import` IO、pack fs 与 `collectIssues` 均已迁入本层；不再保留 `services → mode`。
- `collectIssues` 落 `validate.js` 而不是 `core/validation.js`：它依赖 `doc/refs.js`，放 core 会反转 `core → doc` 分层（docs/13 D30）。
- `hit_boxes` key 不是骨骼 UUID 时 `collectIssues` 报 `hit_box_key_not_uuid`；没有模型元素时跳过（测试 / 未加载模型不误报）。
- 碰撞箱 `module` 只在关联到模块化子系统时生效：名字不在该类型的 `modules` 清单里报 `hit_box_module_unknown`，没关联子系统报 `hit_box_module_without_subsystem`，两者都是 warning（模组侧退回按模块最大耐久比例分摊，导出不阻断）。模块清单的真源是 `core/subsystem_types.js` 的 `modules`。
- 子系统 `type` 不在注册表里时报 `subsystem_type_unknown`（error）：已退役类型从 `RETIRED_TYPES` 取中文名与替代类型，其余按未知类型提示。`path.field` 留空，与 `validateTree` 的 `unknown_type` 同键，导出闸门去重后只留带退役说明的一条（docs/13 §15.3）。
- **面板 / 原生校验 / 闸门共用 `issues.js` 的 `collectAllIssues`**：只调 `collectIssues` 会让 schema 值问题（类型、枚举、容器不是对象）在界面上看不见、只有导出时才暴露。`canExport` 再叠加 `probeEncodable`（编码试跑），保证放行的数据写得出去（docs/13 §4.3、§15.4）。
- **工程级缩放 `config.scale`**：`core/project_scale.js` 是默认值（1.0）与合法性（有限、float32 下严格大于零）的唯一实现；`executeExport` 在写盘前 `resolveScale`，`generators/part_generator.js` 把它写到每个变体的 `scale` 上。`collectIssues` 对非法值报 `project_scale_invalid`（error，阻断导出），对变体自带的 `scale` 与工程值不同报 `variant_scale_ignored`（warning，导出以 `config.scale` 为准）。
- **配置引用的解析域分三档**（docs/13 §5.4、D34）：`signal_targets` 系列在**整个 Part**（同变体全部子零件）内解析，合法目标 = 子系统 / 连接点 / `local` / `global`；`hit_boxes[*].subsystem` 同样在**整个 Part** 内解析，只接子系统（命中箱几何仍属于自身子零件），模块校验按整个变体的安装表找关联实例；`power_output`、`power_outputs` 的 key、`power_target`、`subsystems[*].connector` 只在所属子零件内解析。依据是上游 `ISignalSender#setTargetFromNames` 遍历 `subParts`、`HitBoxAttr#validate` 按整个变体校验，以及 `findOwnSubsystem` 的局部域分工。
- **交互区不是信号接收者**：`InteractBox` 只实现 `ISignalSender`（只发不收），上游记 ERROR 并丢弃这一跳。`refs.resolveConfigRefs` 把命中交互区的信号目标放进 `invalid`，`collectIssues` 报 warning `interact_box_as_signal_target`（不阻断导出；导入也不因它整件失败）。
- **视点发现表（`camera_discovery_targets`）另有三条 warning**：`_collectViewpointDiscoveryIssues` 检查频道与取值域——频道写成 `camera_sight`（视点未声明时的默认值，等于全车所有视点）、具名目标不是 `machine_max:camera` / `machine_max:sight`、走 `local`/`global` 广播的频道没有任何视点在自己的 `discovery_inputs` 里声明。三种失效在上游都只表现为"少一个视角"且没有日志，所以只能提示、不阻断；上游 `content-check.gradle` 第 16 节按同一口径检查内容包。目标不存在仍由 `dangling_signal_target` 报 error，不重复报。
- **子系统绑定的连接点类型**：`_collectConnectorKindIssue` 对任何 `needsConnector(type)` 的实例判「存在、型号可解析、但不是 Advanced」，报 error `subsystem_connector_not_advanced`（上游 `requireAdvancedConnector` 抛 `PackContentException`，整份零件定义双端消失）。锁扣另有两档独占约束 `_collectCouplerIssues`：绑 `internal: true` 的连接点报 `subsystem_connector_internal`，同子零件内两个锁扣抢同一连接点报 `subsystem_connector_shared`（两者上游同样抛错）。
- **三类名字（子系统 / 连接点 / 交互区）的唯一性按 Part 判**：`_collectNameConflicts` 一次遍历全部子零件、三类名字共用一张表，报 `duplicate_name`（error）。上游解码期同样判重，重名会让整份零件定义在双端消失。
- **加载会原样保留坏节点**（`doc/load.js`）：遍历配置时不要假设 `parts[x]` / `variants[x]` / `sub_parts[x]` / 容器是对象，用 `_isObject` 先判形状并按条目报问题，不要抛异常。
- **上游搬走字段后留下的安装级残值只提示**：`basic_ai` 的 `orient`（目标关系表）在上游 `4fecc6f7` 起归型号静态属性，工程里可能还留着；`_collectBasicAiLegacyOrientIssue` 按「键存在即残留」报 warning `basic_ai_orient_legacy`。它不在 schema 里，`validateTree` 不会当未知字段拦，`BasicAiCodec.encode` 也不写——所以只有这条 warning 能让作者知道规则已不生效（导出不阻断）。
- **座位安装级目标获取能力覆盖的跨字段上限**：`seat.targeting`（`f4dc09a70+worktree` 起，可选对象，`null` = 沿用型号定义）里 `identify_range` / `lock_range` 各自可选且彼此独立，但存在时都不得大于 `search_range`。上游 `ViewpointTargeting.fromRaw` 违反即拒绝解码整份零件定义，`_collectViewpointTargetingIssues` 报 error `viewpoint_targeting_range_invalid` 并分别定位到 `targeting.identify_range` / `targeting.lock_range`；单字段的有限正数、夜视 `[0,1]`、参考面积为正与额外字段由 `SeatCodec` 的嵌套 `ViewpointTargetingCodec` 与 `field_specs` 把关，不重复报。
- 新增服务后同步 `docs/13` §8 与根 `AGENTS.md` 的导入图。
- 图标生成是独立写盘用例：`icon_generator` 不写 `_uiState`、不 toast、不刷新；字段更新由 UI 在写盘成功后调用 `ops.setPartIcons`。零件路径逐条用 `keys.isSafePartId`，不能复用整包 `assertSafePartIds`。

## 反模式

- 不要在 `services/` 里调 `showToast` / `refreshOutlinerIcons` / `ops.*`。
- 不要在 generator 里直接写盘绕过 `assertSafePartIds`；导出只有一个入口。
