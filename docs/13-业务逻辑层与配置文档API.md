# 业务逻辑层与配置文档 API（v3.2）

> 状态：**P0–P5 已完成** · 日期：2026-10-21 · v3.2 依据：第四轮审阅（replace 旧 marker、connector 迁移算法、partId 路径安全、闸门去重）逐条核对代码后收口
> P3（事件总线 + 导出闸门 + 计算属性收口）见 §10；P4（`services/` 抽离）见 §10；P5（MCP）见 [docs/12](./12-MCP工具接入.md)
> v3 的第二轮收口见 §0；第三轮收口见 §0.2；本轮新增/修正见 §0.3
> 范围：`src/doc/`（新增）+ `src/ops/`（由 `src/core/operations.js` 拆出）+ `src/services/`（新增）+ `src/ui/`、`src/mode/`（改薄）
> 目标版本：v0.5.0（当前 0.4.0） · 前置：[docs/11](./11-接入Blockbench原生撤销.md) · 下游：[docs/12](./12-MCP工具接入.md)
> 参照：[docs/08](./08-序列化反序列化-Codec体系重构.md) / [docs/10](./10-校验与错误提示重构实现计划.md)

---

## 0. v3 相对 v2 的收口

| # | v2 的问题（第二轮审阅） | v3 的处理 |
|---|---|---|
| 1 | key 策略同时承诺「格式必须匹配」「存量原样保留」「中文可写回」，三者互斥 | **严格规范 key**（D16）：字符集为 **ASCII**（D17，中文 key 也拒绝），子零件还强制 `sub_part.<ns>.<name>` 形态；`loadConfig` 一次性迁移子零件 key；见 §5.1、§15 |
| 2 | `projection` 只写了 `in`，且缺骨骼名↔UUID、`_uuid`、`_marker_uuid`、简写、part_id 等变换 | 给出 `in` / `out` 两个**有序**算法与 round-trip 保证（§5.3）；`read(as='definition')` 走 `out('read')` |
| 3 | 引用矩阵漏 `hit_box` marker 与 `subsystems[*].power_output`，target 写成「名」 | 扩为 **13 行**（v3.1 补 `power_outputs` 的 key），target 一律写「完整配置 key」；哨兵只保留 `local`/`global`，`part`/`subpart`/`vehicle` 彻底移除（§5.4，D19） |
| 4 | 路径语法「固定段名优先 / 最长 key 前缀 / ambiguous_path / `..`」自相矛盾 | 改为**按位置解析**（map 层下一段必为 key），删除相对语法与 `ambiguous_path`，新增 `allowMissingLeaf`（§5.1） |
| 5 | 19 / 22 / 24 三种类型数混用 | schema **19** 为真值；5 个 WIP 类型**删除**（Codec 22→17）；D13 已补 `track_*`，Codec 回到 19（§3.2、§5.2，D18） |
| 6 | `field_specs` 表达不了 `oneOf` / object / tuple / nullable | 扩展字段规格类型模型，并列出 9 个关键字段的生成结果（§5.2） |
| 7 | §4.1「引用必须可解析」与 §5.3「未解析不阻塞」相反 | 拆成 `unresolved_config_ref`（error，拒绝）与 `unresolved_bone`（warning，放行）（§4.5） |
| 8 | `OpResult` 缺 docs/12 已使用的 `path`，也缺 `dropped_fields` | 补齐字段与错误码（§12） |
| 9 | `services` 依赖顺序写成 `core → doc → ops → services`，但 `collectIssues` 仍在 `mode/` | P4 已下沉到 `services/validate.js`（不落 `core`，避免 core→doc 反转，见 D30），`mode/validation_check.js` 只做适配（§8） |
| 10 | 多处数字/行号口径不准 | 全部重算，并把「读点」改为「写点」（§2） |

### 0.1 本轮实测校正（与审阅结论不一致之处）

| 审阅说法 | 实测 | 依据 |
|---|---|---|
| `PartCodec` 的 `id` 是必填，`importPart` 要注入 `part_id` | **`PartCodec` 没有 `id` 字段**；零件 ID 只由 `parts` 的 map key / 文件名承载，注入步骤取消 | [part_codec.js:37](../src/codec/codecs/part_codec.js) |
| `hit_box.overwrite` 有 18+ 字段 | **3 组**：`physics` 7 / `armor` 12 / `sounds` 2（共 21 个叶子） | `hit_box_attr.schema.json` 的 `properties.overwrite` |
| 哨兵是 `part` / `subpart` / `vehicle` | 模组只解析 **`local` / `global`**；这三个值不存在（D19：不保留、不告警、不迁移） | [ISignalSender.java:207](../../Machine-Max/src/main/java/io/github/sweetzonzi/machine_max/common/mech/signal/ISignalSender.java)（兄弟仓库） |
| `interact_box.signal_targets` 无额外约束 | schema **required**，Codec 默认 `{}`，属已知漂移 | `interact_box_attr.schema.json:33` |

> 另：schema 的 `examples` 大量使用短 key（`sub_parts` 写 `"ae86_chassis_all_terrain"`、`power_output` 写 `"transmission"`、`signal_targets` 写 `["car_controller","engine"]`），与插件实际写的完整翻译键不一致。**examples 不是契约**，v3 只以 `properties/required/enum/$ref` 为准，并在 §5.4 说明完整 key 的依据。

### 0.2 v3.1 第三轮收口

| # | 第三轮问题 | 实测 | v3.1 处理 |
|---|---|---|---|
| 1 | required 字段的 `null` 未统一：`createSubsystem` 写 `definition: null`，`getTypeDefaults()` 还写 `power_output` / `connector` / `locator: null`，`SubsystemDispatchCodec.decode` 直接抛 `Expected string, got object` | **确认**。`operations.js:305` 写 `definition: null`；`subsystem_types.js` 有 9 个字段 `defaultValue: null`（engine/motor/gearbox 的 `power_output`、wheel_driver/turret_driver 的 `connector`、seat/joint/launcher/camera 的 `locator`）；`.field()` 只挡 `undefined`，不挡 `null` | **不采用 blanket nullable**（见 §3.4 的上游复核）：required 字段上游都是 `fieldOf`，保持 `.field()`；把内部未配置占位从 `null` 改成 `''`（字符串）/ `{}`（map），`createSubsystem` 与 `getTypeDefaults()` 同步改；`loadConfig` / `projection.in` 把存量 `null` / `"null"` 归一化为 `''`/`{}`。只有上游 `optionalFieldOf` **无默认值**（`Optional` → Java `null`）的 `overwrite` 保留 `.nullable()` |
| 2 | required + 空 map 被 Codec 省略：`InteractBoxCodec.encode({signal_targets:{}})` → `{bone}`；`TransmissionCodec.encode({power_outputs:{}})` → `{definition}`；`isMissingValue({})` 为 false，闸门也不拦 | **确认**（实测输出正是 `{"bone":"x"}` / `{"definition":"x"}`）。schema：`interact_box.signal_targets` required；`transmission.power_outputs` required；`car_controller` / `motorbike_controller.control_outputs` required；`regen_loader.projectile_types` required + `minProperties:1` | required map 统一 `Codec.map(..., {emitEmpty:true})`：`encode({})` 输出 `{}`、decode 缺失仍补 `{}`；`projectile_types` 的空 map 另由 `minProperties` 完整性规则判 error。顺带修 `regen_loader.projectile_types` 默认值写成 `[]` 的类型错误（见 #13） |
| 3 | `import_*` 与 `canExport` 都没有执行 schema 的值校验；`hit_box.type` / `interact_box.condition` 在 Codec 里仍是 `STRING`，`"banana"` 可写入并原样导出 | **确认**。`projection.in` 第 4 步只 `decodeStrict`；`canExport` 只跑 `collectIssues`（不含 enum/结构校验） | 新增 `doc.validate.validateValues(node, opts)` 与 `validateTree(config, opts)`：`projection.in` 在 decode 后执行（覆盖全部 `import_*`）；`canExport` 执行 `completeness:true` 的树扫描。**不改 Codec 枚举**——避免存量非法值在 `loadConfig` decode 阶段就让工程打不开；枚举错误统一由 `field_specs` 报 `invalid_enum` 并带 path（§4.3、§5.2.5、§5.3.1） |
| 4 | `canonicalSubPartKey` 会产出非法 key：`default` → `sub_part.<ns>.default`；`.main` / `main.` 首尾点；`chassis!`；超长名 | **确认**。§15.1 的算法只查「非 ASCII / 空白 / `* / ~ :` / 控制字符」，没复用 §5.1.3 的完整校验 | 算法改为**先复用** `isValidSubPartKey`：规范 key 原样返回；裸 `default` → `main`；其余名称段不合法 → `legacy_<n>`；碰撞后缀保持 ≤128 且不产生首尾点。迁移测试覆盖 `default` / `.main` / `main.` / `chassis!` / 中文 / 超长 / 跨 namespace（§15.1） |
| 5 | `variants` 的合法 map key `model` 被简写判定吞掉 | **确认**。§5.3.1 第 1 步写「对象自身含 `model` 字段」；变体名 `model` 合法（D17） | 判据改为 `typeof variants.model === 'string'`（单变体的 `model` 是字符串，map 的 `model` 值是对象）；补「变体名恰好是 `model`」的 round-trip 向量。`sub_parts` 的简写判定同步改为**看 `hit_boxes` 的值形状**，避免 subpart 名恰好叫 `mass` / `hit_boxes` 时被吞 |
| 6 | `hydrodynamics[""]` 是 schema 默认值，却被「元素名只拒绝空串」误判 | **确认**。`sub_part_attr.schema.json` 的 default 是 `{"":{}}`；§5.1 也写明空段表示空字符串 key | `hit_boxes` 拒绝 `""` 与 `*`；`hydrodynamics` **允许 `""`**、只拒绝 `*`。路径层允许空段仅限 `hydrodynamics`；补读取/写入向量（§5.1.5 #14、#15） |
| 7 | `validateKeys` 只查 `sub_parts` 和三个翻译键 map，漏了 `textures` / `signal_targets` / `signal_translations` / `power_outputs` / `ammo_discovery_targets` | **确认**。这些 map 的 key 同样是 D17 配置 key；`setField` 的 `allowMissingLeaf` 可新建非法 key | `validateKeys` 改为按节点 kind 递归，覆盖全部 map 层；供弹服务频道的 key 按名称段校验（§5.1.3 表）。`setField` 新建 key 与 `import_*` 共用同一函数 |
| 8 | D17 强制入口矩阵不闭合：`importPart` / `importVariant` 只做「非空 + 保留字符」；`createSubsystem.instanceName`、`setField` 新建的 `textures.*` / `signal_targets.*` 不在强制点列表 | **确认**。§6.1 与 docs/12 的 `[a-z0-9_.-]+` / `[A-Za-z0-9_.-]+` 两套说法冲突 | 新增 §5.1.3.1「强制入口矩阵」：列出全部 key 类别 × 全部入口（create/rename/import/mark/setField/loadConfig），每行给正则、失败码、是否自动迁移；§6.1 改为引用该表 |
| 9 | `_uiState` 测试路径写成 `['parts','hull','_uiState','activePartId']`，实际 `_uiState` 在配置根 | **确认**。`_setUiState(config, …)` 写 `config._uiState`；part 下没有该字段 | 向量 #7 改为 `['_uiState','activePartId']`；另补 `['parts','hull','element_markers']` 的不可寻址向量（element_markers 在 part 级，也是内部字段） |
| 10 | `loadConfig` 的迁移顺序不清：§15 说「迁移在解码之后」，§15.2 又要求「decode 前处理旧值」 | **确认**。旧值的占位清洗若不先做，decode 阶段会抛类型错误；已退役 / 未知的子系统类型走另一条路——加载链路整条保留（§15.3），不参与 raw 清洗 | §15 开头明确三段式：**raw 预处理（占位清洗 + 简写归一化）→ decode → key/marker 迁移**；raw 预处理必须发生在任何 `PartLoadCodec.decode` 之前 |
| 11 | `schema_codec_allowlist` 职责范围不清：只登记 `track_*` 两个类型缺口，但 §3.3 还有多处字段差异 | **确认**。类型集合与字段差异是两种测试，不能共用一个「条目」概念 | allowlist 拆成 `missing_types`（类型集合）、`missing_fields` / `extra_fields`（字段集合）、`constraint_diffs`（同字段约束差异）、`decode_tolerance`（decode 宽容但 encode 受闸门保护）四段，外加全局 `unknown_fields` 例外；每段对应一条测试规则，见 §5.2.2 |
| 12 | §14 的 `App.vue.js` 行数写成 1,884，实际 1,883 | **确认**（`Get-Content` 计数 1,883） | 改为 1,883 |
| 13 | （本轮新增实测）字段缺失/默认值类型错误 | **确认**：`LauncherCodec` 缺 `fire_animation`（schema 可选，默认 `"fire"`）；`RegenLoaderCodec` 缺 `belt_label`（可选，默认 `""`）；`subsystem_types.js` 的 `regen_loader.projectile_types` 默认值是 `[]`，与 schema/Codec 的 object 冲突，新建即无法 encode/decode | D12 扩为「结构性修复 3 项 + 字段补齐 2 项 + 默认值 1 项」；`subsystem_types.js` 同步补 `fire_animation` / `belt_label` 的编辑器字段（`text_input`），`projectile_types` 默认改 `{}` |
| 14 | （本轮新增实测）§16 仍留着「WIP 类型只读」的旧风险行，与 D18 删除矛盾 | **确认** | 删除该行；WIP 风险改为「旧条目按 `unknown_type` 拒绝」 |

**上游 optionality 复核（2026-10-21，`Machine-Max` 兄弟仓库）**：

- **required（`fieldOf`）**：所有 dynamic attr 的 `definition`（`ResourceLocation.CODEC`）；engine/motor/gearbox 的 `power_output`；wheel_driver/turret_driver/track_driver/joint_driver 的 `connector`；launcher 的 `locator`；car_controller/motorbike_controller 的 `control_outputs`；transmission 的 `power_outputs`；`regen_ammo_rack` 的 `belt_definition`（对象必填，内部 `pattern` / `length` 亦必填）。
- **optional（`optionalFieldOf` + 默认值）**：seat/camera/light/sight 的 `locator`；各 `*_outputs` 映射；`fire_animation`、`belt_definition` 的 `container_id` / `recharge`、`script`、`dismount_locators`、`control_group_preset`。
- **optional（`optionalFieldOf` 无默认值 → `Optional` → Java `null`）**：`hit_box.overwrite`、`connector.overwrite`、`seat.allow_use_items`、`seat.first_hud_layout` / `seat.third_hud_layout`。插件里 `overwrite` / `allow_use_items` 用 `null` 表示省略；两个 HUD layout 用 `''` 哨兵（空串本来就不是合法 ResourceLocation，避免三态字符串）。

`optionalFieldOf` 的语义是「**键可以缺失**」：缺失时用默认值（或 `Optional.empty`），**不是**「JSON 值可以是 `null`」。显式 `null` 仍会交给底层 `Codec.STRING` / `ResourceLocation.CODEC` / map codec，通常直接报错。因此插件内部不能把 `null` 当作 required 字段的通用占位；`null` 只适合 `Optional` 型字段（`overwrite`、`seat.allow_use_items`）。

### 0.3 v3.2 第四轮收口

| # | 第四轮问题 | 实测 | v3.2 处理 |
|---|---|---|---|
| 1 | `import_*` 的 `replace` 只产出 `markerPlan`（新增），没有旧 marker 清理；旧 `start_bone` / `hit_boxes` / `interact_boxes` / `connectors` 的 marker 会在配置被替换后残留，`cleanGhostMarkers` 只清元素已不存在的标记，清不到「元素还在、配置已换」的旧标记 | **确认**。`projection.in` 第 9 步只生成新增计划；`clearAllMarkers` 只有 part / variant 两级，没有 sub_part 级；`cleanGhostMarkers` 的判据是 UUID 是否存在，不读 `config_ref` | 返回 `markerCleanup`（part / variant / sub_part 三级 scope）；`ops.import*` 在**同一笔撤销**里按「清理旧 marker → 替换节点 → 落 `markerPlan`」执行；sub_part 级用旧条目的 `config_refs` 精确清理；补「replace 后旧 marker 不残留、同形替换不重复、Ctrl+Z 恢复」测试（§5.3.1、§6.3、§11 #18） |
| 2 | connector marker 的 `config_ref` 从 `definition` 迁移到连接点 key 没有可执行算法：同一 `definition` 可被多个 connector 共用；同名 Locator 可跨子零件；匹配不到时保留 / 置空 / 报错未定 | **确认**。§15.2 只有一句「统一为连接点 key」；`connectors[*]._marker_uuid` 已存在，可作为首选精确匹配；marker 的 UUID 就是 Locator 的 UUID | 定序匹配：**已迁移 key → `_marker_uuid` → Locator 名（唯一）→ 所属子零件内 Locator 名唯一**；`definition` **不参与匹配**。匹配不到时保留旧值到 `legacy_config_ref`、`config_ref` 置 `null`、记 `unresolved_config_ref` warning，不猜测、不删 marker；补「同 definition 多 connector」测试（§15.2.1、§11 #19） |
| 3 | `partId` 允许 `.` / `..`，会进入 `parts/<partId>.json`、纹理资源路径和 `path.join`；`import_part` 可传任意 `part_id`，存在路径穿越 | **确认**。设计规则只校验 `^[a-z0-9_.-]+$`，当时 `createPart` 仅查非空、`importPart` 尚未实现；`services/export_pipeline._resolveTargetDir` 在 `flat_export:false` 时把 `partId.split('_')[0]` 直接 `path.join`；`import_part` 是规划中的 MCP 入口 | `partId` 增加路径安全判据：拒绝 `.` / `..` / 首尾点 / Windows 设备名，且**完整值与 `split('_')[0]` 目录段都查**；`createPart`、`importPart`、拖拽导入统一 `invalid_format`；导出管线在 `path.join` 前**再次**断言，绕过闸门直接调 generator 也失败；存量非法 `partId` 不自动改名，记 `key_reserved` 导出 error（§5.1.3、§15.2） |
| 4 | `canExport` 的 `path + code` 去重不成立：`collectIssues` 报 `definition_required` / `subsystem_required_field`，`validateTree` 报 `missing_required`，同一路径两条不同 code，去重不生效 | **确认**。两层错误码本就不同；`collectIssues` 的 `Problem.path` 还缺字段名，无法与 `validateTree` 的段数组对齐 | 统一 `Problem.path` 为对象并补 `field`；`canExport` 把 `validateTree` 的段数组规范化为同一对象；去重键改为 **`scope|partId|variantName|subPartKey|itemKey|field`**，`collectIssues` 优先，`validateTree` 只补空缺；同一字段只留一条，不同字段各自保留（§4.3、§5.2.5、§12） |
| 5 | `reset_fields` 只算顶层字段，docs/12 却把它描述成「整件语义唯一的安全网」；`import_part` 省略 `variant.tags` / `sub_part.hit_boxes` 时不会列出嵌套路径 | **确认**。§5.3.1 第 4 步明确写「顶层字段」；docs/12 的措辞过度承诺 | 保留**顶层字段**语义（递归 diff 成本高且无法区分「省略」与「默认值」）；docs/12 明说只保证顶层容器，嵌套字段整体丢弃、不逐项列出；补「省略嵌套字段不产生 reset_fields 条目」测试（§5.3.1、docs/12 §5.3） |
| 6 | `schema_codec_allowlist.missing_fields` 为空，但 D12 当时尚未补 `launcher.fire_animation` / `regen_loader.belt_label`；P1 的字段集合测试会先红 | **确认；最新快照还新增了 `hit_box.module` 与 `weapon_controller` 的 3 个 HUD layout 字段**（`physics` / `armor` / `sounds` 已收进 `overwrite`，见 §5.2.2） | 6 条曾以 `owner: 'D12'` 放进 `missing_fields`，P1 按 owner 放行；现已在 P2 前补齐并清空，过期条目会使测试失败（§5.2.2） |
| 7 | `hit_box.block_collision` 是笔误，实际字段在 `sub_part.block_collision`（`hit_box` 没有这个字段） | **确认**。`sub_part_codec.js` 的 `block_collision`；`hit_box_codec.js` 无此字段 | 修正 §5.2.5 的枚举示例；测试按 `sub_part.block_collision` 构造（§5.2.5、§11 #15） |
| 8 | `KEY_RESERVED` 大小写/级别不统一：§15 / §12 用大写，§5.1.3 的错误码与 `_lastMigration.key_reserved` 用小写 | **确认**。仓库没有 `KEY_RESERVED` 常量；稳定 code 应统一小写 snake_case | 全部改为 `key_reserved`；顺带把同类的 `ORPHAN_ELEMENT` 改为 `orphan_element`。大写只保留为规则名 / `CODES` 常量名，不再作为 `Problem.code`（§12） |

---

## 1. 背景与目标

docs/11 落地了「改配置必须走业务函数、撤销边界在业务函数内部」，但当时只覆盖结构性动作（`src/core/operations.js` 的 16 个函数）。字段编辑仍散在 UI：`App.vue.js` 23 个方法靠 `wrapMethodMap` 人工包装、`SubsystemPanel` 18 处 / `ConnectorPanel` 6 处直接 `$set`、5 个计算属性里有 9 处写入（含一处渲染时 `delete`）。

> **P2 已收口**：业务函数迁到 `src/ops/`（29 个），`core/operations.js` 删除；App 字段编辑统一走 `ops.setField`，两个面板只 emit `field-change`；`MM_UNDO_LABELS` 仅保留 2 个尚未改薄的旧入口。计算属性写入已在 P3 收口。
>
> **P3 已收口**：`App.vue.js` 的 5 个计算属性 / 9 处写入全部删除，渲染期不再改配置；缺失条目由 `loadConfig` 一次性补建、面板「创建配置」按钮走 `ops.mark*`。`runConfigEdit` 成为变更事件单一出口（`mm_config_changed`），UI 统一刷新 + 300ms 防抖落盘。`canExport`（`collectIssues` + `validateTree(completeness:true)` + 字段级去重）已接入导出对话框，`definition:''` / 空碰撞箱 / 空 `projectile_types` / 存量枚举脏值 / 不安全 `partId` 均在写盘前阻断。
>
> **P4 已收口**：`export_pipeline` / `drag_import` 的 IO / pack 对话框 fs / `collectIssues` 全部迁入 `src/services/`；`collectIssues` 落 `services/validate.js`（不落 `core`，避免 core→doc 反转）。P5（MCP）已在 `src/mcp/` 落地，见 §10 与 [docs/12](./12-MCP工具接入.md)。

这套结构对「人点面板」够用，对下面三件事不够：MCP 需要可序列化的操作描述（AI 没有 `this`、选中元素、`_uiState`）；维护上同一模式重复数十次、副作用散落；测试上仓库有 `bunfig.toml` 但无 `test/`。

目标：**配置文档 API**（寻址 / 规格 / 投影 / 引用）+ **业务操作层**（每操作一条撤销记录）+ **单一校验规则集**（编辑提示、导出阻断），让 UI 与 MCP 调同一批函数；文件系统用例抽到 `services/`，不进撤销、不暴露给 AI。

---

## 2. 现状测绘

### 2.1 体量

| 目录 | 文件 | 行数 |
|---|---|---|
| `src/ui/` | 27 JS + 7 模板 | 6,478 + 1,147 |
| `src/mode/` | 5 | 1,156 |
| `src/core/` | 12 | 4,430 |
| `src/codec/` | 10 JS（11 含 AGENTS.md） | 1,282 |
| `src/ops/` | 10（含 `shared.js` / `AGENTS.md`） | — |
| `src/services/` | 17（原 11 个服务 + aging_surface_sampler / aging_surface_graph / aging_texture_generator / aging_texture_preview / aging_texture_project / aging_texture_export） | — |
| `src/mcp/` | 4（index / tools / params / result） | — |
| `src/managers/` · `src/generators/` · `src/import/` | 5 · 6 · 3 | 330 · 440 · 859 |

### 2.2 写入入口

| 类别 | 位置 | 数量 |
|---|---|---|
| 结构 / 字段动作 | `src/ops/` | **29 函数**（`index.js` 聚合） |
| 字段/集合/重命名方法 | `App.vue.js` | `MM_UNDO_LABELS` 仅剩 **2**（P2 后字段/重命名/迁移都走 ops） |
| 子系统面板直写 | `SubsystemPanel.vue.js` | **0 处 `$set` + 0 处 `$delete`**（只 emit `field-change`） |
| 连接点面板直写 | `ConnectorPanel.vue.js` | **0 处 `$set` + 0 处 `$delete`**（只 emit `field-change`） |
| 计算属性内写入 | `App.vue.js` | **0 个属性 / 0 处**（P3 已删除 5 个属性 / 9 处：`selectedSubPartConfig`、`selectedHitBoxConfig`、`selectedInteractBoxConfig`、`selectedConnectorConfig` 的 `$set` 与 `subPartEntries` 的 `delete`） |
| 变更事件出口 | `core/undo.js` → `mm_config_changed` | **1 处**（`runConfigEdit` 提交后派发；UI 订阅刷新 + 防抖落盘） |

P2 之后两个面板不再直接写配置；P3 之后计算属性也不写配置。模板仍用 `:value` + `@change`，提交统一经 `ops.setField`；缺失条目在 `loadConfig` 修复，运行时由面板「创建配置」按钮走 `ops.mark*`。

### 2.3 副作用（口径：`src/**/*.js`，排除函数定义、注释、import 解构）

| 副作用 | 调用点 | 文件 | 备注 |
|---|---|---|---|
| `saveConfig()` | 12 | 4 | P3 后只剩：`loadConfig` 迁移修复 3、`scheduleSave`/`flushSave` 内部 2、导出完成 3、`Ctrl+S` 1、拖拽导入 1、`saveConfig` 定义自身不计 |
| `scheduleSave()` | 所有 ops 变更 | — | UI 订阅 `mm_config_changed` 后 300ms 防抖；显式 Ctrl+S / 导出仍同步 `saveConfig()` |
| `refreshOutlinerIcons()` | 18 | 7 | 排除 `undo.js` 后 17/6；P3 新增事件订阅 1 处 |
| `dispatchEvent('update_selection')` | 16 | 7 | 排除 `undo.js` 后 14/6；`runConfigEdit` 统一派发 |
| `showToast(...)` | 127 | 21 | 排除 `undo.js` 后 126/20；P3 新增导出拦截与创建配置提示 |
| `require('fs'/'path')` | — | **14** | `content_pack`、`zip_reader`、3 个 generator、`drag_import`、`dependency_editor`、4 个对话框、`services/{export_pipeline,import,pack}`、`file_writer`、`persistence` |
| `fs.writeFileSync` | **8** | **4** | `persistence` 1、`file_writer` 3、`services/export_pipeline` 3、`content_pack` 1 |

> 这些数字由 P0 交付的 `scripts/audit-stats.js` 生成（`npm run audit:stats`，47 项基线），避免再次漂移。

### 2.4 校验现状

`services/validate.js → collectIssues(config)` 是业务规则的唯一实现（`mode/validation_check.js` 与面板调的也是它）：**27 个 error 产生点 / 13 个 warning 产生点**（P2 新增 `dangling_signal_target`，P3 为字段级问题补 `path.field`，P4 从 `mode/validation.js` 下沉到 `services/validate.js`，随后补 `material_required` / `material_ref_missing`；模块化子系统的碰撞箱 `module` 补 `hit_box_module_unknown` / `hit_box_module_without_subsystem`；装弹机拆分后补 `subsystem_type_unknown`；读盘宽容解码之后，`零件 / 变体 / 子零件` 不是对象时各补一条可定位的问题；上游 `8e9a5263` 后补 `interact_box_condition_legacy_enum`；上游 `e48a275c` 引入 `camera_discovery_targets` 后补三条视点发现类 warning；上游 `4fcd56e6` 起补 `subsystem_connector_not_advanced`——轮/履带/炮塔/关节驱动/锁扣只能绑 Advanced 连接点，Simple 会让上游解码拒绝整份零件定义；上游 `01224841` 起锁扣另补两条独占约束 `subsystem_connector_internal`（绑 internal 连接点）与 `subsystem_connector_shared`（同子零件内两个锁扣抢同一端点）；上游 `4fecc6f7` 起补 `basic_ai_orient_legacy`——目标关系表已搬到型号静态属性，安装级残留值不再导出；上游 `f4dc09a70+worktree` 起补 `viewpoint_targeting_range_invalid`——座位安装级 `targeting` 的识别 / 锁定距离超过发现距离时上游 `ViewpointTargeting` 拒绝解码整份零件定义，插件按 `targeting.<字段>` 报 error），warning 共 10 个 code：`orphan_element`（分布在 `hit_box` / `connector` / `interact_box` 三个分支）、两个模块名问题、`interact_box_as_signal_target`、旧门控枚举提醒，`viewpoint_discovery_default_channel` / `viewpoint_discovery_not_viewpoint` / `viewpoint_discovery_channel_undeclared`，工程级缩放的 `variant_scale_ignored`（变体自带倍率与 `config.scale` 不同，导出以工程值为准；error 侧另有 `project_scale_invalid`），以及 `basic_ai_orient_legacy`（上游把 basic_ai 的目标关系表搬到型号静态属性，安装级旧值不再导出）。

业务规则之外还有一层 schema 值与 key 校验（`doc/validate.js` 的 `validateTree`）。两层由 `services/issues.js` 的 `collectAllIssues` 合并成同一份清单，面板徽章、Blockbench 原生校验、导出闸门看到的是同一个结果（§4.3）。

重复的只有名称唯一性两套：`naming.validateNameUniqueness`（UI rename 调用）与 `services/validate._collectNameConflicts`；ops 的 key/存在性检查已收口到 `doc/keys` 与各动作前置校验。

### 2.5 已确认的其它债务

- **默认值双源已清（P3）**：`createHitBoxConfig()` 改为 `HitBoxCodec.decode({ id:'part', type:'box' })`，删除 `config.js` 内联 `HIT_BOX_DEFAULTS`；新建碰撞箱 `material` 与导入默认值统一为 `machine_max:default`。`config_defaults.js` 仍标记 `@deprecated` 且无人引用。
- **碰撞箱材质补校验**：`machine_max:default` 是 Java `MaterialAttr.DEFAULT` 的兜底 id，不在内容包材质表里，**不能按“不存在”处理**；但 `''` 不是合法 ResourceLocation，`material_ref_missing` 只对“非 default 且不在材质表”的 id 报。面板下拉补「（未选择）」与「默认材质」两项，空值/未知值在面板内红框提示，`collectIssues` 与导出闸门同步拦截。
- **子系统类型数**：上游 builtin schema **26** 种（权威）；插件 Codec **26** 种（D13 已补 `track_controller` / `track_driver`，5 个 WIP 已按 D18 删除，装弹机拆分后 `regen_loader` → `regen_ammo_rack` / `ammo_rack` / `ammo_loader`，`lighting` 改名 `light`，`4fcd56e6` 新增 `joint_driver`，`38b90f8e` 新增 `coupler`，`98d14ac4` 新增 `warhead` / `basic_ai`）；Java 枚举另含 WIP 占位，不作依据。见 §3.2。
- **信号默认值已切换**：`subsystem_types.js` 的 `speed_outputs` / `gear_outputs` / 履带 `force_outputs` 等默认目标已改为 `['local','global']`（D19）；新建子系统不再产生 `subpart` / `vehicle` 无效目标。
- **单子零件简写的落点错误**：`VariantCodec.sub_parts` 用 `Codec.either`，单对象会包成 `{ default: sp }`，而 schema 规定单子零件应落到 `sub_part.<ns>.main`；导出时 `default` 又满足 unwrap 条件，形成「内存 key 非法、文件形态却正确」的隐性错误（§5.3）。P2 未改 `either` 的 sub_parts 分支（P1 的 `projection.in` 已显式包 `sub_part.<ns>.main`）。
- **默认名命名空间**：`generateDefaultName()` 省略 `context.namespace` 时落 `machine_max`（共享词汇），四类实体一致；`config.namespace` 只用于导出目录与图标地址，新建实体不跟它走（D32）。
- **版本**：`package.json` / `bbplugin.json` 为 0.11.3。
- **AGENTS.md** 多处行数已随 P2 更新；仍有少量历史文档（docs/11）保留 `core/operations.js` 的旧路径说明，以本文件为准。

---

## 3. 上游契约：schema 的三个源

### 3.1 关系

```
兄弟仓库 Machine-Max（上游真值）
  src/main/resources/spark_modules/Machine-Max_Builtin/machine_max/docs/{zh_cn,en_us}/schemas/**
        │  scripts/sync-schemas.js            # 手工/CI 触发，记录来源 commit + 日期
        ▼
插件 src/builtin/builtin/machine_max/docs/{zh_cn,en_us}/schemas/**   （vendored 快照）
        │  scripts/gen-field-specs.js
        ▼
src/doc/field_specs.generated.js（含 provenance）
        │  test：manifest ↔ schema 同步；dispatch map ⊇ schema 类型集合
        ▼
插件 src/codec/**（内部编解码，允许窄于 schema，差异进 allowlist）
```

规则：

- **schema 管对外契约**（required / enum / 范围 / 结构），**Codec 管内部编解码**。
- 两者差异必须**显式登记**（`src/doc/schema_codec_allowlist.js`），否则测试失败。
- 构建不从兄弟仓库实时读取（不可复现）；只读 vendored 快照，`--check` 模式在 CI 报告漂移。

### 3.2 快照状态与类型真值

**当前状态**：vendored 快照与 Machine-Max `Machine-Max_Builtin` 一致，共 **583** 个文件；来源标记为 **`f4dc09a70+worktree`**（上游 HEAD `f4dc09a70` 加当时未提交的工作树改动，同步时未改动上游仓库）。中英文各 90 份 schema JSON（`field_specs` 取 en_us，`source_sha256` 为 `f83c33ebbbc8…`）；内置 **19 materials / 29 connectors / 77 subsystems / 7 control_groups / 3 projectiles**；`sync-schemas --check`、`sync-builtin --check` 与 `gen-field-specs --check` 零漂移。

相对上一版插件快照（`095df2095`）同步的上游改动：

- **观瞄目标获取能力（`f4dc09a70+worktree`，P1 配置）**：上游为视点新增 `targeting` 块，声明发现 / 识别 / 锁定三种独立能力，不重复声明视场。相机、炮镜、座位的型号静态 schema 都能写可选 `targeting`（型号默认能力，不进 `field_specs`）；座位安装属性 `SeatSubsystemAttr` 另有同名 `Optional<ViewpointTargeting>` 覆盖（安装位整体覆盖型号默认，省略沿用型号；型号也没有就是纯观察视点）。插件同步：
    - `ViewpointTargetingCodec` 挂在 `SeatCodec.targeting`（`.nullable()`，`null` = 不覆盖）：`search_range` 必填且有限为正；`identify_range` / `lock_range` 各自可选（缺省 `null` = 不具备该能力，两者彼此无大小关系，存在时为正且不得大于 `search_range`）；`night_vision` 缺省 `0`、范围 `[0,1]`；`reference_silhouette_area` 缺省 `2.0`、有限为正；对象不允许额外字段。编解码与上游 `ViewpointTargeting` 同口径做单字段与跨字段校验，合法值逐字段往返，默认值与 `null` 可选能力导出省略。
    - `gen-field-specs` 把 `subsystem.targeting` 及其 `identify_range` / `lock_range` 子字段标为 nullable（对应上游 `Optional` / `Optional<Float>`）：`seat.targeting` 是可为 `null` 的对象，必填 `search_range` 只在完整性模式拦截，数值范围与 `additionalProperties:false` 由值校验执行。
    - `collectIssues` 新增 error `viewpoint_targeting_range_invalid`：安装级覆盖里 `identify_range` 或 `lock_range` 大于 `search_range` 时分别定位到 `targeting.<字段>`（上游 `fromRaw` 拒绝解码，整份零件定义失效）。
    - 座位面板新增专用「目标获取能力覆盖」编辑器（`viewpoint_targeting_editor`）：默认未覆盖不赋予能力；勾选后写入最小合法初值（发现 `64`，不识别 / 不锁定，夜视 `0`，参考面积 `2.0`）；可选能力留空写 `null`，默认值字段留空恢复缺省；非法数字、越界与跨字段超限在写入前提示并还原输入框。取消覆盖写回 `null`（走 `ops.setField` 与原生撤销）。
    - 内置包同步：相机、炮镜、座位的中英文静态 schema 补 `targeting` 说明与示例；`camera/targeting_pod.json`（`128 / 64 / 128`、夜视 `0.45`）、`sight/gunner_sight.json`（仅发现 `128` 与识别 `64`，不锁定）、`commander_sight_dual_stb` / `gunner_sight_dual_stb` / `gunner_sight_vert_stb`（`128 / 64 / 128`）写入标定值。上游其它车包与 Java 实现、同周期的锁定 HUD / 瞄准跟踪 / 入射速度推定等改动不进内置包快照。

**上一版快照 `095df2095`（插件 0.11.3）**：当时共 583 个文件、中英文各 90 份 schema JSON、内置 19 materials / 29 connectors / 77 subsystems / 7 control_groups / 3 projectiles。同步内容包括：

- **部件类型重力系数（`095df2095`）**：`part_definition_schema.json` 新增可选 `gravity_factor`（`number`，缺省 `1.0`）：0 为失重，大于 1 放大重力；不钳制到 0~1，只接受有限数值。普通零件处于组装骨架形态时，模组侧在此倍率上再乘 0.1；倍率本身与变体、子零件状态无关。`PartCodec` 与 `doc/shapes` 用 `Codec.FLOAT.default(1.0)`（`Codec.FLOAT` 同时收紧为拒绝 NaN / ±Infinity），零件面板新增「重力系数」输入（`step="any"`、无 min/max，直接走 `ops.setField`）。`field_specs` 的 `part.gravity_factor` 是不带上下限的 `number`；缺省、0、负值与大于 1 的值均原样往返，等于 1.0 时导出省略。其余 Java 实现改动、上游测试与 Pack_Template 副本不进快照。

**较早快照 `b3c3b99be`（插件 0.11.2）**：当时共 583 个文件、中英文各 90 份 schema JSON、内置 19 materials / 29 connectors / 77 subsystems / 7 control_groups / 3 projectiles。同步内容包括：

- **灯光动画包络**：`light_static_attr.schema.json` 的 `light_animation` 对象块描述 `steady` / `pulse` / `blink` 包络，含 `period`、`phase`、`min_brightness`、`max_brightness`、`duty_cycle`、`flash_count`、`flash_gap`、`fade_in_time`、`fade_out_time`；属型号静态属性，不进 `field_specs`。`light` 子系统新增 MoLang 表现读数 `brightness`。
- **内置灯光定义**：新增 RGB 相位呼吸灯 `rgb_pulse_red` / `rgb_pulse_green` / `rgb_pulse_blue`、红色左舷航行灯 `red_port_navigation_light`、绿色右舷航行灯 `green_starboard_navigation_light` 与黄色转向灯 `yellow_turn_signal_light`，均随内置包快照进入插件，不改变实例可编辑字段。

**更早快照 `35f28e65e`（插件 0.11.1）**：当时共 577 个文件、中英文各 90 份 schema JSON、内置 19 materials / 29 connectors / 71 subsystems / 7 control_groups / 3 projectiles。同步内容包括：

- **履带驱动统一为 `track_driver`（`35f28e65e`）**：内置 `subsystems/track_drive/track_drive_heavy.json` 迁到 `subsystems/track_driver/track_driver_heavy.json`，静态 `type` 改为 `machine_max:track_driver`；中英 schema 的 `track_drive_*` / `track_driver_*` 文件与 `$schema`、`const`、`subsystem_dynamic_attr` / `subsystem_static_attr` 的枚举及 `if/then` 分支全部改名。`track_controller` 的默认信号目标改指 `left_track_driver` / `right_track_driver`；`en_us` 的轮驱 / 履带驱动译名由 Drive 统一为 Driver（中文保持「履带驱动」「轮驱动」），`track_controller` 的控制器名「Track Drive Controller」不改。插件登记、Codec、`field_specs` 与面板统一用规范 ID；`machine_max:track_drive` 只作为解码别名，`dispatch` 的 `aliases` 与工程加载的 `core/subsystem_aliases.js` 把旧类型归一为 `machine_max:track_driver`，写出一律规范值；旧工程引用已更名的内置型号 `machine_max:track_drive_heavy` 时一并迁移到 `machine_max:track_driver_heavy`，自定义定义 ID 不改写。
- **命中箱可关联同零件其它子零件的子系统（`5928db389`）**：schema 的 `hit_box.subsystem` 描述改为在整个 Part（同变体全部子零件）解析，命中箱几何仍归自身子零件。插件引用解析、投影校验、模块校验、重命名 / 删除清理与面板候选全部按同一作用域处理；功率引用与子系统连接点仍只在所属子零件内解析，详见 §5.4 与 D34。
- **动画关节的外旋顺序说明（`a9f2ab820`）**：`joint_driver_static_attr` 的 `rotation_order` 默认值由 `ZYX` 改为 `XYZ`（Bullet 外旋，对应 Blockbench 内旋 `ZYX`；纯平动关节忽略该字段），枚举不变。属于型号静态属性，不进 `field_specs`，内置型号定义未改。
- **爆炸光照近场半径**：`projectile.schema.json` 的爆炸战斗部新增 `light.near_radius`（米，开区间下界 0、上限 64、默认 0.75），是投射物定义数据，不进 `field_specs`，插件不编辑投射物定义。
- **粒子重制与控制组**：内置包新增 `blast_large` 与 `blast_large_smoke` / `blast_medium_smoke` / `blast_small_smoke` 三份烟粒子，更新 `blast_small` / `blast_medium` 与导弹 / 火箭尾迹；`control_groups/default_gunner.json` 的 `control_mode` 由 `inherit` 改为 `ground`。均随内置包快照同步，不改插件逻辑。

> **较早快照 `13609c25`**：当时共 563 个文件、88 份 en_us schema，内置 19 materials / 29 connectors / 69 subsystems / 7 control_groups / 3 projectiles。其相对 `4fecc6f7` 的上游改动（12 个提交，49 个文件）：

- **板后崩落（产片）**：材质新增 `armor.spall`（`projectile` / `full_fragments_per_10_mm` / `start_ratio` 默认 0.85 / `full_ratio` 默认 2.0；整段省略、省略 `projectile` 或写哨兵 `machine_max:empty` 都表示不产片）；碰撞箱 `overwrite.armor.spall` 逐字段合并到材质，用来让同一材质的厚箱换用更重的破片。爆炸战斗部新增 `block_damage_factor`（单发地形破坏倍率）与 `spall_penetration_multiplier`（产片判定倍率 k）。实例侧只有 `hit_box.overwrite.armor.spall` 进 `field_specs`——`HitBoxCodec.overwrite` 是 `ANY` 透传，插件无需新增字段；材质段是定义数据，不进 `SPECS`。
- **内置 `projectiles/` 首次出现**：`machine_spall` / `steel_spall` / `steel_spall_heavy` 三份定义，被 `rha` / `structural_steel` 等材质的 `spall.projectile` 引用。此前内置包只有四类定义，`content_pack_manager` 与 `projectile_manager` 的「内置包 → 依赖包 → 当前包」三层合并对投射物实际上只有后两层；本轮补上 `scripts/build.js` 的 `__BUILTIN_PROJECTILES__` 注入与 `builtin_pack.getBuiltinPack().projectiles`，弹种下拉与 MCP `list_defs(type='projectiles')` 才看得到它们。
- **爆炸与尾迹粒子**：新增 `blast_sparks`、`rocket_launch_flash`、`rocket_launch_smoke`、`rocket_smoke_trail`、`missile_smoke_trail`，`blast_small` / `blast_medium` 调参；投射物 `visual` 口径随 `trail_particles`（飞行段跟随弹体）更新。插件不编辑投射物定义，无 UI 改动。
- **变速箱换挡音改回 OGG 尺寸分档**：`gearbox` 型号定义删掉 `sounds.fmod`（bank + shift），改 `gear_up` / `gear_down` 的 `sound_id` + `range`。属型号静态属性，不进 `field_specs`。
- **标准靶架 / 靶板**：新增 `parts/prop/target_plate.json`、`target_rack.json`、`models/part/target.geo.json` 与对应图标 / 贴图。
- **schema 相对路径修复**（`b338a1c5`）：`parts/prop/*`、`subsystems/weapon_controller/*` 等的 `$schema` 少一层 `../`，已随快照修正。

> 上一版溯源 **`4fecc6f7`**：快照 549 个文件（88 份 en_us schema；19 materials / 29 connectors / 69 subsystems / 7 control_groups），相对 `9ff7d59c` 只变了中英各两份 `basic_ai` schema。

`9ff7d59c` 给实例可编辑字段加了两项：

- **`variant.scale`**（`type: number`、`exclusiveMinimum: 0`、默认 1）：无量纲等比倍率，小于 1 缩小、大于 1 放大。该字段**不进 `VariantCodec`**（登记在 `schema_codec_allowlist` 的 `missing_fields`）：工程里只有 `config.scale` 一个有效倍率，导出时由 `generators/part_generator.js` 写到导出副本的每个变体上，导入时由 `services/import_plan.assessImportScales` 先统一目标（见 §6.5）。`field_specs` 仍按 schema 校验导入数据里的该字段——`exclusiveMinimum` 由生成器与 `doc/validate` 的 `validateRange` 按开区间执行。
- **`light.follow_animation`**（`type: boolean`、默认 false，可选）：缺省时光源挂在定位器的绑定姿态上、只随刚体运动；true 时按画出来的那一帧骨骼采样，体积光贴住会动的灯具本体。`LightCodec` 用 `Codec.BOOL.default(false)`，`subsystem_types.js` 的 `dynamicFields` 用 `boolean_toggle` 编辑器，面板是勾选框；等于默认值时导出省略，读回同一个有效值。

**`4fecc6f7` 把 basic_ai 的目标关系表搬到型号定义的静态属性**：安装级动态属性只剩 `definition` + `aim_outputs`，`orient.target_relations` 归型号的静态属性（上游把 `TargetRelationRule` 挪进 `static_attr` 包，实例侧只留运行期的 `target_relations_override` 存档，不进零件 JSON）。插件侧因此：

- 注册表 / `BasicAiCodec` / `field_specs` 去掉安装级的 `orient`，面板不再有目标关系表编辑器；
- 旧工程里残留的 `orient` 由宽松解码原样留在内部树与工程文件里（不静默删作者数据），但 `BasicAiCodec.encode` 不写它——上游 `RecordCodecBuilder` 同样忽略这个未知键，规则不会再生效；
- `collectIssues` 对存在该键的 `basic_ai` 报 warning `basic_ai_orient_legacy`（路径 `subsystem.orient`），提示把 `target_relations` 抄进型号定义的 `orient` 块；导出**不阻断**（数据没坏，只是语义搬了家）；
- 随字段一起删掉安装侧规则表编辑器（`doc/rule_spec.js` / `lib/rule_edit.js` / `ui/components/RuleListEditor.vue.js` / `RULE_UI_VOCABULARY` / `RULE_RELATION_COLORS` / `rule_list` 模板分支与样式）：没有字段再用它，留着只是死代码；
- `doc/address` 的「按 `type` 判别选 oneOf 分支」随之删除（实例字段里已没有带判别字段的 oneOf），`textures: string | object` 的对象分支选择保留。

**校验口径**：旧的 `orient` 不是 schema 字段，`validateTree` 不会把它当未知字段报错（`validateValues` 只遍历 spec 里的字段，`additionalProperties: false` 只在已知字段的嵌套对象内生效），所以它既不拦导出、也不会自动消失；作者要迁走规则只有「抄进型号定义」一条路，warning 是唯一提示。

**`64451dcd` 的规则拍平仍然有效，只是搬到了静态属性**：`orient.target_relations` 的每一项是 `type + relation + 参数`——`type` 判别（`team` / `entity_type` / `entity_type_tag` / `any` / `hostility`）、`relation` 给出关系、该类型的参数写在同一层（`team`→`name`，`entity_type` / `entity_type_tag`→`id`，`hostility`→`value`，`any` 无参数）。schema 用五支 `oneOf` + `definitions` 表达，每支都带 `required` 与 `additionalProperties: false`。**这些规则现在写在内容包的型号定义里，Blockbench 侧只读不写**（型号定义的查看走「查看定义」对话框与 MCP `read_def`）。

> **上一版溯源 `64451dcd`（2026-12-02）**：这一版把规则表做成安装级字段，插件为此加了 `editor: 'rule_list'` 的面板编辑器——`doc/rule_spec.js` 从 `field_specs` 的 `oneOf` 派生「判别列 / 公共列 / 每支参数」，`lib/rule_edit.js` 负责数组操作（切 `type` 时整行重建，从结构上排除参数叠加），`ui/components/RuleListEditor.vue.js` 只渲染与 emit；`RULE_UI_VOCABULARY` 提供中文标签，缺标签回落原值。`target_relations: []`（不锁定任何目标）与 `orient` 缺失 / `{}`（沿用旧行为）语义相反，面板分开显示「启用 / 恢复为未配置」。`4fecc6f7` 把字段搬走后这套编辑器整体移除，上面的实现描述仅作历史记录。

> **上一版溯源 `0448efdc`（2026-12-01）**：`0448efdc` 只改 basic_ai 的安装侧输出接线：把 `98d14ac4` 引入的三层 `outputs.aim` 拍平成一级 **`aim_outputs`**（频道 → 目标名列表），与其它子系统的 `control_outputs` / `rotation_outputs` 同构。插件侧因此把该字段改回 `editor: 'signal_targets'`，`refs` / 信号流图 / 面板标红都回到与其它 `*_outputs` 相同的链路。上游记录将来的驾驶族 / 常规输入族用 `move_outputs` / `regular_outputs`，不新增嵌套层级。同批提交里的桑塔纳踏板动画、Mute_Steel 的 `mute_7_hull`、Pack_Template 的 schema 副本都在内置包之外，不影响快照。

> **更早的溯源 `98d14ac4`（2026-12-01）**：上游新增两个正式子系统类型（en_us schema 84 → 88 份），插件同步补齐 Codec、注册表、field_specs 与面板字段：
>
> 1. **`machine_max:warhead`（零件弹头）**：动态属性只有 `definition`——引信阈值（`fuze.min_impact_speed` / `trigger_load` / `delay`）、装药效果（`charge.warhead`，`type` 分派世界效果，内置 `machine_max:blast`）与手动起爆频道 `control_inputs` 都在型号定义静态属性里。弹头按碰撞箱的 `module` 指定起爆面：`module = fuze` 的面能触发，`charge` 是装药体，两块都是关键模块（`subsystem_types.js` 的 `modules` 因此登记 `fuze`/`charge`，`hit_box_module_unknown` 认这两个名字）。装到零件上不需要连接点、控制组或任何接线，是否起爆只取决于物理接触与碰撞箱条件。
>
> 2. **`machine_max:basic_ai`（基础 AI，无人炮手抽象）**：动态属性当时是 `definition` + `orient.target_relations`（**有序**目标关系表，先命中先决；每条规则 `relation` 必填且 `team` / `entity_type` / `entity_type_tag` / `any` / `hostility` 恰好一个）+ `outputs`（按信号族分组，当前只有 `aim`：频道 → 目标名）。`observe`（`scan_range` / `scan_interval_ticks`）与 `decide`（`engage_range` / `fire_allocation`）在型号静态属性里。两块嵌套结构当时都在面板里用 JSON 编辑框写入：块级形状（允许的键、`additionalProperties: false`）与 `relation` / `hostility` 枚举由 `field_specs` 校验，规则行「恰好一个选择器」的语义留在上游加载期判定（`oneOf` 分支只含 `required`，规格里保留 object 形状、丢弃该分支）。上游 `basic_ai_dynamic_attr.schema.json` 有两处 `$ref` 写成 `../base/resource_location.schema.json`（该文件实际在 `schemas/base/`），`entity_type` / `entity_type_tag` 两个选择器因此暂时降级为 `any`，生成器会打印警告；上游修好 `$ref` 后重新生成即可收紧。信号流图当时按 `outputs.<family>` 展开成控制边，`0448efdc` 已把该块拍平为 `aim_outputs`。
>
> 其余上游改动都属型号定义或随包内容，不进 `field_specs`：`car_controller` 静态属性新增 `steering_assist_multiplier`；`weapon_controller` 的静态 `aim_inputs` / `fire_inputs` 合并成一条 `control_inputs`（一条信号同时给出瞄准点与扳机位）；`gearbox` 的 `clutch_outputs` 与 `ratios` 只改描述（接合输出 1、`ratio 0` 是可选但断开动力通路的空挡）；`control_groups` 的 `crew_*_aim` / `crew_*_fire` 频道统一改名为 `crew_*_control`（含 `crew_any_control`；插件不硬编码这些频道名，候选仍由内容包定义驱动）；`sub_part` 示例块去掉旧的 `aim_outputs`。内置内容包另带 4 个新定义（`landmine` / `impact_test_warhead`（含延迟型）/ `basic_ai_gunner`）、2 个新零件（`landmine` / `impact_test_warhead`）与对应图标贴图，以及 HUD / MoLang 文档更新。

> **上一版溯源 `048be977+worktree`（2026-11-25）**：快照当时 529 个文件 / 84 份 en_us schema / 19 materials / 29 connectors / **65** subsystems / 7 control_groups。coupler（锁扣）的安装级字段为 `definition`、`connector` 与可选 `state_outputs`，后者按整个装配体信号存储发布扣合状态；吸附/锁止与分离冲量参数仍在型号定义静态属性中。上游还新增 `track_wheel` 材质、空控制器集、重载旋转与平动 joint_driver 型号，并更新 launcher 静态 schema：发射修正角和最大角速度现属于 launcher，旧的 weapon_controller `fire_correction_angle_deg` 已移除。此前实现的 coupler 高级连接点约束、internal/共享端错误校验及 `fixed_rigid` 连接点仍有效；`4fcd56e6` 起的 `joint_driver`、`variant.controllers`、`gearbox.clutch_outputs`、`wheel` 的 `xr` 自由滚动轴、`camera_discovery_targets`、`interact_box.condition` MoLang 表达式、`sounds` 子块、`machine_max:light`、`loader_*`、`seat.interact_inputs` 与 7 个 control_groups 也保持不变。

> **上一版溯源 `4fcd56e6`（2026-11-24）**：快照当时是 519 个文件 / 中英各 82 份 schema / 28 connectors / 62 subsystems，`sync-builtin --check` 与 `sync-schemas --check` 均零漂移。那一轮的上游改动：① 新增正式子系统 **`machine_max:joint_driver`**（动画关节执行器）：动态属性只有 `definition` + `connector`（指向同子零件的高级连接点），静态属性有 `rotation_order` 与 `axes`（X/Y/Z/XR/YR/ZR，各带 `max_force` / `max_speed`）；上游 `JointDriverSubsystemAttr.validate` 复用 `requireAdvancedConnector`，`subsystem_connector_not_advanced` 就是那一轮补的；② `variant` 新增 **`controllers`**（控制器集，缺省取 `model` 同名目录），`animations` 的语义同步改成「动画集」；③ `gearbox` 新增 **`clutch_outputs`**（离合踏板反馈，接合输出 0、断开输出 1，默认不发）；④ 型号定义侧另有 seat `view.third_person_pitch_bias`、motorbike_controller 的 `control_inputs` 默认值补 `crew_driver_regular` / `crew_commander_regular`，不进 `field_specs`；⑤ 工作树另带 12 个轮式连接点的 `xr` 自由滚动轴（下限高于上限表示绕 X 轴自由滚动）与 16 条 builtin lang 词条，一并纳入快照；HUD 文档、`documents/` 模板与 `huds/aui_weapon_live.json` 随上游更新。同步后上游把这些工作树改动与桑塔纳内容包提交为 `8e439492` / `a1ad9f7f` / `14f6ccfb` 等，`Machine-Max_Builtin` 的内容自 `4fcd56e6` 起与本快照的这一版一致。

> 上一版溯源 `b69ae014`（P2 时的状态）：vendored schema 快照 142 个 JSON（中英各 71），内置内容包 17 materials / 28 connectors / **58** subsystems / 4 control_groups，`source_sha256` `84dd9af56a05…`；三处上游变更：`fitting.schema.json` 新增 `tags`（创造页类别/系列）与 `link_bones`（逐节骨骼名）；`hit_box_attr.schema.json` 新增 `lockable`（默认 `false` 的显式准入，不是存活判定）；`projectile.schema.json` 的 `external.thrust` 元素新增 `propellant_mass`，`external.mass` 的口径写明"不含推进剂"。三者里只有 `lockable` 是实例可编辑字段：`HitBoxCodec` 加同名字段（`Codec.BOOL.default(false)`，等于默认值时导出省略），碰撞箱面板在"条件表达式"下方多一个"可锁定"勾选框；`field_specs` 因此只多这一项，fitting 与 projectile 都不进 `SPECS`。

> 上一版溯源 `fa593c2e`：`sub_part.block_collision` 的枚举是 `true/false/ground`（中英两份 `sub_part_attr.schema.json`），台阶立面的抬升由同级的 `climb_assist` 表达——`ground` + `climb_assist: true` 就是原 `ground_hard` 的行为，`collision_height` 只在 `ground` 下生效；`field_specs` 的该字段随之为三项。旧工程与旧导出文件里的 `ground_hard` 由 `core/config.js` 的 `normalizeBlockCollision()` 在 decode 前折成 `ground` + `climb_assist: true`（项目加载与零件导入共用这条归一化）。

> 历史数字：同步**前**插件 67 个文件、上游 60 个（同 35 / 异 25 / 缺 7），已由全量替换解决；不要再把 60/67 当现状。

**类型集合以上游 builtin 为准**：

| 来源 | 数量 | 相对上游的差异 |
|---|---|---|
| **上游 builtin schema**（`docs/{zh_cn,en_us}/schemas/subsystem/`，权威） | **26** | —（dynamic 与 static 枚举一致） |
| 插件 `SubsystemDispatchCodec` | **26** | 与上游一致；5 个 WIP 已按 D18 删除，D13 已补 `track_controller` / `track_driver`；`reactive_armor` 已是正式类型（22），`4fcd56e6` 新增 `joint_driver`（23），`38b90f8e` 新增 `coupler`（24），`98d14ac4` 新增 `warhead` / `basic_ai`（26）；`lighting` 已改名为 `light`（数量不变） |
| Java `SubsystemKinds` 注册表 | 26（另有 scriptable / battery 两行注释） | 与上游 schema 一致；WIP 类型未注册，**不能作为类型清单依据** |

结论：

- **D13 已完成**：`track_controller` / `track_driver` 已进 Codec、`subsystem_types.js` 与面板动态字段；`missing_types` 已清空；
- **D18 已完成**：5 个 WIP 类型已从 `SubsystemDispatchCodec`、`subsystem_types.js`、内置内容包定义与类型清单删除；不做兼容层（不换算字段），这些 type 的实例在导入与导出时一律 `unknown_type`，读盘则整条原样保留（§15.3）；
- **装弹机拆分（`Machine-Max@2829863a`）**：`machine_max:regen_loader` 退役，拆成三个类型——`regen_ammo_rack`（再生弹药架：持有库存与交付规格 `belt_definition`）、`ammo_rack`（物品弹药架：物品往返尚未实现，实例上只有型号引用）、`ammo_loader`（自动装弹机：机械装填段的时序与产能）。耐久不再按 `feed` / `magazine` 拆模块，碰撞箱 `module` 对这三个类型不生效；送弹发现改由发射器在 `launcher.ammo_discovery_targets` 发起，机构用 `ammo_loader.ammo_discovery_targets` 指向自己的上游弹药架。因此类型数 `19 - 1 + 3 = 21`，退役类型的实例按未知类型处理（与 D18 同口径）。

顺带修掉的上游缺陷（`Machine-Max@9450a0f4`，已同步）：`motor_controller` 是 `motorbike_controller` 的错写——枚举中两种拼写并存，而 `if/then` 分支只用了错写那个且 `$ref` 指向 `motorbike_controller_*_attr.schema.json`，导致**正确的 `motorbike_controller` 匹配不到任何分支**（字段完全不校验）；此外 `subsystem_static_attr` 的枚举整体漏了 `motorbike_controller`。修复后 dynamic 与 static 枚举一致。

> 另见溯源 `2829863a`（装弹机拆分与 FMOD 音效接线）：schema 快照 78 份、field_specs 的 `source_sha256` 为 `e4f78114…`。装弹机一侧见上面的结论；实例可编辑字段的增删共四项——`regen_ammo_rack.belt_definition`（交付规格，含 `pattern` 有序配弹、`length` 一份发数、可选的 `recharge` 自身回充）取代 `regen_loader.projectile_types` / `belt_label`，`ammo_loader` 与 `regen_ammo_rack` 各自多出 `ammo_discovery_inputs`（供弹服务频道），`launcher` 多出 `ammo_discovery_targets`（发射器发起的上游查询），`hit_box.overwrite.sounds` 改引用 `material_sound_override` 而多出 `fmod.bank`。型号静态属性里的 `sounds.fmod`（engine / motor / gearbox / car_controller / launcher / ammo_loader）与 `launcher.single_round_loading`（取代 `ammo_inputs`）不进 field_specs，因为 static attr 不是实例字段。`belt_definition` 的 `container_id` / `recharge` 对应 Java `AmmoBelt` 的两个 `optionalFieldOf` 无默认值字段，Codec 与 field_specs 都用 nullable（null = 省略）；`pattern` / `length` 是必填子块，导出闸门的完整性模式会拦下缺失。<br>> 更早的溯源 `52745d74`（承接 `50102727` 的全量内置包同步，共 20 个文件）：`fitting.schema.json` 移除顶层 `sounds` 块，履带命中音改由 `material` 与 `overwrite.sounds` 合并后取值；`52745d74` 把三处中英分歧收敛到代码真值——`material_attr.physics.rolling_friction` 的无量纲 C_rr 语义与默认 0.02 补齐到 en_us、`view_attr.yaw_limit` 英文默认由 180 改回 90、`wheel_driver_static_attr` 中文侧补上 top-level `additionalProperties: false` 与 `$schema` 路径层数，71 对 schema 除 locale 路径外已无语义差异；`commander_sight_dual_stb.discovery_inputs` 在 `c3d61f3a` 改为 `commander_sight`，车长镜只由车长座握手可见。这些都不改 part / connector / subsystem 实例的可编辑字段，`field_specs` 只随 `source_sha256`（71 个 en_us schema）变化——本次一并带上的 `view_attr.yaw_limit` 与 `wheel_driver` 严格性属静态属性 schema，同样不进 `field_specs`。`8fd4b519` 接着把 `sub_part.block_collision` 的枚举扩为 `true/false/ground/ground_hard`（中英两份 `sub_part_attr.schema.json`）；该字段属实例可编辑字段，`field_specs` 随之增加 `ground_hard`，`source_sha256` 为 `9fbab6ff2e61…`。上一版溯源 `5e791082` 让 `regen_loader_static_attr` 的 `feed`（非关键）与 `magazine`（唯一关键）成为必填字段块——送弹参数（`reload_time` / `reload_round_by_round` / `can_supply_multiple`）归 `feed`，存量与回充参数（`capacity` / `regen_per_minute` / `regen_round_by_round` / `energy_cost_per_round` / `regen_delay`）归 `magazine`，两块的 `durability_weight` 不变。更早的溯源 `002885fd` 首次为装弹机引入这两个模块对象，`06ba3627` 新增了投射物顶层 schema、`material_attr.physics.impact_min_speed`、铰链连接点与现代观瞄 HUD 组件。内容真值以 `source_sha256` 为准；`sync-schemas.js --check` 当前零漂移。

**key 不是 schema 约束**：`variant_attr.schema.json` 的 `sub_parts` 只写了 `additionalProperties`，没有 `patternProperties`；它自己的 examples 还用短 key（`"turret_base"`）。因此「`sub_part.<ns>.<name>`」是**插件侧约定**（翻译键 + 面板/导出/l10n 共用），不是上游要求。严格的理由是可逆性（read → import 无损），不是合规性；迁移只是把插件自己的历史写法收敛到这套约定（§15）。

### 3.3 已知 schema ↔ Codec 差异

| 字段 | schema | Codec | 处置 |
|---|---|---|---|
| `sub_part.hit_boxes` | `required` + `minProperties: 1` | 无约束 | 由 `collectIssues` 负责（已实现，§4） |
| `hit_box.id` | 有默认 `""`，非必填（`required` 只有 `type`） | `.default('')` | ✅ 已修：Codec `.default('')`，空 id 编码时省略（D12 结构性修复） |
| `hit_box.material` | 有默认 `"machine_max:default"`，非必填；该 id **不是内容包材质定义**，而是 Java `MaterialAttr.DEFAULT` 的内置兜底 | `.default('machine_max:default')` | **语义必填**：`collectIssues` 对 `''`/`null`/`undefined` 报 `material_required`；非 `machine_max:default` 且不在可用材质表中报 `material_ref_missing`；`machine_max:default` 始终放行（§2.5、§4.3） |
| `hit_box.module` | 可选，默认 `""` | `.default('')` | ✅ 已补：Codec `.default('')` + 碰撞箱面板「模块名」输入。候选来自 `subsystem_types.js` 的 `modules`（目前只有发射器：`barrel`/`breech`/`capacitor`），仍可手填；`collectIssues` 对未知模块名报 warning（§2.4） |
| `hit_box.type` | `enum: [box,sphere,cylinder,capsule,wheel]` | `STRING` | **constraint_diff**；写入、导入、导出三侧都由 `field_specs.enum` 报 `invalid_enum`（§4.3、§5.3.1） |
| `hit_box.overwrite` | 结构化 **3 组**（`physics` / `armor` / `sounds`）、`additionalProperties:false` | `Codec.ANY.nullable()`（上游 `optionalFieldOf` 无默认 → Java `null`） | **constraint_diff**；`field_specs.nullable:true`（可选对象），`validateValues` 允许 `null`，导出省略；结构由 object 规格校验（§5.2） |
| `interact_box.condition` | MoLang 门控表达式（`type: string`，默认 `"true"`；求值 > 0 表示可用） | `STRING` 默认 `'true'` | ✅ 已收敛（上游 `8e9a5263`）：schema 不再给枚举，Codec 默认值与面板控件同步改掉，**该条差异已从 `constraint_diffs` 移除**；旧枚举值仍能读出来，由 `collectIssues` 报 `interact_box_condition_legacy_enum`（§4.3） |
| `interact_box.signal_targets` | `required` | `.default({})` + `emitEmpty` | ✅ 已修：required map + `emitEmpty`，`{}` 也输出；decode 缺失仍补 `{}`（§3.4） |
| `connector.definition` | `required` + `resource_location` pattern | `.default('')` | 由 `collectIssues` / `field_specs.references='resource'` 负责（空串已判 error） |
| `subsystem.definition` | `required`（`ResourceLocation.fieldOf`） | `.field()`；`createSubsystem` 写 `''` | **不改 Codec**：`loadConfig` 的 `normalizeLegacyPlaceholders` / `projection.in` 把 `null`/`"null"` 归一化为 `''`；导出闸门阻断空串 |
| `subsystem.power_output` / `.connector` / `.locator` | required（engine/motor/gearbox、wheel_driver/turret_driver、launcher/joint）或 optional（seat/camera/light/sight） | required 为 `.field()`；optional 为 `.default('')`；`subsystem_types.js` 的 `defaultValue` 统一为 `''` | ✅ 已修：required 保持 `.field()`，registry 默认值 `null → ''`；optional 统一 `.default('')`；**不 nullable**（§3.4） |
| `sub_part.hydrodynamics` | 默认 `{"":{}}`；允许空字符串 key | 默认 `{}`（空 map 跳过） | **constraint_diff / decode_tolerance**；导出省略 `{}` 依赖模组默认值；若内部有 `""` 条目则原样输出（§5.1.3） |
| `car_controller` / `motorbike_controller.control_outputs` | `required` | `.default({})` + `emitEmpty` | ✅ 已修：required map + `emitEmpty` |
| `transmission.power_outputs` | `required` | `.default({})` + `emitEmpty` | ✅ 已修：required map + `emitEmpty` |
| `regen_ammo_rack.belt_definition` | `required`；内部 `pattern`（`minItems: 1`）与 `length`（`minimum: 1`）必填，`container_id` / `recharge` 是可选的 `optionalFieldOf` 无默认值字段 | `.field()`；`pattern` / `length` 用 `.field()`，`container_id` / `recharge` 用 `.nullable()` | ✅ 已适配：Codec 与 field_specs 的 nullable 对齐（`OPTIONAL_NULLABLE` 的嵌套路径），空 `pattern` 由 `minItems` 在写入/导入/导出三侧拦，`pattern` / `length` 缺失由完整性模式拦（§4.3、§5.2） |
| `launcher.ammo_discovery_targets` | 可选 map（供弹服务频道 → 目标名列表），`additionalProperties: {string[]}` | `.default({})` | ✅ 已补：发射器自己发起的上游发现表；`subsystem_types.js`（`signal_targets` 编辑器），key 按频道名段校验（§5.1.3） |
| `launcher.fire_animation` | 可选，默认 `"fire"` | **缺字段** | ✅ 已补：Codec `.default('fire')` + `subsystem_types.js`（`text_input`） |
| `ammo_loader.ammo_discovery_inputs` / `regen_ammo_rack.ammo_discovery_inputs` | 可选，默认 `[]` | `.default([])` | ✅ 已补：`subsystem_types.js` 的 `channel_list` 编辑器（补全来自 `AMMO_SERVICE_CHANNEL_HINTS`） |
| `light.locator` | `required` | `.default('')`（上游 `LightingSubsystemAttr` 是 `optionalFieldOf("locator", "")`；类名未随类型 id 改名） | **constraint_diff**；field_specs 按 schema 记为 required，导出闸门的完整性模式拦空串；registry 同步标必填（§5.2.2） |
| `launcher` / `ammo_loader.loader_discovery_targets` · `.loader_time_multipliers`、`seat.loader_discovery_inputs` | 可选，默认 `{}` / `{}` / `[]` | `.default({})` / `.default({})` / `.default([])` | ✅ 已改名（上游 `0b9561bf` 的 `loader_*` 口径；旧名 `reload_operator_*` 不保留）：`signal_targets` / `channel_number_map` / `channel_list` 编辑器 |
| `seat.interact_inputs` | 可选，默认 `[]`（与型号定义的 `interact_inputs` 取并集） | `.default([])` | ✅ 已补：`channel_list` 编辑器 |
| `weapon_controller.first_hud_layout` / `third_hud_layout` / `scope_hud_layout` | 可选，默认 `"machine_max:empty"` | **缺字段** | ✅ 已补：Codec 三个 `.default('machine_max:empty')` + `subsystem_types.js`（`text_input`） |
| `weapon_controller.camera_discovery_targets` | 可选 map（视点发现频道 → 目标名列表），`additionalProperties: {string[]}`，默认 `{}` | `.default({})` | ✅ 已补（上游 `e48a275c` 工作树）：本火控负责的视点发现表，与 `control_outputs` 分开——那张表是命令输出，这张只做只读发现；`subsystem_types.js`（`signal_targets` 编辑器），key 按频道名段校验（§5.1.3） |
| `gearbox.clutch_outputs` | 可选 map（离合反馈频道 → 目标名列表），`additionalProperties: {string[]}`，默认 `{}` | `.default({})` | ✅ 已补（上游 `4fcd56e6`）：离合接合输出 0、断开（含自动换挡）输出 1，缺省不发；`subsystem_types.js`（`signal_targets` 编辑器）、`keys.js` 的 `VALUE_MAPS` 当频道表校验 |
| `joint_driver.definition` / `.connector` | 均 required（`ResourceLocation` / `STRING`）；`connector` 指向同子零件的高级连接点 | `.field()` | ✅ 新增类型（上游 `4fcd56e6`）：`JointDriverCodec` + `subsystem_types.js`（`definition_selector` / `connector_selector`）；上游 `validate` 要求 Advanced，插件由 `subsystem_connector_not_advanced` 补 error |
| `coupler.definition` / `.connector` | 均 required（`ResourceLocation` / `STRING`）；`connector` 指向本子零件的高级连接点，且不能是 `internal`，一个端点只挂一个锁扣 | `.field()` | ✅ 新增类型（上游 `38b90f8e`）：`CouplerCodec` + `subsystem_types.js`（`definition_selector` / `connector_selector`）；上游 `validate` 另拒绝 internal 端点与同子零件内的重复端点，插件由 `subsystem_connector_internal` / `subsystem_connector_shared` 补 error |
| `variant.animations` / `variant.controllers` | 可选 `resource_location`；缺省取 `model` 同名目录，显式 `machine_max:empty` 表示没有动画集 / 控制器集 | `.default('')`（等于默认时导出省略） | ✅ 语义更新 + 新字段（上游 `4fcd56e6`）：`VariantCodec` 加 `controllers`，面板改为「动画集 / 控制器集」两个输入 |
| `variant.scale` | 可选 `number`、`exclusiveMinimum: 0`、默认 1 | **缺字段** | **missing_fields**（上游 `9ff7d59c`）：工程级倍率由 `config.scale` 统一表达，`ops.setProjectScale` 编辑、`generators/part_generator.js` 写入导出副本的每个变体、`services/import_plan` 在导入时评估与收敛（§6.5）；`field_specs` 负责导入数据的值与范围校验 |
| `light.follow_animation` | 可选 `boolean`、默认 `false` | `.default(false)`（等于默认时导出省略） | ✅ 已补（上游 `9ff7d59c`）：`LightCodec` + `subsystem_types.js`（`boolean_toggle`），面板勾选框 |
| `seat.locator` / `camera.locator` / `sight.locator` | 可选，默认 `""` | `.default('')` | ✅ 已修：与上游 `optionalFieldOf("locator", "")` 一致；registry `null → ''`；不 nullable |
| 多数对象 | `additionalProperties: false` | 宽松保留 | **unknown_fields 例外**：`unknown_fields: 'preserve'`；导出时由 Codec 剥离 schema 外字段 |
| `sub_part.projected_area` | `$ref vector_3d` = `number[3]` | `FLOAT.list(3)` | **一致**（schema 自身 example 写成 `{x,y,z}`，是文档 bug） |

> 另注：`interact_box_attr` 的 examples 已随门控改造重写——`condition` 写的是 MoLang 表达式（如 `local.subsystem_active('subsystem.machine_max.engine') == 0`），`signal_targets` 的目标写成 `subsystem.machine_max.<name>` 全名，`interact_mode` 只剩 `fast` / `accurate` 两个合法值；`hit_box_attr` 的 example 从 `subpart.has_connector(...)` 改为 `local.has_connector(...)`；`gearbox` 等 schema 的 `power_output` example 仍是短名。**schema 的 examples 不能当契约**，只用 `properties/required/enum/$ref`。
>
> `constraint_diffs` 的完整清单与测试规则见 §5.2.2。**required 字段不使用 nullable**：上游是 `fieldOf`，内部未配置用 `''`/`{}`；只有 `optionalFieldOf` 无默认值的 `overwrite` / `seat.allow_use_items` 在内部是 `null`。

### 3.4 Codec 与上游 optionality 对齐（required 不使用 nullable）

第三轮审阅后我补查了兄弟仓库的 dynamic attr codec。结论：**required 字段全部是 `fieldOf`，不能 nullable；`optionalFieldOf` 是「键可缺失 → 默认值」，不是「值可为 `null`」；只有 `optionalFieldOf` 无默认值的 `Optional` 字段（`overwrite`、`seat.allow_use_items`）在 Java 里会是 `null`。**

| 上游类别 | 字段 | Codec | 内部「未配置」 | 导出 |
|---|---|---|---|---|
| required 字符串（`fieldOf`） | `definition`（全部）；`engine/motor/gearbox.power_output`；`wheel_driver/turret_driver/track_driver/joint_driver/coupler.connector`；`launcher.locator` | `.field()` | `''`（空串占位） | 键存在、值为 `""`；`collectIssues` 判 required 缺失，闸门阻断 |
| required map（`fieldOf`） | `interact_box.signal_targets`；`car_controller/motorbike_controller.control_outputs`；`transmission.power_outputs` | `.default({})` + `emitEmpty`（decode 缺失→`{}`、encode 恒输出） | `{}` | 键存在、值为 `{}` |
| optional + 默认值（`optionalFieldOf(name, default)`） | `seat/camera/light/sight.locator`；`speed_outputs` / `gear_outputs` / …；`fire_animation`；`script`；`dismount_locators` | `.default(默认值)` | 缺失（decode 补默认） | 等于默认值时省略；`locator:''` 与上游默认一致 |
| optional 无默认值（`optionalFieldOf(name)` → `Optional` → Java `null`） | `hit_box.overwrite`；`connector.overwrite`；`seat.allow_use_items` | `.nullable()` | `null` | 省略；schema 可选 |

**关键区别**：

- `default({})` 只用于 required map 的**解码宽容**（旧文件缺键 → `{}`），不是 nullable；输出时 `emitEmpty` 保证键一直在。
- `null` 只用于 `Optional` 型字段（`overwrite`、`seat.allow_use_items`）。required 字符串不再使用 `null`；`createSubsystem` 写 `definition: ''`，`getTypeDefaults()` 的 `null` 默认值全部改成 `''`（seat/camera optional locator 也是 `''`）。
- `projection.in` / `loadConfig` 在 decode 前做一次**占位归一化**：required 字符串 `null`/`"null"` → `''`；required map `null` → `{}`；optional 字段 `null` 由 Codec `.default()` 当缺省值处理（等价于删除）。这样旧工程/旧 MCP 输入仍可打开，Codec 不需要 nullable。
- `definition: ''` 不是合法 ResourceLocation，`power_output/connector/locator: ''` 也不是有效目标；它们**只存在于内部树**，导出时由 §4.3 闸门阻断。若绕过闸门直接 encode，JSON 里会是 `""`（required 键仍在），但模组侧不会接受——这是有意的「脏值可定位」而不是「静默缺键」。

**P2 字段清单**：

- ✅ 改 `subsystem_types.js`：`power_output` / `connector` / `locator` 的 `defaultValue: null` → `''`；`regen_loader.projectile_types` 的 `[]` → `{}`；`launcher.fire_animation`（默认 `'fire'`）、`regen_loader.belt_label`（默认 `''`）、`weapon_controller` 的 3 个 HUD layout（默认 `'machine_max:empty'`）已补。
- ✅ 改 `createSubsystem`：`var ssConfig = { type: typeId, definition: '' };`，其余 `defaults` 原样合并。
- ✅ 改 Codec：`hit_box.id` / `seat.locator` 改 `.default('')`；`camera.locator` / `sight.locator` 的 `.default()` → `.default('')`；required map 增加 `emitEmpty`；`STRING.encode` 对非 string 抛错。**不给 `definition` / `power_output` / `connector` / `launcher|joint.locator` 加 `.nullable()`。**
- ✅ 迁移：`loadConfig → migrateIfNeeded` 在 decode 前调用 `normalizeLegacyPlaceholders`，把 `definition/power_output/connector/locator: null|"null"` → `''`，`signal_targets`/`power_outputs`/`control_outputs`/`projectile_types`（含 `[]`）→ `{}`；`projection.in` 只归一化显式 `null`/`"null"`，required 字符串缺失仍报 `missing_required`；optional 字段 `null` 由 Codec `.default()` 解码兜底。

> 为什么不用 `null` 作为 required 占位：`Codec.STRING.field()` / `ResourceLocation.CODEC.fieldOf` 只接受字符串；`null` 会在 decode 阶段直接抛错，且 `Codec.STRING.encode(null)` 会产出字符串 `"null"`。`''` 至少能通过 JSON 类型层，并把「未配置」留给校验器/闸门处理。

---

## 4. 校验模型：一套规则，两种后果

### 4.1 原则

- **写入期只保证「可被解释」**：类型 / 枚举 / 数组长度 / key 格式 / 父节点存在 / **配置引用指向本变体内的真实节点**——违反即拒绝。
- **骨骼引用不阻塞**：导入时模型元素可能尚未建好，`start_bone`、`hit_boxes` key、`interact_box.bone`、`connector.locator` 解析不到时只记 warning，写进 `unresolved_bones`。
- **完整性只提示，不阻断编辑**：新建子零件没有碰撞箱、子系统没选型号，都是**合法中间态**。
- **导出期用同一份规则集，遇 error 阻断**。

因此**不设「用户可选的空字段清单」**，但内部树有两类**固定占位**（§3.4）：required 字符串用 `''`、required map 用 `{}`；optional 字段用 `default` 或（仅 `Optional` 型）`null`。这些占位都允许在编辑期存在；`collectIssues` 与 `validateTree(completeness:true)` 在导出时把它们变成闸门。

### 4.2 分层职责

| 层 | 负责 | 执行者 | 违反时 |
|---|---|---|---|
| 写入合法性 | 类型 / 枚举 / 长度 / 格式 / key / 父节点 | `doc.field_specs` + `doc.address` + Codec | `ok:false`（`type_mismatch` / `invalid_enum` / `invalid_format` / `not_found`） |
| 引用合法性 | 配置引用必须指向同变体内的子系统 / 连接点 / 交互区 | `doc.refs.resolveConfigRefs` | `ok:false`（`unresolved_config_ref`） |
| 骨骼可解析性 | 骨骼 / Locator 名能否命中 `Group` / `Locator` | `doc.refs.resolveBones` + `ports.bones` | warning（`unresolved_bone`），照常写入 |
| 完整性 | required / minProperties / 名称唯一 / 保留名 / 型号存在 | `services/validate.collectIssues`（业务规则）+ `validateTree(completeness:true)`（schema required/minProperties） | 编辑期：仅提示；导出期：**阻断** |
| 导出值扫描 | 枚举 / 数值范围 / 对象结构 / key 格式 / required | `doc.validate.validateTree(config, {completeness:true})` | 编辑期：不跑；导出期：**阻断** |
| 信号目标完整性 | `signal_targets[*][]` / `power_output` / `power_target` / `power_outputs` 的 key 指向同变体节点或 `local`/`global` | `collectIssues`（`DANGLING_SIGNAL_TARGET`，P2 新增一条规则） | 编辑期：提示；导出期：**阻断** |
| 碰撞箱材质 | `hit_box.material` 非空；非 `machine_max:default` 时必须存在于可用材质表 | `services/validate.collectIssues`（`material_required` / `material_ref_missing`） | 编辑期：提示；导出期：**阻断** |
| 交互区门控 | `interact_box.condition` 不再是旧逻辑枚举字面量（`AND`/`OR`/`NAND`/`NOR`/`XOR`/`XNOR`）；上游 `8e9a5263` 起该字段是 MoLang 表达式 | `collectIssues`（`interact_box_condition_legacy_enum`） | 编辑期：warning；导出期**不阻断**（表达式对错只有模组侧知道，旧值会让该交互区恒不可用） |
| 视点发现表 | `camera_discovery_targets`（座位 / 武器控制器）的频道与取值域：频道不能是 `camera_sight`（视点未声明时的默认值，等于全车所有视点）；具名目标必须是 `machine_max:camera` / `machine_max:sight`；走 `local`/`global` 广播的频道必须被某台视点的 `discovery_inputs` 声明 | `collectIssues`（`viewpoint_discovery_default_channel` / `viewpoint_discovery_not_viewpoint` / `viewpoint_discovery_channel_undeclared`） | 编辑期：warning；导出期**不阻断**（三种写法都只表现为"少一个视角"，没有日志；上游 `content-check.gradle` 第 16 节同样按内容检查拦） |
| 座位目标获取能力覆盖 | `seat.targeting`（可选，`null` = 沿用型号定义）：`search_range` 必填且有限为正；`identify_range` / `lock_range` 可选（`null` = 不具备该能力），存在时为正且不得大于 `search_range`，两者彼此独立；`night_vision` 缺省 `0`、范围 `[0,1]`；`reference_silhouette_area` 缺省 `2.0`、有限为正；禁止额外字段 | 嵌套 `ViewpointTargetingCodec`（结构 / 语义）+ `field_specs`（值 / 额外字段 / 完整性）+ `collectIssues`（`viewpoint_targeting_range_invalid` 跨字段上限） | 类型 / 范围 / 额外字段 / 缺失必填与跨字段超限均 error，导出被拦；面板编辑器写入前拦截非法输入 |
| 面板标注 | `Problem.path.field` → 具体输入控件；条目级问题 → 条目行 | `ui/components/field_issues.js` + 各面板 `issue-list` | 字段红框（error 红 / warning 琥珀），不显示原因文案 |

> 面板标注与原生清单共用同一份 `collectIssues`：`App.vue.js` 把 `aggregate()` 的 `byPartVariant` / `bySubPart` / `byItem` 按当前选中条目切片，作为 `issue-list` 传给子面板；子面板用 `fieldClass(field)` 把 `path.field` 落到具体控件（嵌套字段如 `signal_targets.engine_speed.0` 归到 `signal_targets`）。这样“子系统型号未选”既会让 SubPart 列表的子系统行变红，也会让子系统面板的“型号定义”下拉变红；原因不占用面板空间，仍在条目行 `title`、原生「检验」清单与导出对话框中。

> D19 之后 `part` / `subpart` / `vehicle` 没有特殊处理：它们和任意未知目标一样走「信号目标完整性」，不再有单独的告警或迁移。

### 4.3 导出闸门

```js
// services/issues.js —— 面板 / 原生校验 / 闸门共用的同一条清单
function collectAllIssues(config) {
    var primary = collectIssues(config);                  // 业务规则，path 已是 Problem 对象
    var schema = validateTree(config, { completeness: true })
        .map(function (e) { return toProblem(e, config); }); // 段数组 → 同一 path 口径 + severity
    return dedupeIssues(primary, schema);                 // 同一字段只留一条
}

// services/export.js —— 闸门 = 上面的清单 + 编码试跑
function canExport(config) {
    var issues = collectAllIssues(config);
    issues = issues.concat(probeEncodable(config, issues)); // 编码器真的能写出这些数据吗
    var errors = issues.filter(function (p) { return p.severity === 'error'; });
    return { ok: errors.length === 0, errors: errors, warnings: issues.filter(isWarning), issues: issues };
}
```

- `export_dialog.onConfirm`：`canExport` 失败 → `showToast` + 列出问题（复用现有 `buildValidationInfo` 的按 path 分组渲染，改为接收 `canExport` 返回的合并数组，每条挂 `__mmNavigator.selectByIssue` 定位按钮），`return false` 不关对话框。
- **P3 已实现**：`src/services/export.js` 提供 `canExport` / `assertSafePartIds`；`export_dialog` 打开时与 `onConfirm` 时各跑一次闸门，失败时对话框保持打开。`services/export_pipeline.executeExport` 在**任何 mkdir/writeFile 之前**调用 `assertSafePartIds`。
- **单一清单**：`toProblem` / `dedupeIssues` 落在 `services/issues.js`，`services/export.js` 仍导出它们以保持既有调用方。面板（`App.vue.js` 的 `validationIssues`）与 Blockbench 原生校验（`mode/validation_check.js`）都调 `collectAllIssues`，所以界面上看到的每一条错误都会挡住导出，反之亦然。
- `collectIssues` 的 27 个 error 产生点逐条确认可定位（都带 `path`，字段级问题带 `path.field`）；`orphan_element` 放行；`validateTree` 的每条错误也带同样的 `path` 口径。
- **两条闸门缺一不可**：`collectIssues` 负责业务完整性（型号是否存在、名称冲突、信号目标断裂、未知/已退役类型），`validateTree` 负责 schema 值与 key（类型、枚举、范围、必填、容器必须是对象）。第三轮审阅的 `"banana"` / `condition:"WHATEVER"` 属于后者——`condition` 自上游 `8e9a5263` 起是 MoLang 表达式，`"WHATEVER"` 不再是 `invalid_enum`；插件只能认出旧枚举字面量并提示（`interact_box_condition_legacy_enum`），表达式本身的对错交给模组侧日志。
- **编码试跑**：`probeEncodable` 对每个零件做一次 `PartCodec.encode`（深拷贝，不写盘），抛错就报 `encode_failed`。schema 表达不了、只有 codec 才拒的形状靠它兜住——否则 `executeExport` 会在写到一半时抛错，留下半个内容包。该零件已有 error 时跳过试跑，避免重复报错盖住真正原因。
- **去重按字段，不按 code**：同一路径可能同时被两层报（例如 `definition:''`：`collectIssues` 报 `definition_required`，`validateTree` 报 `missing_required`）。输出前统一 `Problem.path` 为对象并补 `field`，去重键为 `scope|partId|variantName|subPartKey|itemKey|field`；`collectIssues` 优先，`validateTree` 只补空缺。同一字段只留一条；不同字段（如 `definition` 与 `locator`）各自保留，不能因为路径相同就合并。
- `Problem.path.field` 是可选字段；不带字段的条目（名称冲突、孤立元素等）用空串作 key，仍参与去重。`collectIssues` 的字段级问题必须补上 `field`（`definition` / `locator` / `hit_boxes` / `mass` 等），entry 级问题留空；`validateTree` 的段数组在 `toProblem` 里按 `parts / variants / sub_parts / subsystems|connectors|interact_boxes|hit_boxes` 固定层级转成同一对象，不靠猜 key。

### 4.4 占位符不得变成脏数据（前置修复）

`createSubsystem` 写 `definition: null` **不是合法占位**：上游 `definition` 是 `ResourceLocation.CODEC.fieldOf`，required 字符串。它会一路走到内容包：

```
createSubsystem: definition = null                      operations.js:305
SubsystemDispatchCodec → EngineCodec.definition = .field()   // 只挡 undefined，不挡 null
Codec.STRING.encode(null) = String(null) = "null"       Codec.js:74-77 / 254-256
→ decode 抛 Expected string, got object；若绕过 decode 直接 encode，则出现 "definition": "null"
```

同一类问题不止 `definition`：

| 现有占位 | 现有代码 | 失败方式 |
|---|---|---|
| `definition: null` | `operations.js:305` 对**所有类型**写 | `BasicCodec.definition` `.field()` → decode `Expected string, got object` |
| `power_output: null` | `subsystem_types.js` engine/motor/gearbox | `EngineCodec.power_output` `.field()` → 同上 |
| `connector: null` | wheel_driver / turret_driver | 同上 |
| `locator: null` | seat / launcher / camera / joint | 同上（seat 是 `.field()`，camera 是 `.default()` 但 decode `null` 仍抛） |
| `signal_targets: {}` / `power_outputs: {}` | 新建交互区 / 分动箱 | map encode 空对象返回 `undefined`，required 键被省略 |

修法（五项一起，**不引入 required nullable**）：

1. ✅ **required 字符串占位改为 `''`**：`createSubsystem` 写 `definition: ''`；`subsystem_types.js` 的 `power_output` / `connector` / `locator` 默认值 `null → ''`；Codec 保持 `.field()`（`STRING` 接受空串）。`projection.in` 与 `loadConfig → migrateIfNeeded` 都在 decode 前把 `null`/`"null"` 归一化为 `''`（`normalizeLegacyPlaceholders`）。
2. ✅ **required map**：`signal_targets` / `control_outputs` / `power_outputs` 用 `Codec.map(..., {emitEmpty:true})`，`{}` 也输出；decode 缺失仍补 `{}`（解码宽容，不是 nullable）。
3. ✅ `Codec.STRING.encode` 对非 string 抛错，去掉 `String(v)` 隐式强制；`STRING.decode` 已有类型断言。
4. ✅ **registry 默认值不用会被 codec 拒绝的占位**：map 字段给 `{}` 而不是 `[]`；`fire_animation` / `belt_label` / `weapon_controller` 的 3 个 HUD layout 已补（§3.3 #13）。
5. ✅ 导出闸门（§4.3）兜底：`collectIssues` 把 `definition` / required 字段的 `''` 判 error，`validateTree(completeness:true)` 把空的必填子块（如交付规格的 `pattern` / `length`）判 error（P3 已实现）。

> **为什么不用 nullable**：上游 required 字段是 `fieldOf`，`null` 不是合法值；`.nullable()` 虽然能让插件 round-trip，却会让“未配置”在导出时变成**缺键**，与 required 契约相反。`''`/`{}` 至少保持键存在，同时让校验器能定位“值为空”。只有 `overwrite` 与 `seat.allow_use_items` 这类上游 `Optional` 且无默认值的字段才使用 `null`。
>
> **P2 已完成**：`ensureDefaults` 现在直接完整 `PartLoadCodec.decode`（含 `variants` / `sub_parts` / 各条目默认值），`variants` 不需要先摘出；`Codec.either` 的单变体判定改为「`model` 是字符串」，变体名恰好为 `model` 时仍走 map。required `null` 仍由 `normalizeLegacyPlaceholders` 在 raw 阶段归一化，避免工程打不开。读盘链路另外两层宽容：未知子系统类型整条保留（§15.3）、解不出来的条目逐条剥离并原样塞回（§15.4）。

### 4.5 两类「未解析」必须分开

v2 在 §4.1 要求「引用能解析成节点，违反即拒绝」，又在 §5.3 说「未解析进 `unresolved_references`，不阻塞」，实现时必然二选一。v3 拆成两个结果字段：

| 字段 | 含义 | 处置 | 典型来源 |
|---|---|---|---|
| `unresolved_config_ref` | 字符串指向的**配置节点**不存在 | **error**：`import*` / `setField` 返回 `ok:false`，不写入 | `subsystems[*].power_output`、`hit_boxes[*].subsystem`、`connectors[*].power_target`、`signal_targets[*][]`、`subsystems[*].connector` |
| `unresolved_bone` | 字符串指向的**模型元素**不存在 | **warning**：照常写入，进入 `OpResult.warnings[]` 与面板提示 | `start_bone`、`end_bones[]`、`mass_center`、`hit_boxes` key、`interact_box.bone`、`connector.locator`、`subsystems[*].locator`、`dismount_locators[]` |

理由：配置引用写坏会让导出结果直接失效（模组侧找不到目标），而骨骼引用在建模早期必然悬空；把两者混成一个「不阻塞」会让前者的错误静默，混成「都拒绝」会让导入无法用于半成品模型。

---

## 5. 配置文档 API（`src/doc/`）

### 5.1 路径语法 v3

**主形式：段数组**（无歧义，MCP 的 JSON 参数天然支持）

```js
['parts', 'hull', 'variants', 'default', 'sub_parts', 'sub_part.machine_max.chassis', 'mass']
```

**字符串形式：JSON Pointer（RFC 6901）**

```js
'/parts/hull/variants/default/sub_parts/sub_part.machine_max.chassis/mass'
```

- 分隔符是 `/`，所以含 `.`、`:` 的 key，以及零件/变体的中文名，**天然是一段**（子零件名不允许中文，见 §5.1.3）；
- 转义：`~0` → `~`，`~1` → `/`；空段表示空字符串 key（`hydrodynamics` 允许 `""`）。

#### 5.1.1 解析规则：按位置，不按名字

两种形式都已经切好段，**不需要任何「猜切分」**。解析只看当前节点类型：

| 当前节点 | 下一段的含义 | 说明 |
|---|---|---|
| 配置根 / 零件 / 变体 / 子零件 / 碰撞箱 / 交互区 / 连接点 / 子系统（record） | **字段名** | 必须在 `field_specs` 或内部字段表里；否则 `unknown_field` |
| `parts` / `variants` / `sub_parts` / `hit_boxes` / `interact_boxes` / `connectors` / `subsystems` / `hydrodynamics` / `textures` / `signal_targets` / `signal_translations` / `overwrite` / `power_outputs` / `ammo_discovery_targets` / `camera_discovery_targets`（map） | **key** | 即使这个 key 叫 `mass`、`variants`、`parts`，也仍然是 key；不参与关键字判断 |
| 数组（`end_bones` / `projected_area` / `dismount_locators` / 各种 `*_outputs` 的值） | **整数下标** | 非整数或越界 → `not_found` |

因此 v2 的「固定段名优先」「最长已存在 key 前缀」「多种切分 → `ambiguous_path`」全部删除：

- map 层的 key 由**位置**决定，不存在歧义；
- **没有相对语法**：`..` 不是合法段，返回 `invalid_format`；需要相对定位时由调用方传 `opts.base`（一般是 `['parts', activePartId, 'variants', activeVariantName]`），MCP 侧体现为省略前缀 + 工具内部补 base；
- `ambiguous_path` 从错误码表移除（§12）。

#### 5.1.2 通配符与保留字符

- `*` 是**整段 token**，至多一个；只允许出现在 **map 层**（数组层用 `*` 返回 `invalid_format`，因为数组没有 key 语义）；结果按该层 key 收起。
- **`*` 不能作为字面 key**：插件创建的 map key（partId / variant / 子零件 / 连接点 / 子系统 / 交互区 / 纹理名 / 频道名 / 弹种资源地址）在创建、重命名、导入时拒绝 `*`，存量数据迁移时报 `key_reserved`。`hit_boxes` / `hydrodynamics` 的 key 是模型元素名，只禁止 `*`，其余字符原样保留；`hydrodynamics` 额外允许空字符串（`""` 表示质心），`hit_boxes` 不允许空串。这样「字面量 `*`」不需要转义规则，也不会与通配符冲突。
- `~` 与 `/` 只影响 JSON Pointer 形式：它们由 `~0` / `~1` 转义；段数组形式不需要转义。翻译键（子零件/连接点/子系统/交互区）额外禁止这两个字符，元素名不受限（Pointer 里照常转义即可）。配弹的弹种是**值**（`belt_definition.pattern[].ammo`），不参与 key 规则。

#### 5.1.3 key 规范（D16 / D17）

**子零件（强制）**：

```
^sub_part\.<namespace>\.[A-Za-z0-9_.-]+$        // 纯 ASCII
```

- `<namespace>` 是 key 自带的命名空间段，字符集 `[a-z0-9_-]+`（小写，进 resource location），**不含点**（点是分隔符）；
- **命名空间不要求等于 `config.namespace`**：子零件 key 同时是翻译键，`machine_max` 是模组共享词表，任意包都可以引用或改成自己的命名空间；校验只看结构，跨命名空间是合法状态；
- 名称段只允许 ASCII 字母/数字、`_`、`-`、`.`；**中文与非 ASCII 一律拒绝**（`invalid_format`，`hint` 提示改用英文名）；
- 名称段禁止：非 ASCII、空白、`*`、`/`、`~`、`:` 与控制字符；不得为空，长度 ≤ 128；
- 名称段以 `.` 开头或结尾 → `invalid_format`；
- 名称就是翻译键，没有独立的显示名：需要中文展示时写 `lang` 文案，不要把中文放进 key（D17）。

**其它翻译键（字符集强制 ASCII，前缀命名空间不做限定）**：

| kind | 规范形态 |
|---|---|
| `interact_box` | `interact.<ns>.<name>` |
| `connector` | `connector.<ns>.<name>` |
| `subsystem` | `subsystem.<ns>.<name>` |

`<name>` 与子零件同名规则：纯 ASCII、无空白与 `* / ~ :`；中文一律 `invalid_format`（D17）。前缀命名空间可以与 `config.namespace` 不同，也可以引用 `machine_max` 共享词条；旧的 `non_canonical_key` warning 已随该策略退役。

**新建实体落哪个命名空间（D32/D33）**：一律先落共享词汇 `machine_max` —— `sub_part.machine_max.main` / `connector.machine_max.<骨骼名>` / `interact.machine_max.<骨骼名>` / `subsystem.machine_max.<类型短名>`。它和本包导出命名空间（`config.namespace`，决定导出目录 `{包}/{ns}/` 与图标资源地址）是两回事：`ops.shared.namespaceOf(config)` 取后者，`ops.shared.defaultKeyNamespace()` / `core/naming.js` 的 `DEFAULT_NAMESPACE` 取前者。作者在键名控件里可以把命名空间改成导出命名空间或任一依赖包已有的命名空间，候选表来自 `content_pack_manager.namespaceCandidates()`（`machine_max` + 本包 + 各依赖包的一级内容目录）。配套的翻译键生成规则：命名空间是 `machine_max` **且内置包 lang 已有中英译名**时，不写进本包 `lang/*.json`（否则会用 `_toDisplayName` 的直译盖掉内置译文）；内置包没有的 mm 名字照写。上游车辆包的实际分布是这条默认值的依据：连接点 93% 落 `machine_max`（7 个包共用 87 个名字、64 个跨包复用），子系统与交互区仍在本包命名空间的是尚未迁移的存量。

`createPart` / `createVariant` 的 `partId` / `variantName` 不是翻译键，但同样只允许 ASCII。完整的 key 分类如下（**每个 map 层只属于其中一类**）：

| key 类别 | 出现位置 | 字符集 / 形态 | 小写 | 失败码 |
|---|---|---|---|---|
| `partId` | `parts` 的 key；`importPart` 的 `part_id` | `^[a-z0-9_.-]{1,128}$` + **路径安全判据**（见下），非空 | 是 | `invalid_format` |
| `variantName` | `variants` 的 key | `^[A-Za-z0-9_.-]+$`，非空，长度 ≤ 128 | 否 | `invalid_format` |
| 子零件 key | `sub_parts` 的 key | `^sub_part\.<ns>\.[A-Za-z0-9_.-]+$`；名称段 1–128、不以 `.` 开头/结尾；`<ns>` 是 key 自己的命名空间，不必等于 `config.namespace` | 否 | `invalid_format` |
| 翻译键（连接点/交互区/子系统） | `connectors` / `interact_boxes` / `subsystems` 的 key | 名称段 `^[A-Za-z0-9_.-]+$`、1–128、不以 `.` 开头/结尾；前缀命名空间不做限定（可跨包引用） | 否 | `invalid_format` |
| 纹理名 / 信号频道名 / 供弹服务频道名 / 视点发现频道名 | `textures` / `signal_targets` / `signal_translations` / `ammo_discovery_targets` / `camera_discovery_targets` 的 key | `^[A-Za-z0-9_.-]+$`，1–128，不以 `.` 开头/结尾 | 否 | `invalid_format` |
| 功率输出目标名 | `power_outputs` 的 key | 目标完整 key，`^[A-Za-z0-9_.-]+$`，1–128 | 否 | `invalid_format` |
| 模型元素名 | `hit_boxes` 的 key | 任意字符串，**非空**，不含 `*`（允许中文、`:`、`/`、`~`） | 否 | `key_reserved`（仅 `*`）/ `invalid_format`（空串） |
| 模型元素名（可空） | `hydrodynamics` 的 key | 任意字符串，**允许 `""`**，不含 `*` | 否 | 同上 |
| namespace | `config.namespace`；子零件 / 翻译键的 `<ns>` 段 | `^[a-z0-9_-]+$`，无点 | 是 | `invalid_format` |

**没有配置 key 使用资源地址形态**：资源地址只出现在**值**上（`textures` 的值、`definition`、`belt_definition.pattern[].ammo` 等），按 `resource_location` 校验；map 的 key 一律是名称段或完整翻译键。交付规格的配弹是有序数组，弹种写在条目的 `ammo` 值里。

`config.namespace` 自身必须是 `[a-z0-9_-]+`（进 resource location），由 `openContentPack()` 按包内一级目录解析：一个包可以有多个命名空间，`openContentPack().namespace` 只是新建内容的默认值（主命名空间）。`loadConfig` 发现它与包内目录不符时按目录纠正一次；非法的 `config.namespace` 不改 key，记 `key_reserved`，导出闸门阻断。

**`partId` 的路径安全（不能只用字符集）**：`partId` 直接进入 `parts/<partId>.json`、`machine_max:textures/part/<partId>/...`，并在 `flat_export:false` 时进入 `path.join(partsBaseDir, partId.split('_')[0])`。字符集允许 `.`，因此以下值必须在写入前拒绝，不能靠“用户不会这么填”：

- 精确的 `.` / `..`；
- 以 `.` 开头或结尾（`.hull` / `hull.`）；
- Windows 设备名（大小写不敏感，取**第一个点之前**的段）：`con` / `prn` / `aux` / `nul` / `com1`–`com9` / `lpt1`–`lpt9`；`con.1` 也算，因为 `con.1.json` 仍是设备名；
- **两个值都要跑同一判据**：完整 `partId`（文件名）与 `partId.split('_')[0]`（`flat_export:false` 的目录段）。`.._hull` 的目录段是 `..`、`a._b` 的目录段是 `a.`，都必须拒绝；
- 不禁止内部点：`a.b.c` 仍是合法 `partId`（§5.1.5 #4 继续通过）；`a..b` 也可，文件系统不会把它解释为父目录。

`doc/keys` 暴露 `isValidPartId`（字符集 + 长度）与 `isSafePartId`（前者 + 路径安全）；写入口只调 `isSafePartId`，`createPart` / `importPart` / `drag_import` 共用；违规返回 `invalid_format`，`hint` 说明是路径安全而非字符集问题。**导出侧必须再断言一次**：`services/export.js` 在 `path.join` 前对每个 `partId` 调用同一函数，失败直接 `io_error` 终止，不写任何文件。这样即使测试或未来入口绕过 `canExport` 直接调 generator，也不会把文件写到 `parts/..`。

存量工程里已有不安全 `partId` 时，`loadConfig` **不自动改名**（会牵动文件名、resource location 与存档），记 `key_reserved`（导出期 error），由用户重建；与 §15.2 的“非 ASCII / 非小写 `partId` 不迁移”同一处理。

**为什么子零件连格式一起强制、其它只强制字符集**：`sub_parts` 有整件通道（`import_sub_part`）和 `read_node(as='definition')` 的 round-trip 验收，key 必须可逆；连接点/子系统/交互区的整件通道在 D9 里已排除，v3 只强制 ASCII 字符集。两类 key 的命名空间都只做字符集校验，不要求落在本包：它们同时是翻译键，跨包引用共享词条是正常用法。存量非 ASCII key 记 `key_reserved` error，但不在 `loadConfig` 里自动改名（改名要同步第 5~13 行引用，留到后续）。

#### 5.1.3.1 强制入口矩阵（D17 闭合）

| 入口 | 受控 key | 规则 | 失败 / 处置 |
|---|---|---|---|
| `ops.createPart` / `ops.importPart` / `drag_import` | `partId` / `part_id` | 上表第 1 行 + `isSafePartId`（`.` / `..` / 首尾点 / Windows 设备名） | `invalid_format`；不做自动改写 |
| `ops.createVariant` / `ops.importVariant` / `ops.renameVariant` | `variantName` / `variant` | 上表第 2 行 | `invalid_format` |
| `ops.importSubPart` / `ops.renameSubPart` / `ops.markSubPart` | 子零件 key | 上表第 3 行；`markSubPart` 的默认名由 `generateDefaultName('sub_part', {namespace})` 生成后再校验 | `invalid_format`；`mark*` 的自动名不合法时降级为 `sub_part.<ns>.legacy_<n>` |
| `ops.createSubsystem` / `ops.importSubsystem` / `ops.renameSubsystem` | 子系统实例 key | 上表第 4 行（完整 `subsystem.<ns>.<name>` 形态；命名空间可跨包） | `invalid_format` |
| `ops.markConnector` / `ops.renameConnector` | 连接点 key | 上表第 4 行；自动名由 Locator 名 `toSnakeCase` 后校验 | `invalid_format`；自动名非法时 `legacy_<n>` |
| `ops.markInteractBox` / `ops.renameInteractBox` | 交互区 key | 同上（骨骼名来源） | 同上 |
| `ops.setField`（`allowMissingLeaf` 新建） | `textures.*` / `signal_targets.*` / `signal_translations.*` / `power_outputs.*` / `ammo_discovery_targets.*` / `camera_discovery_targets.*` | 按路径所在 map 层查上表 | `invalid_format`；不写入 |
| `ops.setField` / `ops.import*` | `hit_boxes.*` / `hydrodynamics.*` | 元素名规则（`hydrodynamics` 允许 `""`） | `key_reserved` / `invalid_format` |
| `ops.setContentPack` / `setContentPackPath` | `namespace` | 上表最后一行 | `invalid_format`；不落盘 |
| `ops.importPart` / `importVariant` / `importSubPart` / `importSubsystem` 的嵌套 map | 上述全部 | `projection.in` 的 `validateKeys` 递归执行 | 一次返回全部违规 key，不写半截 |
| `loadConfig` | 既有全部 key | 只自动迁移**子零件 key**；其余非 ASCII / 非法 key（含 `.`/`..`/设备名等不安全 `partId`）记 `key_reserved`，不改写 | 导出期 error；`_lastMigration.key_reserved` 列表 |

> 入口不按「谁调用」区分：UI、右键菜单、MCP、文件导入都走同一批 `ops`，所以校验只实现一次。`validateKeys` 是 `doc` 层的纯函数，`setField` 与 `projection.in` 共用；`ops` 只在 key 不进入 `projection` 时（如 `part_id`）单独调用 `doc.keys`。

**字符集违规统一返回** `invalid_format`，`errors[]` 带 `path`、`expected`（正则）、`got`、`hint`（提示完整形态）；`*` 单独返回 `key_reserved`（hint 说明它是通配符，不是合法 key）。

#### 5.1.4 读写差异与 `allowMissingLeaf`

| 场景 | 行为 |
|---|---|
| 读：中间段不存在 | `not_found` |
| 读：最后一段不存在 | `not_found` |
| 写：最后一段是 map 的新 key（如 `textures.newKey`、`signal_targets.new_channel`） | `allowMissingLeaf: true`（写操作默认）时创建；`false` 时 `not_found` |
| 写：最后一段是 record 的未知字段 | 一律 `unknown_field`（字段白名单不可绕过） |
| 写：中间段不存在 | `not_found`（不自动建父级；`opts.createParents` 仅限 `textures`/`overwrite` 这类对象容器，由 `sideEffect: ensure_object` 触发） |

#### 5.1.5 测试向量（P1 必过）

| # | 输入 | 期望 |
|---|---|---|
| 1 | `['parts','hull','variants','default','sub_parts','sub_part.machine_max.main','mass']` | 命中 |
| 2 | `'/parts/hull/variants/default/sub_parts/sub_part.machine_max.main/mass'` | 命中 |
| 3 | `['parts','hull','variants','default','sub_parts','sub_part.machine_max.chassis','hit_boxes','底盘骨骼','id']`（模型元素名可为中文，其余 key 必须 ASCII） | 命中 |
| 4 | `['parts','a.b.c','variants','default','sub_parts','sub_part.machine_max.x','mass']`（零件 id 含点） | 命中（段数组） |
| 5 | `['parts','hull','variants','default','sub_parts','*','mass']` | `{ <spKey>: number }` |
| 6 | `['parts','hull','variants','default','sub_parts','chassis']`（非规范 key） | `not_found`（迁移后不可能存在；写入侧 `invalid_format`） |
| 7 | `['_uiState','activePartId']`（`_uiState` 在**配置根**，不在 part 下） | `unknown_field` |
| 8 | `['parts','hull','variants','default','sub_parts','sub_part.machine_max.x','connectors','connector.machine_max.c','signal_targets','door']`（写，末段新 key） | 命中（`allowMissingLeaf`） |
| 9 | 同 8 但父级 `connectors` 不存在 | `not_found` |
| 10 | `['parts','hull','variants','default','sub_parts','*','projected_area','*']`（数组层通配） | `invalid_format` |
| 11 | 写入 key `sub_part.machine_max.底盘` / `sub_part.machine_max.前 底盘` | `invalid_format`（非 ASCII / 空白） |
| 12 | `createPart` 的 `partId` 为 `底盘` 或 `Hull` | `invalid_format`（非 ASCII / 非小写） |
| 13 | `['parts','hull','element_markers']`（part 级内部字段，不可寻址） | `unknown_field` |
| 14 | `['parts','hull','variants','default','sub_parts','sub_part.machine_max.main','hydrodynamics','']`（空字符串 key 表示质心） | 命中；写入同路径也允许 |
| 15 | `[... 'hit_boxes','']`（空字符串不是合法骨骼名） | `invalid_format` |
| 16 | `['parts','hull','variants','default','sub_parts','sub_part.machine_max.main','subsystems','subsystem.machine_max.rack','belt_definition','pattern','0','ammo']`（对象字段 + 数组下标混用） | 命中；资源地址是值，不需要转义 `:` |
| 17 | `['parts','hull','variants','model','model']`（变体名恰好是 `model`） | 命中（不得被单变体简写判定吞掉） |

**`_uiState` / `element_markers` 的位置**：`_uiState` 是配置根字段（`config._uiState`），`element_markers` 是 part 字段（`part.element_markers`）。两者都只属于内部树，`projection.in/out` 都会剥离；路径解析必须在 record 字段白名单阶段返回 `unknown_field`，不能因为「名字像字段」而放行。

**空段规则**：只有当前节点是 `hydrodynamics` map 时，空字符串段才是合法 key；其它 map / record 层的空段一律 `invalid_format`。JSON Pointer 的尾部 `/` 表示空段（RFC 6901），与段数组的 `''` 等价。

**`hit_boxes` 双形 key**：对外是骨骼名、内存是 UUID；解析时先按 UUID 命中 `ports.bones.findByUuid`，再按骨骼名查 `Group.all`。两者都不中时，**只有读取允许**按原字符串命中（未解析的存量条目），写入需先建元素或显式给 UUID。

**整表写入**：`set_node(path=[...,'hit_boxes'], value={骨骼名: {...}})` 不再绕过 key 解析：`doc.write` 会把整张表的骨骼名 key 归一化为 UUID；无法解析的名字返回 `not_found`，不写半截。存量工程由 `loadConfig` → `projection.repairHitBoxKeys` 原位修复（幂等）；修复不到的条目由 `collectIssues` 以 `hit_box_key_not_uuid` 报错，避免出现「`read_node` 有 10 条 unresolved、`validate` 却是绿的」。

### 5.2 字段规格（`field_specs.generated.js`）

**来源**：`scripts/gen-field-specs.js` 读取 builtin schema，输出紧凑 manifest。Codec **不参与**生成（避免 §0 第 2 条的泄漏）。

#### 5.2.1 规格类型模型

v2 只有 `type: 'number'` + `items/minItems/maxItems`，表达不了 `textures`、`overwrite`、`projected_area`、`end_bones` 等。v3 扩为：

```js
{
  kind: 'sub_part', key: 'mass',
  type: 'number',            // number | integer | string | boolean | array | object | tuple | any
  integer: false,
  nullable: false,           // 是否允许 null（仅 schema nullable 或 upstream Optional 无默认值字段，如 overwrite / seat.allow_use_items；required 字段禁止）
  minimum: 0, maximum: null,
  exclusiveMinimum: null, exclusiveMaximum: null, // 开区间；等号也算越界（variant.scale 的 > 0）
  enum: null,                // string 枚举
  oneOf: null,               // [{type,...}, ...]，如 textures: string | object
  properties: null,          // object 的字段表（overwrite）
  additionalProperties: null,// object 的值规格；false 表示封闭
  items: null,               // array 的元素规格
  minItems: null, maxItems: null,
  minProperties: null,       // required map 的最小条目数（如 sub_part.hit_boxes = 1）
  tuple: null,               // tuple 的逐位规格，如 projected_area: [number, number, number]
  references: null,          // 'bone' | 'locator' | 'subsystem' | 'connector' | 'signal' | 'resource'
  required: false,           // 完整性用；写入/导入不阻断，导出闸门阻断
  sideEffect: null,          // 见下表
}
```

关键字段的生成结果：

| 字段 | 规格 |
|---|---|
| `variant.textures` | `oneOf: [{type:'string', references:'resource'}, {type:'object', minProperties:1, additionalProperties:{type:'string', references:'resource'}}]` |
| `variant.model` / `animations` / `controllers` | `type:'string', references:'resource'`（schema 的 `$ref` 是 `resource_location` = 纯 string；它自己的 example 写成 map，属 examples bug，Codec 也只接受 string） |
| `variant.scale` | `type:'number', exclusiveMinimum: 0`（schema 的 `default` 不进规格；缺省语义由模组运行时与 `config.scale` 承担） |
| `hit_box.overwrite` | `type:'object', properties: {physics 7 / armor 12 / sounds 2}, additionalProperties: false` |
| `connector.overwrite` | `type:'object', properties: {12 个}, additionalProperties: false` |
| `sub_part.projected_area` | `type:'tuple', tuple:[number,number,number], minItems:3, maxItems:3` |
| `sub_part.end_bones` | `type:'array', items:{type:'string', references:'bone'}` |
| `subsystem.seat.dismount_locators` | `type:'array', items:{type:'string', references:'locator'}` |
| `subsystem.*.signal_targets` | `type:'object', additionalProperties:{type:'array', items:{type:'string', references:'signal'}}` |
| `subsystem.*.power_output` | `type:'string', references:'signal'` |
| `hit_boxes` / `interact_boxes` / `connectors` / `subsystems` | 容器由 `address` 处理，不生成字段规格 |

> 最新上游把多处 `$ref` 改成 `allOf: [ { "$ref": ... } ]`（material / direction / variant / projected_area / 各 signal 输出等）。生成器必须先展开 `allOf` 分支，再合并 `default` / `description` 等兄弟键；否则兄弟键会被转成 `type:'any'`，把 `projected_area` 的 tuple、`material` 的 `references:'resource'` 覆盖掉。P1 已修 `mergeAllOf`：当 `extra.type === 'any'` 且 base 有具体类型时保留 base 类型。

`setField` 的值校验顺序：`nullable` 短路 → `oneOf` 逐个尝试 → `type` 基础校验 → `enum` / `minimum` / `maximum` / `exclusiveMinimum` / `exclusiveMaximum` → `tuple` 长度 → `items` 递归 → `properties` / `additionalProperties` 递归。任一失败返回 `errors[]`（可多条），不写入。

> **本轮上游把 `connector.overwrite` 从 11 项补到 12 项**：新增 `impact_absorption_destroyed`，并给 `impact_absorption` 加 `maximum: 1`；`power_target` 仍只在 connector 顶层，不在 overwrite 规格里。P1 按 schema 的 12 项校验；Java `OverwriteAttr` 的 `power_target` 是已知 schema 外字段，不在 `field_specs` 里放宽。

#### 5.2.1.1 生成物接口（P0 已落地）

`src/doc/field_specs.generated.js` 由 `node scripts/gen-field-specs.js` 生成，`require` 后得到四个导出：

```js
const { PROVENANCE, SPECS, CONTAINERS, SIDE_EFFECTS } = require('./field_specs.generated.js');

PROVENANCE = {
  generator, generator_version, source_locale, source_root,
  source_revision: '9ff7d59c',
  source_files: 88, source_sha256, generated_from,
};

SPECS = {
  part:        { fields: { icon: {...}, ... }, required: [] },
  variant:     { fields: { tags: {...}, model: {...}, ... }, required: ['model'] },
  sub_part:    { fields: {...}, required: [] },
  hit_box:     { fields: {...}, required: ['type'] },
  interact_box:{ fields: {...}, required: ['bone', 'signal_targets'] },
  connector:   { fields: {...}, required: ['locator', 'definition'] },
  subsystem: {
    'machine_max:basic': { fields: {...}, required: ['type', 'definition'], schema: '...' },
    // …共 26 种
  },
};

CONTAINERS = { part: ['variants'], variant: ['sub_parts'], sub_part: ['hit_boxes', ...] };
SIDE_EFFECTS = { 'sub_part.start_bone': 'migrate_sub_part_marker', ... };
```

约定：

- `SPECS.<kind>.fields` 只含标量 / map / 数组字段；`CONTAINERS` 里的容器不生成规格，由 `doc/address` 处理。
- 每个字段的 `required: true` 与 `SPECS.<kind>.required` 同时存在；后者只保留真实字段（容器字段由 `CONTAINERS` 表示）。上游本轮已把 `variant.required` 的 `models` 修正为 `model`，生成器不再需要别名归一化。
- `SPECS.subsystem` 的 key 是完整 type id（`machine_max:engine`），不是短名；生成器从 `subsystem_dynamic_attr.schema.json` 的 `type.enum` + `if/then` 展开，并显式补齐无分支的 `machine_max:basic`。
- `PROVENANCE.source_sha256` 是 88 个 en_us schema JSON 的路径 + 内容 hash；`--check` 同时比较生成文本，重复运行逐字节一致（不含时间戳）。
- 改 schema 或生成器后运行 `node scripts/gen-field-specs.js`；CI 用 `node scripts/gen-field-specs.js --check`。

#### 5.2.2 类型清单与 `schema_codec_allowlist` 的职责

- 普通 kind 的规格来自对应 schema；
- `subsystem` 按 `typeId` 分组，**只生成上游 26 种**（由 `subsystem_dynamic_attr.schema.json` 的 `if/then` + 各类型 schema 展开）；
- **D18 已完成**：5 个 WIP 类型从 `SubsystemDispatchCodec` 与 `subsystem_types.js` 删除（22→17）；不做兼容层（不换算字段），这些 type 的实例在导入与导出时一律 `unknown_type`，读盘则整条原样保留（§15.3）；
- **required 字段没有 nullable override**；只有上游 `Optional` 且无默认值的字段——`hit_box.overwrite` / `connector.overwrite` / `subsystem.allow_use_items`——在 `field_specs` 里标 `nullable: true`。`subsystem` 的 required 字段（`definition` / `power_output` / `connector` / 必填 `locator`）使用 `''` 占位，optional `locator` 使用 `.default('')`，都不标 nullable。

`schema_codec_allowlist.js` **不是一个笼统的「允许清单」**，它按测试类型分成五段：

```js
module.exports = {
  // 1) 类型集合缺口：Codec 缺、schema 有（D13 已补齐，现为空）
  missing_types: [],

  // 2) 类型集合多余：Codec 有、schema 没有（D18 的 5 个 WIP 已删除）
  extra_types: [],

  // 3) 字段集合缺口：Codec 缺字段
  // hit_box.module、launcher.fire_animation 与 weapon_controller 的 3 个 HUD layout
  // 与 seat 的 3 个安装级覆盖已补进 Codec；
  // 仅剩 part.type（const regular，省略即默认值，插件不把常量写进配置）。
  missing_fields: [
    { kind: 'part', field: 'type', owner: '上游 8a027167', why: '只编辑 regular 零件' },
  ],
  extra_fields:   [],   // 例：Codec 有、schema 没有的运行时字段（目前无）

  // 4) 同一字段的约束差异：字段存在，但类型/required/enum/结构不同
  constraint_diffs: [
    { kind: 'hit_box', field: 'type', schema: 'enum', codec: 'string', enforcedBy: 'field_specs.enum' },
    { kind: 'hit_box', field: 'overwrite', schema: 'object(physics/armor/sounds)', codec: 'any.nullable', enforcedBy: 'field_specs.object' },
    { kind: 'connector', field: 'overwrite', schema: 'object(11)', codec: 'any.nullable', enforcedBy: 'field_specs.object' },
    { kind: 'connector', field: 'definition', schema: 'required', codec: "default('')", enforcedBy: 'collectIssues' },
    { kind: 'sub_part', field: 'hit_boxes', schema: 'required+minProperties', codec: 'map', enforcedBy: 'collectIssues' },
    { kind: 'sub_part', field: 'hydrodynamics', schema: 'default {""}', codec: 'default {}', enforcedBy: 'decode_tolerance' },
    { kind: 'subsystem', field: 'locator', types: ['machine_max:light'], schema: 'required', codec: "default('')", enforcedBy: 'field_specs.completeness' },
  ],

  // 5) decode 比 schema 宽松、但 encode 不会产出非法 JSON 的字段
  decode_tolerance: [
    { kind: 'interact_box', field: 'signal_targets', why: 'missing → {}，encode 始终输出' },
    { kind: 'sub_part', field: 'hydrodynamics', why: 'missing → {}，导出省略等价默认值' },
  ],

  // 6) 全局例外：schema 的 additionalProperties:false 不由 Codec 执行
  unknown_fields: 'preserve',
};
```

测试规则：

1. **类型集合**：`SubsystemDispatchCodec` 的 key 集合 ∪ `missing_types` = schema 26 种 ∪ `extra_types`；`missing_types` / `extra_types` 均为空（D13 / D18 完成）。
2. **字段集合**：对 26 种类型逐类型比较 schema `properties`（去掉 `type`）与 Codec record 字段；差异只能来自 `missing_fields` / `extra_fields`。`constraint_diffs` **不能**用来掩盖字段缺失——字段不存在时，配置它只会得到 `unknown_field`。
3. **约束条目有效性**：每条 `constraint_diffs` / `decode_tolerance` 必须同时指向真实存在的 schema 字段与 Codec 字段；`missing_fields` 必须带 `owner`。D12 放行的 6 条真实缺口已全部补齐；当前仅保留 `part.type` 一条（插件只编辑 regular 零件，省略即 schema 默认值），其余留在 `missing_fields` 的条目视为**过期条目**，测试失败。D13 补齐后仍留在 `missing_types` 的条目、已删除类型仍留在 `extra_types` 的条目同样失败。
4. **encode 合规**：对 `decode_tolerance` 的字段，构造「缺失输入」，断言 `encode(decode(x))` 要么满足 schema，要么被 `canExport` 阻断；不能出现「既不满足 schema、闸门又放行」。
5. **`unknown_fields`** 是唯一允许的全局例外，不按字段登记；导出时由 Codec 剥离未知字段，`field_specs` 不把未知字段当错误。

> P1 实测补充：最新快照把 `hit_box` 的 `angle_effect` / `impact_modifiers` / `penetration_modifiers` / `damage_modifiers` / `unpen_power` 收进 `overwrite` 的 `physics` / `armor` / `sounds` 分组，顶层新增 `module`、保留 `condition`；`weapon_controller` 又新增 `first_hud_layout` / `third_hud_layout` / `scope_hud_layout`。这 6 个字段已补进 Codec / registry。`hit_box.overwrite` 的约束差异从 `object(16)` 改为 `object(physics/armor/sounds)`。`missing_fields` 现仅剩 `part.type`（上游 8a027167 的常量判别字段）。

#### 5.2.3 副作用表（唯一手写部分：8 个字段 / 6 条规则）

| kind.field | 副作用 id | 行为 |
|---|---|---|
| `sub_part.start_bone` | `migrate_sub_part_marker` | 标记迁到新骨骼 UUID，成功后重算 `auto_end_bones` |
| `interact_box.bone` | `rebind_interact_marker` | 重新解析 marker（**新增行为**，现状只 `markerVersion++`） |
| `connector.definition` | `sync_marker_config_ref` | 同步 marker 的 `config_ref`（统一为 key 后可能不再需要，见 §5.4） |
| `connector.locator` | `migrate_connector_marker` | 标记迁到新 Locator |
| `hit_box.overwrite` / `connector.overwrite` / `variant.textures` | `ensure_object` | 惰性建对象；`textures` 单键按简写处理 |
| `subsystem.type` | `rebuild_type_fields` | 重建类型专属字段，返回 `dropped_fields`（**新增行为**，现状无类型切换路径） |

> 修正 v1 两处错误：`end_bones` **不触发** `recalcAutoEndBones`（`auto_end_bones` 由标记推导）；`interact_box.bone` 的重绑是新增行为。

#### 5.2.4 写入期归一化

`setField` 默认 **strict**（`"12.5"` 报 `type_mismatch`，不做隐式转换）。UI 输入框在调用前自行 `parseFloat`（现有面板已如此），MCP 不 coerce。

#### 5.2.5 值校验：`validateValues` / `validateTree`

第三轮审阅指出：`field_specs` 只在 `setField` 里用，`import_*` 走 Codec 严格解码，`canExport` 只跑 `collectIssues`，于是枚举与结构值可以绕过。v3.1 把值校验抽成 `doc/validate.js` 的两个纯函数：

```js
// 单节点：给 setField / projection.in 用
validateValues(node, {
  kind,                 // 'part' | 'variant' | 'sub_part' | 'hit_box' | 'interact_box' | 'connector' | 'subsystem'
  typeId,               // subsystem 必填，用于选 field_specs
  path,                 // string[]，用于 errors[].path
  completeness: false,  // false：只查类型/枚举/范围/结构/key；true：额外查 required/minProperties
}) → { ok, errors: [{ path, code, expected, got, hint }] }

// 整棵树：给 canExport 用；path 仍是规范化段数组，由 canExport 的 toProblem 统一成 Problem
validateTree(config, { completeness: true }) → [{ path, code, expected, got, hint }]
```

**分工**：

| 调用方 | `completeness` | 目的 |
|---|---|---|
| `ops.setField` | `false` | 拒绝写入非法枚举/类型，但允许「先建后填」的 required 缺失 |
| `projection.in`（全部 `import_*`） | `false` | 同上；整件导入可省略 required 字段，由 `reset_fields` + 闸门提示 |
| `services/export.canExport` | `true` | 导出前把 required / `minProperties` / key 格式 / 枚举 / 范围一起扫一遍 |

**检查内容**（按顺序，任一项失败都进 `errors[]`，不短路）：

1. `nullable`：`null` 只对 schema nullable 或上游 `Optional` 无默认值字段（`overwrite`、`seat.allow_use_items`）放行；required 字符串收到 `null` 报 `type_mismatch`。`projection.in` 在 decode 前先把旧数据的 `null`/`"null"` 归一化为 `''`/`{}`，所以正常导入不会走到这条错误；
2. `oneOf`：逐个尝试，全失败报 `type_mismatch`，`expected` 列出分支；
3. `type` 基础校验：`string` / `number` / `integer` / `boolean` / `array` / `object` / `tuple` / `any`；
4. `enum`：`hit_box.type`、`sub_part.block_collision`、`projectile.type` 等；报 `invalid_enum`，`expected` 给完整枚举；
5. `minimum` / `maximum` / `exclusiveMinimum` / `exclusiveMaximum`：`thickness`、`mass`、`belt_definition.length` 等；开区间按「等号也算越界」执行（`variant.scale` 的 `exclusiveMinimum: 0` 因此拒绝 0）；报 `out_of_range`；
6. `tuple` / `items` / `minItems` / `maxItems`：`projected_area`、`end_bones`、`dismount_locators`；
7. `properties` / `additionalProperties`：`overwrite`（`hit_box` 的 physics/armor/sounds 分组、`connector` 11 字段、`additionalProperties:false`）；
8. `completeness:true` 时：`required` 缺失（`isMissingValue`）报 `missing_required`；`minProperties` 不足报 `missing_required`；
9. 递归子节点：`hit_boxes` / `interact_boxes` / `connectors` / `subsystems` 按各自 kind 继续走 1–8。

`validateTree` 在遍历前先按 §5.3.1 第 2 步的 `stripInternal` 同一张表跳过内部字段（`element_markers`、`_uuid`、`_marker_uuid`、`_unresolved_bones`、`auto_end_bones`）。

**key 校验与值校验分开**：`validateKeys` 只负责 §5.1.3 的 key 字符集/形态，返回 `invalid_format` / `key_reserved`；`validateValues` 不重复查 key。`projection.in` 先 `validateKeys`（第 3 步）再 `decode`（第 4 步）再 `validateValues`（第 5 步），顺序不能反：key 非法时应在 decode 之前就拒绝，避免把非法 key 带进错误信息或 Vue 响应式对象。

**为什么不让 Codec 直接做枚举**：Codec 的 `decode` 也用于 `loadConfig`。若把 `hit_box.type` 这类枚举字段改成 `Codec.ENUM`，存量工程里一个历史非法值就会让整个工程在加载阶段抛错，用户连修复界面都进不去。v3.1 的选择是：**Codec 只保证结构可解，值合法性由 `validateValues` 在写入/导入/导出三处报告**；`loadConfig` 仍用宽松 Codec 打开工程，打开后用 `collectIssues` + 面板提示引导修复。`interact_box.condition` 在 `8e9a5263` 之后不再是枚举（改成 MoLang 表达式），插件不执行 MoLang，因此只能靠 `collectIssues` 认出旧枚举字面量并提示改写（§4.3）。

**错误码**：新增 `out_of_range`（数值越界）；沿用 `type_mismatch` / `invalid_enum` / `invalid_format` / `missing_required` / `key_reserved`。`errors[]` 的 `path` 一律是规范化段数组；`canExport` 产出的 `Problem` 用 `path: { scope, partId, variantName, subPartKey, itemKey, field? }` 供面板定位与去重（`field` 见 §4.3）。

### 5.3 投影（`doc/projection.js`）

内部树与对外定义不是同一形状：

| 差异 | 对外定义 | 内部树 |
|---|---|---|
| `hit_boxes` key | 骨骼名 | UUID（找不到 Group 时**保留原字符串**，见 `part_generator._resolveUUIDKeys`） |
| `interact_boxes[*]._uuid` / `connectors[*]._marker_uuid` | 无 | 有 |
| `variants` | 仅当唯一 key 恰为 `default` 时才是单对象简写 | map |
| `sub_parts` | 单对象简写**没有 key**（schema 规定落到 `sub_part.machine_max.main`） | map，key 必须是规范 key |
| 默认值字段 | 可省略 | 全量（decode 补齐） |
| `auto_end_bones` / `_unresolved_bones` / `element_markers` / `_uuid` / `_marker_uuid` | 无 | 有 |
| `textures` | `string` 或 map | map（`{default: string}`） |

#### 5.3.1 `projection.in(definition, ctx)` — 顺序不可乱

`ctx = { kind, mode, oldKey?, namespace, partId, variantName, parentPath, existing }`；返回 `{ node, reset_fields, unresolved, markerPlan, markerCleanup }`，**不写全局对象**。`oldKey` 只在 `mode:'rename'` 出现，分别是旧 `partId` / 旧 `variantName` / 旧子零件 key。

1. **形状归一化**（`normalizeShorthand`）
   - `variant.textures`: `string` → `{ default: string }`；
   - `variants`: **仅当 `typeof variants.model === 'string'`** 时才视为单变体，包成 `{ default: v }`。不能只判「对象自身含 `model` 字段」——变体名 `model` 是合法的，此时 `variants.model` 的值是对象（一个 `VariantConfig`），必须保持 map；
   - `sub_parts`: 单子零件简写**没有 key**，判定不能只看「含 `hit_boxes` / `mass` / `start_bone` 字段」——subpart 名恰好叫 `mass` / `hit_boxes` 时也是合法 map key。判据改为**看值形状**：`hit_boxes` 是对象且其条目形如 `{type: ...}`（不是嵌套的 `{hit_boxes: ...}`），或 `mass` 是 number、`start_bone` 是 string；满足则包成 `{ 'sub_part.' + ns + '.main': sp }`，**不是 `default`**；
   - `hit_boxes` / `interact_boxes` / `connectors` / `subsystems` **不做简写归一化**（key 就是身份）。
1.5. **归一化未配置占位**（`normalizeUnset`，必须早于 decode）
   - required 字符串（`definition`、`power_output`、`connector`、`launcher|joint.locator`）：显式 `null` / `"null"` → `''`；**缺失不补**，留给 `.field()` 报 `missing_required`（`read_node` 总会带字段，所以 round-trip 不受影响）；
   - required map（`interact_box.signal_targets`、`control_outputs`、`power_outputs`）：显式 `null` → `{}`；缺失由 `.default({})` 补（解码宽容）；
   - optional 字段（`seat/camera/light/sight.locator` 等带默认值的）：`null` → 删除，让 `.default(...)` 生效；
   - 归一化只发生在 `projection.in`，不写回调用方对象；`reset_fields` 按“归一化后实际提供的字段”计算，显式 `null` 视为提供。
2. **剥内部字段**（`stripInternal`）
   - part: `element_markers`、`_unresolved_bones`；
   - sub_part: `auto_end_bones`；
   - interact_box: `_uuid`；
   - connector: `_marker_uuid`；
   - 所有层级：`_uiState`（不属于任何导出节点）。
3. **校验 key**（`validateKeys`，递归，覆盖全部 map 层）
   - `parts` / `variants` / `sub_parts`：按 §5.1.3 的 partId / variant / 子零件规则；`sub_parts` 的 `<ns>` 段只校验字符集，不要求等于 `ctx.namespace`；
   - 翻译键 map（`interact_boxes` / `connectors` / `subsystems`）：名称段 ASCII；字符集违规 → `invalid_format`；前缀命名空间不做限定（跨包引用合法），不再产生 `non_canonical_key`；
   - `textures` / `signal_targets` / `signal_translations` / `power_outputs`：`^[A-Za-z0-9_.-]+$`、1–128、不以 `.` 开头/结尾；
   - `ammo_discovery_targets` / `camera_discovery_targets`：服务频道名 / 视点发现频道名，与 `signal_targets` 同规则；
   - `hit_boxes`：非空、不含 `*`，其余字符（中文 / `:` / `/` / `~`）原样允许；
   - `hydrodynamics`：**允许 `""`**、不含 `*`，其余同上；
   - 一次返回全部违规 key（`errors[]`），不写半截。
4. **严格解码**（`decodeStrict`）
   - 用 `doc/shapes.js` 的 `PartShape` / `VariantShape` 显式 `Codec.map` 组合（`VariantShape.sub_parts = Codec.map(Codec.STRING, SubPartCodec)`）；
   - **不使用 `either`**：`either.decode` 用「key 里有没有 `.` 或 `:`」猜简写（[Codec.js:561-586](../src/codec/Codec.js)），`{chassis:{…}}` 会被 `SubPartCodec` 全默认解码吞成 `{default:{…,chassis:{…}}}`；`Codec.either` 仅保留给导出/旧加载路径；
   - Codec 抛出的类型错误在此捕获，映射为 `errors[]` 的 `type_mismatch` / `not_found`，带回当前 `path`；
   - `reset_fields`：`existing` 中存在、但本次输入（归一化后）没有的**顶层字段**；结构动作的 `reset_fields` 为空。它**不是递归 diff**：`import_part` 省略 `variants.default.tags`、`import_sub_part` 省略 `hit_boxes` 时，不会列出嵌套路径（见 docs/12 §5.3）。
5. **校验值**（`validateValues`，§5.2.5）
   - `completeness:false`：只查枚举 / 范围 / 结构 / 数组长度；`''` / `{}` 是合法占位（required 缺失由导出闸门负责）；`null` 只对 `overwrite` 这类 upstream `Optional` 字段放行；
   - 发生在 decode 之后，因此看到的是补齐默认值后的节点；失败返回 `invalid_enum` / `type_mismatch` / `out_of_range`，带 `path` 与 `expected/got`；
   - 覆盖 `import_part` / `import_variant` / `import_sub_part` / `import_subsystem` 的全部路径：`hit_box.type:"banana"`、`belt_definition.length:0` 在这里被拒；`interact_box.condition` 自 `8e9a5263` 起是 MoLang 表达式，插件不执行它，只在 `collectIssues` 里认旧枚举字面量。
6. **解析 `hit_boxes` key**（`resolveHitBoxKeys`）
   - key 已是 UUID 且命中 → 保留；
   - key 是骨骼名 → 命中则换成 UUID，未命中则保留骨骼名并记 `unresolved_bone`（`field: 'hit_box_key'`）。
7. **解析元素引用**（`resolveElementRefs`）
   - `interact_boxes[*].bone` 命中 Group → 写 `_uuid`；未命中 → 不写 `_uuid`，记 `unresolved_bone`；
   - `connectors[*].locator` 命中 Locator → 写 `_marker_uuid`；未命中 → 记 `unresolved_bone`。
8. **校验配置引用**（`resolveConfigRefs`，§4.5）
   - **作用域分三档**：
     - `signal_targets` 系列（`signal_targets` / `control_outputs` / `speed_outputs` / `gear_outputs` / `clutch_outputs` / `ammo_discovery_targets` / `camera_discovery_targets` 等信号表）→ **整个 Part**：同变体**任一子零件**里的子系统或连接点都算命中，`local` / `global` 放行。依据是上游 `ISignalSender#setTargetFromNames` 建首跳表时一趟遍历 `subParts`，跨子零件的具名目标因此可达（`m1a2_turret` 的 `main` 指 `subsystem.m1a2_sep.antimateriel_launcher` 就是这种写法）。
     - `hit_boxes[*].subsystem` → **整个 Part**：命中箱的几何属于自身子零件，关联的子系统可以安装在同变体任一子零件上；按引用类别**只接子系统**，同变体的连接点或交互区不算命中，`local` / `global` 的存量放行不变。跨变体、跨零件或缺失的引用是断裂的 `unresolved_config_ref`。
     - `power_output`、`power_outputs` 的 key、`connectors[*].power_target`、`subsystems[*].connector` → **同一子零件**，且按引用类别限定目标种类：功率引用接子系统或连接点、`subsystems[*].connector` 只接连接点；交互区哪一条都不算命中。上游这些路径用 `findOwnSubsystem` / `connectors.get`（`MechPowerPort` / `TransmissionSubsystem`）按 `(子零件, 名字)` 定位。
   - **交互区不是合法接收者**：`InteractBox` 只实现 `ISignalSender`（只发不收），信号目标写成 `interact.*` 时上游记 ERROR 并丢弃这一跳。`resolveConfigRefs` 把这类命中放进 `invalid`，`collectIssues` 报 warning `interact_box_as_signal_target`（不阻断导出，也不让导入整件失败）。
   - `null` / `''`（未配置占位）**跳过**，不当作「指向空目标」；否则新建子系统会被自己的 placeholder 判成断裂引用；
   - 未命中 → `unresolved_config_ref`（error，整体拒绝）；只有 `local`/`global` 是例外，`part`/`subpart`/`vehicle` 按普通未知目标处理（不存在、不告警、不迁移）。整件投影（`projection.in`）从 `ctx.siblingSubParts` 取同变体的兄弟子零件；`doc.apply` / `ops.shared.applyProjection` / `ops.addInstance` 已自动填好，缺失时退回「只有本次节点」（跨子零件目标会被判断裂）。
9. **生成标记计划与清理计划**（`markerPlan` / `markerCleanup`，都不执行）
   - `markerPlan` 每项：`{ partId, variantName, type, uuid, config_ref }`
     - `sub_part`：`start_bone` 命中 → `{type:'sub_part', uuid, config_ref: key}`；
     - `hit_box`：每个命中骨骼 → `{type:'hit_box', uuid, config_ref: 所属子零件 key}`；
     - `interact_box` / `connector` 同理（`config_ref` 为条目 key）；
     - 按 `(variantName, uuid)` 去重；同一 UUID 落在多个类型是数据异常，按 `sub_part > interact_box > connector > hit_box` 保留一条并记 warning `marker_conflict`，不静默覆盖。
   - `markerCleanup` 只在目标已存在时生成（`mode:'create'` 无旧状态）：
     - `importPart` → `{ scope:'part', partId: oldKey || partId }`（清该零件所有变体）；
     - `importVariant` → `{ scope:'variant', partId, variantName: oldKey || variantName }`；
     - `importSubPart` → `{ scope:'sub_part', partId, variantName, subPartKey: oldKey || 目标 key, config_refs:[oldKey || 目标 key, ...旧 interact_boxes key, ...旧 connectors key], uuids:[...旧 hit_boxes 的 UUID key, ...旧 interact_boxes[*]._uuid, ...旧 connectors[*]._marker_uuid] }`；`config_refs` / `uuids` 都从 `ctx.existing` 计算。`config_refs` 覆盖子零件 / 碰撞箱（两者的 `config_ref` 都是 `subPartKey`）与旧交互区 / 连接点；`uuids` 兜住旧 marker 的 `config_ref` 还是 `definition`（迁移未完成）或为 `null` 的情况。
     - `importSubsystem` → `null`（子系统没有 marker）。
   - `markerCleanup` 是**策略**，不是已删除的 UUID 列表；`ops` 用 `ports.markers.clearScope` 落地：`part` / `variant` 清整个标记字典，`sub_part` 按 `uuid ∈ uuids` **或** `config_ref ∈ config_refs` 删除。`clearScope` 只删 marker 条目，**不**调用 `clearMarker` 的下游配置清理——旧子树马上由整件写入替换，提前删配置只会制造中间态。
   - `mode:'rename'` 时，`markerCleanup` 的定位键用 `ctx.oldKey`（旧 partId / 旧 variantName / 旧子零件 key），`markerPlan` 用新 key；`ops` 在调用 `projection.in` 前填好 `oldKey`，不能让 projection 从新 key 反推旧位置。
10. **返回** `{ node, reset_fields, unresolved: { config_refs: [], bones: [] }, markerPlan, markerCleanup }`。

**整件写入的执行顺序（`ops.import*`，同一笔 `runConfigEdit`）**：

```
1. clearScope(markerCleanup)      // 旧 marker 先消失，避免与计划新增的并存
2. 替换 / 改名目标节点            // 配置树写入
3. set(markerPlan)                // 新增 marker；元素已不在时跳过并记 warning
4. recalc auto_end_bones          // 只在涉及 sub_part 时
```

顺序不能反：先写节点再清理时，`config_refs` 已随旧子树消失，无法判断哪些 marker 属于旧条目；先 set 再 clear 会把刚生成的 marker 一起删掉。`markerPlan` 里的 UUID 必须仍能命中元素，否则 `set` 跳过该条，不阻塞整件写入。


**关于 `part_id`**：`PartCodec` 没有 `id` 字段（[part_codec.js:37](../src/codec/codecs/part_codec.js)），`importPart` 的 `part_id` 只作为 `parts` 的 map key / 文件名，**不注入到节点里**。审阅中「注入 part_id」的步骤取消；若输入带了 `id`，按未知字段原样保留（宽松 decode），导出时由 schema 剥离。

#### 5.3.2 `projection.out(node, ctx, opts)` — 两种模式

`opts.for = 'read' | 'export'`（默认 `read`）。

1. **深拷贝**，不修改内部树；
2. **剥内部字段**：与 `in` 第 2 步同一张表；
3. **`hit_boxes` key 反转**：key 命中元素 UUID → `ports.bones.findNameByUuid` 换成骨骼名；key 本身是骨骼名或未命中 → 原样保留（未命中记 `unresolved_bone`）；
4. **去内部键**：`interact_boxes[*]._uuid`、`connectors[*]._marker_uuid`；
5. **简写策略**：`variants` 在 `read` 模式下**保持 map**（保证 round-trip 的 key 不丢）；`export` 模式交给 `Codec.either.encode`（唯一 key 为 `default` 时才折叠）。`sub_parts` **永不折叠**（schema 的简写没有 key，折叠会丢 `sub_part.<ns>.*` 身份；单条目 map 同样合法）；
6. **默认值**：`read` 模式保留全量字段（decode 已补齐），使 `in(out(x))` 的 `reset_fields` 为空；`export` 模式走 `Codec.encode`（省略默认值、剥离 schema 外字段）；
7. 返回 `{ definition, unresolved }`。

**round-trip 保证**（对应 §11 测试）：

```
in(out(node, 'read'), { existing: node }) ≡ node   （结构等价，reset_fields 为空）
```

含 `hit_boxes`（UUID↔骨骼名）、单变体/单子零件、未解析骨骼、`definition:''`、`power_output:''`、`connector:''`、`locator:''`、`signal_targets:{}`、`power_outputs:{}`、交付规格（`belt_definition.pattern` 非空）的节点都必须成立。`out('read')` 保留 `''` 与空 map 的形状；`in` 的 `validateValues(completeness:false)` 允许这些占位，因此 `reset_fields` 为空；导出时 `out('export')` 对 required 字段输出 `""` / `{}`（键仍在），再由 `canExport` 阻断。

#### 5.3.3 单子零件简写的落点（v3 修正）

`Codec.either` 的 wrap key 固定是 `default`（[Codec.js:530](../src/codec/Codec.js)）。对 `variants` 这是对的；对 `sub_parts` 不对——schema 规定单子零件用 `sub_part.machine_max.main`。因此：

- `in` 显式把单对象写成 `{ 'sub_part.<ns>.main': sp }`；
- 旧数据若因 `either` 解出 `{ default: sp }`，`loadConfig` 迁移为 `sub_part.<ns>.main`（§15）；
- `out` 不输出单对象简写，避免「文件形态正确、内存 key 丢失」的来回漂移。

#### 5.3.4 存量数据（`loadConfig` 一次性修复，见 §15）

- 非规范 `sub_parts` key → **改写为规范 key**（唯一性冲突加后缀），同步更新 `element_markers` 的 `sub_part` / `hit_box` `config_ref`；
- 单变体 / 单子零件简写、缺失 `hit_boxes` 容器 → 归一化为 map；
- `definition: null` / `power_output: null` / `connector: null` / `locator: null` → **归一化为 `''`**（required 字段）；`seat/camera` 等 optional `locator: null` → 删除，让默认值生效；
- `definition: "null"`（字符串）→ `''`；`interact_box.signal_targets` 缺失 → 补 `{}`；
- `connector` marker 的 `config_ref` 存着 definition → 按 §15.2.1 的定序匹配统一为连接点 key；无法唯一匹配时保留 `legacy_config_ref`、`config_ref:null` 并记 warning；
- `_uuid` / `_marker_uuid` 缺失或指向不存在元素 → 按骨骼名 / Locator 名重建；
- 悬空 marker → `cleanGhostMarkers`（已有）；
- 孤儿子零件（无标记）→ 不再在渲染期删除；`loadConfig` 报告 + 面板「创建配置」按钮。

### 5.4 引用矩阵

**target 一律是「完整配置 key」**（`subsystem.<ns>.<name>` / `connector.<ns>.<name>` / `interact.<ns>.<name>` / `sub_part.<ns>.<name>`），不是短名。依据：map key 由文件原样进入模组（`Codec.unboundedMap(Codec.STRING, …)`），而模组的信号解析是 `subSystems.containsKey(targetName)` 的**精确匹配**（[ISignalSender.java:220](../../Machine-Max/src/main/java/io/github/sweetzonzi/machine_max/common/mech/signal/ISignalSender.java)）。

| # | 位置 | 目标 | 删除时 | 重命名时 |
|---|---|---|---|---|
| 1 | `marker.config_ref`（`sub_part`） | 子零件 key | 删标记 | 改写 |
| 2 | `marker.config_ref`（`hit_box`） | 所属子零件 key | 删标记 | 改写（**现状缺失，见下**） |
| 3 | `marker.config_ref`（`interact_box`） | 交互区 key | 删标记 | 改写 |
| 4 | `marker.config_ref`（`connector`） | 连接点 key | 删标记 | 改写（先统一语义，见下） |
| 5 | `subsystems[*].signal_targets[*][]` | 子系统 / 连接点完整 key（或 `local`/`global`） | 移除该项 | 改写 |
| 6 | `connectors[*].signal_targets[*][]` | 同上 | 移除该项 | 改写 |
| 7 | `interact_boxes[*].signal_targets[*][]` | 同上 | 移除该项 | 改写 |
| 8 | `connectors[*].power_target` | 子系统 / 连接点完整 key | 置空 | 改写 |
| 9 | `subsystems[*].power_output` | 子系统 / 连接点完整 key | 置空 | 改写（**新增行**） |
| 10 | `hit_boxes[*].subsystem` | 子系统 key | 置空 | 改写 |
| 11 | `subsystems[*].connector` / `.dismount_locators[]` / `.locator` | 连接点 key / Locator 名 | 置空 / 移除 | 改写 |
| 12 | `start_bone` / `end_bones[]` / `mass_center` / `interact_box.bone` / `connector.locator` / `hit_boxes` key | 骨骼 / Locator 名 | 置空 / 移除（骨骼消失时由 `cleanGhostMarkers` 兜底） | 改写 |
| 13 | `subsystems[*].power_outputs` 的 **key**（值只是减速比） | 子系统 / 连接点完整 key | 移除该项 | 改写 key（保留数值） |

**信号目标的解析域是整个 Part**（第 5-7 行）：上游 `ISignalSender#setTargetFromNames` 建首跳表时一趟遍历 `subParts`，把全部子零件的子系统与连接点聚合成一张名字表，所以跨子零件的具名目标可达，名字在变体内唯一。三处落点同口径：`refs.resolveConfigRefs`（导出闸门 / Problems）、`projection.in` 的 `ctx.siblingSubParts`（导入 / `doc.apply`）、`utils/signal_target_options.buildSignalTargetOptions`（面板候选，跨子零件候选的 label 追加 ` · <子零件短名>`）。功率引用另有更窄的一档：`power_output` / `power_outputs` 的候选来自 `buildPowerTargetOptions`（只含当前子零件，且没有 `local` / `global`）。

**碰撞箱子系统关联也在整个 Part 内解析**（第 10 行）：上游 `HitBoxAttr#validate` 按变体全部子零件的安装表检查 `hit_boxes[*].subsystem`，命中箱几何仍留在自身子零件，跨子零件、跨变体或缺失引用由装载期拒绝。插件三处落点与信号目标同口径：`refs.resolveConfigRefs`（只查同一变体的 `partTargets.subsystem`，连接点不是合法目标）、`projection.collectDanglingConfigRefs`（`ctx.siblingSubParts` 提供同变体全部子零件）、`utils/signal_target_options.buildHitBoxSubsystemOptions`（面板候选只列整个变体的子系统，跨子零件候选的 label 追加 ` · <子零件短名>`，并带 `type` 让模块名补全按关联实例的类型取值）。`_collectModuleIssue` 同样按整个变体的安装表找关联实例。清理与重命名按作用域落点：删除 / 改名子系统只改写**同一零件同一变体**内指向它的碰撞箱（跨子零件一并更新），其他变体或零件里的同名引用保持原样；功率引用、子系统连接点与 markers 仍按各自所属的变体 / 子零件限定。

交互区不是合法接收者：`InteractBox` 只实现 `ISignalSender`，上游 `getReceiversFromNames` 命中交互区时记 ERROR 并丢弃这一跳。所以目标下拉不再提供交互区，`collectIssues` 用 warning `interact_box_as_signal_target` 提示存量写法；删除/重命名仍然清理指向它的信号目标（存量数据照旧可修）。功率引用、子系统连接点与 `power_outputs` 的 key（第 8-9、11、13 行）只在所属子零件内解析。

**视点发现表（`camera_discovery_targets`）是信号表里最窄的一档**：它同样是 Part 域的名字表（上游 `AbstractSubsystem#resolveViewpoints` 走 `resolveTargets`，与信号目标同一套首跳表），但只认 `machine_max:camera` / `machine_max:sight` 类型的终端，且 `local` / `global` 与连接点两条线路还要过接收侧自己的 `discovery_inputs` 频道。三种写法会静默失效（只表现为"少一个视角"，没有日志），`collectIssues` 各报一条 warning：频道写成 `camera_sight`（视点未声明时的默认值，等于全车所有视点）、具名目标不是视点类型、广播频道没有任何视点声明。上游 `content-check.gradle` 第 16 节按同一口径检查内容包。

**第 13 行是第三轮补漏**：`transmission.power_outputs` 是 `{ 目标 key: 减速比 }`，目标写在 **key** 上。现有引用清理只处理 `power_output`（字符串），会留下指向已删除节点的 key。`refs.cleanDangling` / `renameRefs` 必须把 `power_outputs` 的 key 当作引用；`collectIssues` 的 `DANGLING_SIGNAL_TARGET` 也要覆盖它。`projectile_types` 的 key 是资源地址，不是节点引用，不在此列。

**第 2 行是现成 bug（P2 已修）**：`markHitBox` 写入的 `config_ref` 是**所属子零件 key**（[element.js](../src/ops/element.js)、[bone_resolver.js:125](../src/import/bone_resolver.js)），旧 `renameSubPart` 只改 `type === 'sub_part'` 的 marker（[App.vue.js:1257](../src/ui/App.vue.js)）。现在 `ops.renameSubPart` 走 `refs.renameRefs`，同时处理 `sub_part` 与 `hit_box` 两类 marker；测试覆盖「子零件改名 → 碰撞箱标记仍归属正确」。

**第 9 行是现成缺失**：`power_output` 是 `subsystem_types.js` 的动态字段、`required: true`、编辑器 `power_target`，Codec 里是 `Codec.STRING.field()`（[subsystem_codec.js:20](../src/codec/codecs/subsystem_codec.js)），v3.1 保持 `.field()`，内部未配置改为 `''`。删除/重命名目标子系统时必须清理/改写，否则模组侧解析失败。

**第 4 行语义统一**：`connector` marker 的 `config_ref` 现在写的是 `definition` 值（[App.vue.js:1475](../src/ui/App.vue.js)），而 `sub_part`/`interact_box`/`hit_box` 写的是 key。统一为「marker → 被标记配置条目的 key」，`definition` 单独存于配置条目；迁移见 §15。

**哨兵值（只有两个）**：

| 值 | 含义 | 处置 |
|---|---|---|
| `local` | 当前 Part（`Part.getSignalAddress()`） | 保留，永不删除 |
| `global` | 装配体总线（`SubsystemController.getSignalAddress()`） | 保留，永不删除 |

`part` / `subpart` / `vehicle` **不是哨兵**（D19）：它们按普通未知目标处理，写入/导入返回 `unresolved_config_ref`，不告警、不迁移。数据里若还留着这三个值，就当作错误目标，由用户改成 `local` / `global` 或真实节点 key。

> 依据：模组只解析 `local` / `global`（`ISignalSender.getReceiversFromNames`），`subpart` / `vehicle` 只出现在 `VariantAttr.RESERVED_SIGNAL_NAMES` 里作为**禁用名**。**已完成（D19）**：`subsystem_types.js` 的默认目标、`buildSignalTargetOptions`、`App.vue.js` 兜底、`signal_graph` 特殊节点、`services/validate.js` / `naming.js` 的 `RESERVED_SIGNAL_NAMES` 全部切换为 `local`/`global`。`buildSignalTargetOptions` 早期曾把交互区也放进候选，D34 起移除（交互区只发不收）。

**不计入引用**：`signal_translations` 是「频道名 → 频道名」映射，与配置节点无关（v1 误列）；`definition` 是资源位置（内容包定义 id），由 `collectIssues` 的 `DEFINITION_REF_MISSING` 管，不做删除清理；`overwrite.required_tags` / `allowed_subsystems` 等是标签或定义 id 的列表，不是节点 key——`refs.eachSignalMap` 按形状识别信号表（对象且每个值都是数组）时用 `NON_SIGNAL_FIELDS` 排除 `overwrite` / `textures` / `power_outputs` / `dismount_locators` 等结构字段，否则 `machine_max:hull` 这类标签会被当成引用，删除/重命名同名条目时被顺手改掉。

`refs` 的 API 分成两组，避免「骨骼未解析」与「配置引用」混在一起：

```js
refs.resolveBones(kind, node, ports)     // → { resolved: [...], unresolved: [{bone, field, subPartKey, key}] }
refs.resolveConfigRefs(config, scope)    // → { resolved: [...], dangling: [{path, target, kind}], invalid: [{path, target, kind, reason}] }
refs.partTargetsOf(subParts)             // → { subsystem, connector, interact_box, owner }：整个 Part 的名字表
refs.cleanDangling(config, removed)      // 删除/替换后清理，返回 cleaned_references
refs.renameRefs(config, { kind, oldKey, newKey })  // 含 4 类 marker + 第 5~13 行全部引用
```

### 5.5 原语

```js
doc.read(config, path, opts)             // → {ok, kind, value}
doc.write(config, path, value, opts)     // 标量/数组/对象；返回写入计划，不执行副作用
doc.insert(config, path, key, node)      // map 层新增条目
doc.remove(config, path, opts)           // → {ok, removed, cleaned_references}
doc.apply(config, path, definition, opts)// 整件替换；返回 {node, reset_fields, unresolved, markerPlan, markerCleanup}
```

`opts` 公共项：`{ allowMissingLeaf, createParents, source, strict }`。原语**不开撤销记录、不发事件、不碰全局对象**；由 `ops` 用 `runConfigEdit` 包住并执行 §7 的副作用。

---

## 6. 业务操作层（`src/ops/`）

### 6.1 目录与清单（31 个）

```
src/ops/
├── index.js      # 聚合导出，保持 ops.xxx 形态
├── part.js       # createPart / deletePart / importPart
├── variant.js    # createVariant / deleteVariant / importVariant / setVariantTags
├── sub_part.js   # importSubPart / renameSubPart / markSubPart
├── subsystem.js  # createSubsystem / deleteSubsystem / importSubsystem / renameSubsystem
├── element.js    # markHitBox / markInteractBox / markConnector / renameConnector /
│                 # renameInteractBox / clearElementMarker / bindMarker / removeNode / addInstance
├── field.js      # setField
├── pack.js       # setContentPack / setContentPackPath / updatePackMeta / updateDependencyPaths
├── project.js    # setProjectScale（工程级导出倍率 config.scale，见 §6.5）
└── session.js    # setActive
```

新增 13：四个 `import*`、四个 `rename*`、`bindMarker`、`removeNode`、`addInstance`、`setField`、`setActive`。

**`createXxx` 与 `importXxx` 不是特例关系**：`createPart` 必须给 `partId`、`createSubsystem` 必须给 `instanceName`；自动命名（`ensureUniqueName`）只发生在 `markSubPart` / `markInteractBox` / `markConnector`。

**key 入口**：全部入口统一走 §5.1.3.1 的矩阵，不再按工具分别描述。`renameSubPart` / `importSubPart` 要求规范子零件 key（结构合法即可，命名空间可跨包）；`importPart` 的 `part_id` 必须通过 `isSafePartId`（小写字符集 + 路径安全，见 §5.1.3）、`importVariant` 的 `variant` 必须 `[A-Za-z0-9_.-]+`；`createSubsystem` / `importSubsystem` / `renameSubsystem` 的实例 key 必须 `[A-Za-z0-9_.-]+`；其余 `rename*` 接受完整 key，前缀命名空间不做限定，字符集违规仍是 `invalid_format`。`validateKeys` 与 `doc.keys` 是唯一实现，`ops` 不得自行写正则。

### 6.2 契约

- 第一参数永远是完整配置对象（`getConfig()` 结果），不收 Vue 实例；
- 返回 `OpResult`（§12），失败不抛异常（`strict` 模式除外，MCP 用）；
- 内部统一 `runConfigEdit(label, fn, opts)`，标签函数形式且**带路径/参数**；
- 不落盘、不 toast、不刷新——只发事件（§7.2）；
- 写响应式对象走注入端口（§7.1）。

### 6.3 三级写入通道

| 粒度 | 操作 | 语义 | 撤销 |
|---|---|---|---|
| 单字段 | `setField` | 只改该字段 | 一条（`mergeKey` 相同才合并） |
| 单实例 | `createXxx` / `markXxx` / `renameXxx` / `bindMarker` / `removeNode` / `addInstance` | 增删实例、改 key、绑标记 | 一条 |
| 整件 | `importPart` / `importVariant` / `importSubPart` / `importSubsystem` | 整体替换子树；省略字段 = 重置默认 | 一条 |

`addInstance(parentPath, kind, key?, definition?)`：内部**一次** `runConfigEdit` 完成「建条目 + 解析引用 + 写 definition」，对应 MCP 的 `add_instance`（只服务 `hit_box` / `interact_box` / `connector`，其余走 `import*`）。

**整件通道的 marker 顺序**：`importPart` / `importVariant` / `importSubPart` 在同一个 `runConfigEdit` 内固定执行 `clearScope(markerCleanup)` → 替换节点 → `set(markerPlan)` → `recalc auto_end_bones`（§5.3.1）。三个 `import*` 都必须带 cleanup；`importSubsystem` 没有 marker，传 `null`。缺任一步的测试按 docs/12 §11.3 #33 判失败。

### 6.4 撤销粒度与合并

`_coalesceWithPrevious` 现在的条件是「同标签 + 800ms + 快照相接」，不看目标，会导致：不同子零件的 `mass` 合并、连续两次 `createPart` 合并、MCP 连续三次 `set_node` 合并（与 docs/12 矩阵 #17 期望的三条冲突）。

新规则：

- `runConfigEdit(label, fn, { coalesce: false })` 成**默认**；只有 UI 的连续数值编辑显式打开；
- 打开时要求 `mergeKey`（通常是完整路径）相同；
- 结构性动作（`create*` / `delete*` / `rename*` / `import*` / `removeNode` / `addInstance` / `bindMarker`）一律 `coalesce:false`；
- MCP 调用一律 `coalesce:false`（`source === 'mcp'` 时强制）。

### 6.5 工程级缩放 `config.scale`

**模型**：每个 Blockbench 工程只有一个持久化的有效缩放值，保存在配置根字段 `config.scale`（无量纲等比倍率，缺省 `1.0`）。它统一应用于工程内全部 Part 定义及其全部变体，**没有**逐变体 / 逐 Part 的编辑入口。

- **读写**：`createBlankConfig()` 写 `scale: 1.0`；旧工程（没有该字段）由 `ensureDefaults` 的默认值合并补齐。`.bbmodel` 的 Project Property 整块保存配置，保存 / 关闭 / 重开自然保留；`.mm_project.json` 侧载副本的字段白名单也显式带 `scale`。
- **合法性**：`core/project_scale.js` 是唯一实现。模组侧 `VariantAttr.scale` 按 float 解码，要求有限且严格大于零；合法判定因此同时看 double 与 float32——`0` / 负值 / 非数 / `Infinity` 拒绝，`1e39`（float 上溢成 `Infinity`）与 `1e-46`（float 下溢成 `0`）也拒绝。非法值报 `project_scale_invalid`（error），导出闸门阻断。
- **编辑**：`ops.setProjectScale(config, { scale })`（撤销边界在内部，一条「修改工程缩放」记录）；对话框入口是导出对话框与内容包设置对话框里的「工程缩放」数字字段。`ops.setField` 写 `['scale']` 同样走 `shared.validateWrite` 的同一套范围校验。
- **导出**：`executeExport` 在写盘前 `resolveScale` 一次（非法值不留半个包）；`generators/part_generator.generateAllParts` 把该值写到导出副本的每个变体对象上——单变体简写（`variants` 自身带 `scale`）与具名写法（`variants.<name>.scale`）两条分支都写，`1.0` 也显式写出。实时配置不被修改，几何 / 贴图 / 动画 / 共享模型资源一律不动。
- **导入**：`services/import_plan.assessImportScales` 先看本批每个变体声明的 `scale`（缺省按 `1.0`）。非法值、或同一零件内 / 跨零件的倍率不一致 → 整批拒绝并给出 `文件名 → variants.<名>.scale` 路径；全批一致但与当前 `config.scale` 不同 → `import/scale_dialog.js` 询问「采用导入值 / 保留当前工程值」，取消则整批不写。决议后写入前用 `stripVariantScales` 收敛掉变体自带值，工程里只留 `config.scale` 一个有效倍率（`collectIssues` 对残留且不一致的变体值报 warning `variant_scale_ignored`）。

---

## 7. 副作用端口（解决 doc 的纯度矛盾）

### 7.1 端口

`doc` 不 `require` Blockbench 全局，也不 `require` Vue；所有外部能力通过端口注入：

```js
// src/doc/ports.js
var ports = {
    bones:      { findByName: null, findNameByUuid: null, findByUuid: null, listAll: null }, // Group / Locator
    markers:    { set: null, clear: null, clearScope: null, recalc: null }, // element_markers
    validation: { collectIssues: null },                  // services/validate
    events:     { emit: null },                            // Blockbench.dispatchEvent
    reactivity: { set: null, del: null },                  // Vue.set / Vue.delete
};
function install(p) { /* 逐项覆盖 */ }
```

接线位置：**`plugin.js onload`（最早）**，而不是面板 mounted——工具栏/右键菜单可能早于面板。默认实现：`reactivity` 若全局 `Vue` 存在则用 `Vue.set`，否则普通赋值；`events` 若 `Blockbench` 存在则派发，否则空实现（Node 测试可用）。

`doc/address` 解析 `hit_boxes` 骨骼名路径、`doc/refs` 反查 UUID，都走 `ports.bones`。

`ports.markers.clearScope(cleanup)` 只服务 §5.3.1 的整件替换：`part` / `variant` 两级直接删标记字典，`sub_part` 级按 `cleanup.uuids` 或 `cleanup.config_refs` 删除匹配条目；**不做** `clearMarker` 的下游配置清理，也不重算 `auto_end_bones`（由 `ops` 在写入后统一调用 `recalc`）。

### 7.2 变更事件

```js
// core/undo.js 的 runConfigEdit 提交后（单一出口）
emit('mm_config_changed', {
    source: 'ui' | 'mcp' | 'import',
    label:  '修改 sub_parts.<sp>.mass',
    kinds:  ['sub_part'],          // 可选；调用方可经 runConfigEdit options 提供
    paths:  [...],                 // 可选；同上
    persist: true,                 // 是否允许订阅方落盘
});
```

UI 适配器（`App.vue.js` mounted 订阅一次）：

```js
Blockbench.on('mm_config_changed', function (e) {
    refreshOutlinerIcons();
    self.markerVersion.v++;
    // update_selection 由 runConfigEdit 统一派发（见下），这里不重复派发
    if (e.persist) persistence.scheduleSave();   // 300ms 防抖（新增）
});
```

**P3 实现**：`runConfigEdit` 在 `finishEdit` 后派发 `update_selection`，再派发一次 `mm_config_changed`；嵌套编辑只在最外层派发，空记录（`discarded`）不派发。`undo.js` 不 `require` doc/Vue，直接使用 Blockbench 全局；Node 测试无 `Blockbench` 时静默跳过。UI 订阅见上，`scheduleSave` 为 300ms 防抖。

**避免双发**：`update_selection` 仍由 `runConfigEdit` 统一派发，事件订阅只做刷新/落盘，不重复派发。

**合成事件标记**：这次派发只为触发原生 Validator，**选中项没有变**。`undo.js` 用 `_syntheticSelection` 在派发前后夹住并导出 `isSyntheticSelection()`；`App.vue.js` 的 `onSelectionChange` 命中时只刷新、不清 `subsystemSelection`——否则每改一个字段，子系统面板都会跳回子零件（`test/ops/ops.test.js` 有回归用例覆盖「派发期间为 true、之后复位」）。

### 7.3 不集中化的部分

- **toast**：127 处保持原位（文案与上下文强相关，集中化需要 i18n）。约定：ops 不 toast，调用方按 `OpResult` 决定。
- **`saveConfig`**：`Blockbench.on('save')`、导出完成、`loadConfig` 迁移修复、`scheduleSave`/`flushSave` 内部保持同步调用；其余 UI/对话框入口不再直接落盘，统一由 `mm_config_changed` 订阅触发 300ms 防抖。当前直接 `saveConfig()` 调用 12 处 / 4 文件（P3 前 20 处 / 12 文件）。

---

## 8. `services/` 与导出闸门

```
src/services/
├── export.js          # canExport / dedupeIssues / toProblem + executeExport 聚合出口
├── export_pipeline.js # executeExport（P4 从 ui/export/export_pipeline.js 迁入）
├── safe_part_ids.js   # assertSafePartIds（写盘前 partId 断言）
├── import.js          # 文件读取 + 带注释 JSON 解析（drag_import 的 IO 部分，解析在 lib/json_text.js）
├── import_plan.js     # 纯策略：导入计划（new/existing/duplicate）与整批冲突决议，无 I/O
├── pack.js            # 创建/打开/校验内容包、依赖链解析（三个 pack 对话框的 fs 部分）
├── icon_paths.js      # 纯 planner：part.icon 三态 / resource location / 文件名
├── icon_visibility.js # 纯函数：start_bone / end / auto_end → 可见 Group UUID 集
├── icon_fit.js        # 纯函数：AABB + right/up → 正交 zoom / target
├── icon_generator.js  # 离屏 Preview 渲染 + 128 PNG 写盘（不进撤销）
├── aging_surface_sampler.js # Cube UV → 模型空间位置 / 法线 / 边缘距离；共享 UV 后写覆盖先写，拒绝非 Cube 共用
├── aging_surface_graph.js # 每面像素 incidence 图、几何共边缝合、边缘风险与测地到达时间
├── aging_texture_generator.js # 表面积归一化成核时钟 + 表面图传播的风化 / 掉漆 / 锈蚀与完整 16 阶段 RGBA 生成
├── aging_texture_preview.js # 原生 TextureLayer 临时叠加与模型截图状态恢复
├── aging_texture_project.js # 普通 Texture 写入、Project 生成清单、手绘哈希保护、撤销快照
├── aging_texture_export.js # 当前画布 PNG 编码、路径/alpha 检查、批量暂存与回滚
└── validate.js        # collectIssues（P4 从 mode/validation.js 迁入）
```

图标生成的服务边界：`icon_paths` / `icon_visibility` / `icon_fit` 不依赖 Blockbench/fs，可直接 `bun test`；`icon_generator` 只做渲染与写盘，**不写 `_uiState`、不 toast、不刷新 Outliner**。`part.icon` 的批量写入由 UI 在写盘成功后调用 `ops.setPartIcons`（一次 `runConfigEdit`，一条撤销记录）。P1 入口为菜单 `生成图标…`，详见 [14-图标自动生成计划](./14-图标自动生成计划.md)。

依赖顺序固定：`core → doc → ops → services → ui/mcp`。

**P4 的落点修正（用户 2026-10-21 确认）**：v3.2 原计划把 `collectIssues` 下沉到 `core/validation.js`，但它依赖 `doc/refs.js`，会让 `core` 反向依赖 `doc`，违背上面的顺序。P4 改为放在 `services/validate.js`：`services → doc/core` 是允许的方向，`mode/validation_check.js` 只做「Problems → 原生清单」的适配；不再保留 `mode/validation.js`。`doc/ports.validation` 与 `services/export.js` 都直接 require 本文件。

`services/` 可以 `require('fs')`、可以 async，默认不参与配置撤销且不暴露给 MCP。做旧纹理是 Blockbench 资源编辑例外：纹理像素走原生 `textures` 撤销方面，`aging_texture_project` 通过自定义 undo save 同步保存 / 恢复生成清单，保证撤销与重做后清单和纹理列表一致。

**导出命名空间的落点（D32 配套）**：`executeExport` 不再用 `config.namespace || 'machine_max'` 裸取，而是 `content_pack.pickExportNamespace(config.contentPackPath, config.namespace)` —— 合法配置优先，否则按包内已有目录选主命名空间（`pickPrimaryNamespace`），最后回落 `machine_max`。`stats.namespace` / `stats.namespaceDir` 回给对话框，导出成功的 toast 会写「命名空间: k17（…/my_pack/k17）」，避免"以为在 k17 其实写进了 machine_max"。创建侧对应 `createContentPack(dirPath, meta, { namespace })`：命名空间在 `mkdir` **之前**校验（非法名字不留半个包），省略时按 `defaultExportNamespace(meta.id)` 取 id 后缀、其次前缀；`listNamespaces` 同时过滤掉不合法的一级目录名（大写 / 空格 / 点），它们不可能被 `{ns}:path` 引用。`set_node(['namespace'], …)`（含 MCP）走 `ops.shared.validateWrite` 的根字段校验，只接受 `^[a-z0-9_-]+$`。

---

## 9. 迁移映射（旧 → 新）

| 旧位置 | 旧做法 | 新位置 |
|---|---|---|
| `App.update*Field`（8 个） | 各自 `$set` | `ops.setField` |
| `App.addEndBone/removeEndBone/removeTag/handleTexturesKv*`（7 个） | 集合编辑 | `ops.setField`（整数组/整对象提交） |
| `App.rename{SubPart,Connector,InteractBox,Subsystem}` | key 迁移 + marker 改写 + 唯一性 | `ops.rename*` + `doc.refs` |
| `App.migrate*`（3 个） | 3 个迁移方法 | `setField` 的 `sideEffect` |
| `App.handleCleanGhostEntry` | 手写 delete + 落盘 | `ops.removeNode` |
| `SubsystemPanel` 18 / `ConnectorPanel` 6 | 直接 `$set(this.config, …)` | `ops.setField` |
| 计算属性 9 处写入（含 `subPartEntries` 的 `delete`） | 渲染期改配置 | **P3 已删除**；缺条目由 `mark*` 建，面板显示「创建配置」按钮，`loadConfig` 一次性 repair |
| `drag_import` | fs + 对话框 + 落盘 | **P4 已迁**：文件读取/带注释 JSON 解析 → `services/import.js`；冲突对话框与 `ops.importPart` 编排仍在 `import/drag_import.js` |
| `bone_resolver` | 仅导入时用 | `doc/refs.js`（导入/删除/重命名共用，§5.3） |
| 20 处 `saveConfig` / 17 处 refresh / 16 处 update_selection | 就地调用 | **P3 已收敛**：事件订阅 + `scheduleSave`（直接 saveConfig 12 处 / 4 文件） |
| `export_dialog` 忽略校验结果 | 仅提示 | **P3 已接**：`services/export.canExport` 阻断；P4 把 `executeExport` 也移入 services |

---

## 10. 分期与验收

### P0 — 上游对齐（已完成）

- ✅ `scripts/sync-schemas.js`（`--check` / `--apply` / `--source`，不 spawn 子进程，尽力读上游 commit 作溯源）
- ✅ vendored 快照全量替换：`src/builtin/builtin/machine_max/docs` 由 139 → 153 文件，与 `Machine-Max@a1460ce1` 逐文件 SHA256 一致；`--check` 零漂移
- ✅ 本轮 schema 更新：`variant.required` 的 `models` → `model`、`connector.overwrite` 补 `impact_absorption_destroyed`（11→12）、`variant.textures` 对象分支补 `minProperties:1`、`part_definition_schema` 的 examples 同步
- ✅ 7 个缺失 schema 到位（`track_controller` / `track_driver` 的 static+dynamic、`launcher` / `regen_loader` dynamic、`part_fabricating_recipe`）
- ✅ `scripts/gen-field-specs.js`（codegen；按 §5.2 的类型模型生成 26 种，含 provenance；`--check` 可做漂移检查）
- ✅ `scripts/audit-stats.js`（数字审计；47 项基线，输出与 §2 一致）
- ✅ `test/schema/field_specs.test.js`（生成物逐字节同步、26 种类型、关键字段、required map、容器/内部字段、副作用表、provenance 共 8 个测试）

验收命令：

```bash
node scripts/gen-field-specs.js --check   # 生成物 ↔ schema
node scripts/audit-stats.js               # §2 的 47 项基线
bun test test/schema/field_specs.test.js
```

当前结果：`--check` 通过；`audit-stats` 47/47 一致；`bun test` 8 pass。生成物为 `src/doc/field_specs.generated.js`（`PROVENANCE` / `SPECS` / `CONTAINERS` / `SIDE_EFFECTS`，接口见 §5.2.1.1）。

### P1 — 文档层（已完成）

`doc/{address,field_specs.generated,field_specs,shapes,projection,refs,ports,validate,keys,index}.js` + `doc/schema_codec_allowlist.js`；`test/doc/*.test.js` 与 `test/{helpers,mocks/blockbench}.js`。`keys.js` 是 §5.1.3 的唯一正则实现，`validate.js` 是 §5.2.5 的值校验。

验收结果：

- ✅ §5.1.5 全部 17 个路径向量通过（含 JSON Pointer、`*` 中间 map 层、数组层 `*`、中文骨骼名、含点 `partId`、`hydrodynamics[""]`、资源地址 key、变体名 `model`）。
- ✅ §5.3.1 / §5.3.2 的 in/out 顺序与 round-trip 通过：`hit_boxes` UUID↔骨骼名、单变体/单子零件、未解析骨骼、`definition:''`、`power_output:''`、`connector:''`、`locator:''`、`signal_targets:{}`、`power_outputs:{}`、`projectile_types:{}`。
- ✅ §5.4 全部 13 行引用矩阵（含 `power_outputs` 的 key、4 类 marker）通过；`signal_translations` 不被清理。
- ✅ `keys.js` 的 `isSafePartId` 覆盖 §11 #20（`.` / `..` / 首尾点 / `con` / `con.1` / `lpt9` / `.._hull` / `a._b`；`a.b.c` 合法）。
- ✅ `schema_codec_allowlist` 的类型/字段集合测试：`missing_types` 0 条（D13 已完成）、`extra_types` 0 条（D18 已完成）、`missing_fields` 1 条（`part.type`，上游 8a027167 的常量判别字段；D12 的 6 个字段仍为已补齐状态）。
- ✅ `require` 全部 `doc` 模块；P1 无调用方，未重建 `dist`。
- ✅ 零运行时行为变更：`Codec.record` / `Codec.dispatch` 只新增只读元数据 `schema` / `codecs`，不参与 encode/decode。

验收命令：`bun test`（138 pass / 536 expect，含 P0 的 8 个 schema 测试、P2 的 Codec 契约、旧占位归一化、D18/D19、ops 层与 DANGLING 测试、P3 的导出闸门与事件测试、P4 的导入解析与碰撞箱材质测试）。

### P2 — 操作层（已完成）

**占位语义与 D12 结构性修复**：

- §4.4 的 required 字符串占位（`createSubsystem` 写 `definition: ''`；registry `power_output` / `connector` / `locator` 的 `null → ''`）
- required map 的 `emitEmpty`（`interact_box.signal_targets`、`car_controller` / `motorbike_controller.control_outputs`、`transmission.power_outputs`、`regen_loader.projectile_types`）
- `Codec.STRING.encode` 严格化（非 string 抛错）
- `hit_box.id` 改 `.default('')`；`seat` / `camera` / `sight` 的 `locator` 统一 `.default('')`
- `regen_loader.projectile_types` 的 registry 默认值 `[] → {}`
- `loadConfig → migrateIfNeeded` 的 raw 归一化（`normalizeLegacyPlaceholders`：required 字符串 `null`/`"null"` → `''`，required/可选 map `null`/`[]` → `{}`）
- D12 的 6 个字段补齐已完成（`hit_box.module`、`launcher.fire_animation`、`regen_loader.belt_label`、`weapon_controller` 3 个 HUD layout；Codec + registry + 面板，`missing_fields` 已清空）
- **D18 已完成**：5 个 WIP 类型从 Codec / registry / allowlist / 内置内容包删除（`extra_types` 为空，Codec 22→17）
- **D19 已完成**：registry 默认目标、`signal_target_options`、`App.vue.js` 兜底、`signal_graph` 特殊节点、`RESERVED_SIGNAL_NAMES` 全部改为 `local`/`global`；`signal_target_options` 补交互区
- **D13 已完成**：`track_controller` / `track_driver` 补进 Codec / registry / 面板；`missing_types` 清空，Codec 与 schema 均为 19
- `generateDefaultName('sub_part')` 使用 `context.namespace`

**P2 交付（2026-10-21）**：

- `src/ops/` 10 文件 / 29 动作；删除 `core/operations.js`，9 处 require 改写为 `ops/index.js`；
- `App.vue.js` 的字段 / 集合 / 重命名 / 迁移方法改走 `ops.setField` / `ops.rename*`；`MM_UNDO_LABELS` 仅保留 2 个旧入口；
- `SubsystemPanel` / `ConnectorPanel` 不再直写 `config`，只 emit `field-change`（0 处 `$set` / `$delete`）；
- `runConfigEdit` 合并开关：默认 `coalesce:false`，仅 `{coalesce:true, mergeKey}` 合并；MCP / 结构动作强制不合并；
- 三个 `import*` 的 marker 顺序：`clearScope → 替换 → set(plan) → recalc`；`ports.markers.clearScope` 在 `plugin.js onload` 安装；
- connector marker 迁移（§15.2.1）在 `loadConfig` 执行，幂等；
- `isSafePartId` 接入 `createPart` / `importPart` / `drag_import`；
- `renameSubPart` 严格规范 key，且同时改写 `sub_part` / `hit_box` marker；
- `collectIssues` 新增 `dangling_signal_target`（覆盖所有 `*_outputs` 形状的信号 map 与 `power_outputs` 的 key）；
- 完整 `PartCodec.decode` 启用（`ensureDefaults` 不再临时移走 `variants`）；`Codec.either` 单变体判定改为 `model` 字符串；
- 重新拉取上游 builtin（`53024908+worktree`）：16 materials / 26 connectors / 53 subsystems / 4 control_groups，schema 155 文件零漂移；履带控制信号并入 `car_control`，新增 6 个履带连接点。

验收：每字段改一次 = 一条撤销记录；四个 `import*` 可用且返回 `reset_fields`；拖拽导入回归；`coalesce:false` 下三次 `set_node` = 三条；子零件改名后碰撞箱标记归属正确；非规范 key 的 import 返回 `invalid_format`；整件替换后旧 marker 不残留、同形替换不重复、Ctrl+Z 同时恢复配置与 marker；connector marker 迁移按 §11 #19 通过；`partId` 路径安全按 §11 #20 通过；`reset_fields` 顶层语义按 §11 #22 通过；新建 basic / transmission / interact_box / regen_loader 的 round-trip 通过；`import_sub_part` 传 `hit_box.type:"banana"` 返回 `invalid_enum`。测试见 `test/ops/ops.test.js`（19 个用例）与 `test/codec/codec_contract.test.js`、`test/core/{config,naming}.test.js`、`test/utils/signal_target_options.test.js`、`test/lib/signal_graph.test.js`。

### P3 — 事件总线 + 导出闸门（已完成）

**交付（2026-10-21）**：

- **事件单一出口**：`runConfigEdit` 提交后派发 `mm_config_changed`（`source/label/kinds/paths/persist`）；嵌套编辑只发一次，空记录不发。UI 在 `App.vue.js` mounted 订阅：`refreshOutlinerIcons()` + `markerVersion.v++` + `scheduleSave()`（300ms 防抖）。
- **落盘收敛**：`persistence.js` 新增 `scheduleSave` / `flushSave` / `cancelScheduledSave`；直接 `saveConfig()` 从 20 处 / 12 文件降到 **12 处 / 4 文件**（保留 `Ctrl+S`、导出完成、`loadConfig` 迁移、防抖内部）。
- **计算属性只读**：删除 `App.vue.js` 5 个计算属性里的 9 处写入（4 个 `$set` 补 map、自动建 sub_part、自动补 `auto_end_bones`、`subPartEntries` 的 `delete`）。`markSubPart` 改为在 ops 内创建 `sub_parts` 条目并绑定 `start_bone`；`loadConfig` 新增 `repairMarkerConfigs` 一次性补建四类缺失条目；面板在条目缺失时显示「创建配置」按钮，走 `ops.mark*`。
- **`Problem.path.field`**：`collectIssues` 的字段级问题全部带 `field`（`model` / `sub_parts` / `hit_boxes` / `mass` / `definition` / 动态 required 字段 / dangling 的 `signal_targets` / `power_outputs` / `power_target` / `power_output` / `connector` / `subsystem`）；entry 级问题保持 `field:''`。
- **导出闸门**：新增 `src/services/export.js`：`canExport = collectIssues + validateTree(completeness:true)`，`toProblem` 把段数组规范化为同一 `Problem.path`，`dedupeIssues` 按 `scope|partId|variantName|subPartKey|itemKey|field` 去重（`collectIssues` 优先）。`export_dialog` 打开与 `onConfirm` 各跑一次；失败时 toast + 保持对话框打开，信息区列出错误/警告并附「定位」按钮。
- **`partId` 出口断言**：`assertSafePartIds` 在 `executeExport` 任何 `mkdir` / `writeFile` 之前执行；`canExport` 同时把不安全 `partId` 报为 `unsafe_part_id`。
- **默认值双源清理**：`createHitBoxConfig()` 改用 `HitBoxCodec.decode({ id:'part', type:'box' })`，删除内联 `HIT_BOX_DEFAULTS`；新建碰撞箱 `material` 与导入默认一致（`machine_max:default`）。

验收：`Ctrl+S` 内容不变；未选中元素时渲染不改配置；空碰撞箱的子零件**可正常编辑**但**导出被拦**；新建碰撞箱 `material` 与导入默认一致；**存量 `hit_box.type:"banana"` 不阻断打开，但导出被 `invalid_enum` 拦截**；存量交互区的旧枚举门控（`condition:"NOR"` 等）不阻断打开，由 `collectIssues` 出 warning 提示改成 `true` 或表达式；`projectile_types:{}` 的 `minProperties` 被拦；`definition:''` 只出一条 required 错误（§11 #21）；不安全 `partId` 在导出管线 `path.join` 前被拦，不写任何文件（§11 #20）。测试见 `test/services/export.test.js`（8 个用例）与 `test/ops/ops.test.js` 新增的事件 / markSubPart 用例。

### P4 — `services/` 抽离（1 会话）

### P4 — `services/` 抽离（已完成）

**交付（2026-10-21）**：

- `export_pipeline` → `services/export_pipeline.js`；`services/export.js` 聚合导出 `canExport` + `executeExport`，调用方只从 `services/export.js` 进入。
- `assertSafePartIds` 拆到 `services/safe_part_ids.js`，供 `export.js` 与 `export_pipeline.js` 共用，避免循环依赖。
- `drag_import` 的文件读取 + 带注释 JSON 解析 → `services/import.js`（`readTextFile` / `parseJSONWithComments` / `readJsonFile`）；冲突对话框与 ops 编排仍留在 `import/`。
- pack 三件套的 fs 部分 → `services/pack.js`：创建/打开/读取 meta 的薄包装 + `findPackInSiblings` / `resolveChainDependencies` / `resolveDeclaredDependencies`；`dependency_editor` 不再 `require('fs')`。
- 打开已有内容包（`pack_open_dialog`）静默解析依赖：`resolveDeclaredDependencies(meta.dependencies, 包父目录)` 把找到的直接依赖 + 一层间接依赖写入 `config.dependencyPaths`；未解析到的 id 由 `unresolved` 返回并弹 warning toast 提示手动选择（用户 2026-10-25 确认）。
  - 解析出的依赖集合按「包的声明」替换 `dependencyPaths`（没声明 → 清空；声明了但一条都没找到 → 保留原依赖并只提示），由 `ui/dialogs/pack_common.js` 的 `dependencyPathsFor` 统一决定。
  - 路径与依赖用一条撤销记录写入（`ops.setContentPack({ dependencyPaths })`），Ctrl+Z 不会出现「新包 + 旧依赖」的中间态。
  - 项目管理对话框（`part_dialogs.showProjectSettingsDialog`）改内容包路径时复用同一个 `applyPackPath`（`strict:false`：路径无效也照写），两条入口行为一致。
- `collectIssues` 从 `mode/validation.js` **移动**到 `services/validate.js`；`mode/validation.js` 删除，`mode/validation_check.js` 只做原生清单适配。**没有**下沉到 `core/validation.js`，因为那会让 core 反向依赖 `doc/refs.js`（用户 2026-10-21 确认改放 services）。
- 所有 require 更新：`App.vue.js`、`plugin.js`、`services/export.js`、`mode/validation_check.js`、`test/ops/ops.test.js`。
- P4 后补（用户实测）：碰撞箱 `material` 原为语义必填但无人校验，`''` 会直接进入导出。`collectIssues` 新增 `material_required` / `material_ref_missing`，`machine_max:default`（Java `MaterialAttr.DEFAULT` 兜底）放行；碰撞箱面板下拉补「（未选择）」/「默认材质」并显示红框提示。
- P4 后补（用户实测 2）：新增终端字段级标注。`core/validation_types.js` 提供 `matchesField` / `filterFieldIssues`（嵌套 `path.field` 归到顶层字段）；`ui/components/field_issues.js` 提供 `fieldClass` / `fieldLevel`；App 把 `byPartVariant` / `bySubPart` / `byItem` 按当前条目切片为 `issue-list`，子系统 / 连接点 / 交互区 / 碰撞箱 / 子零件面板与零件-变体面板对型号定义、必填动态字段、材质、信号目标、质量、模型、子零件列表等终端字段标红。面板内**不显示原因文案**，避免重复与占用空间。

验收：同一工程导出产物逐字节一致（纯搬移，无逻辑改动）；`bun test` 144 pass / 554 expect；`audit-stats` 47/47；`gen-field-specs --check` 与 `sync-schemas --check` 通过；`npm run build` 成功。

### P5 — MCP（已完成）

`src/mcp/` 已按 [docs/12](./12-MCP工具接入.md) 落地：15 个工具（含 `list_defs` / `read_def` 与几何辅助 `clear_cube_uv`）、MCP_QUEUE 注册/注销、`persist:false` + `strict:true` 调用、`introduced_issues` 前后 diff。为满足 docs/12 §5.3，本轮同时补齐了 ops 的 `import_*` 重名拒绝与 `mode:'rename'`、`add_instance` 的 key/元素名分离、`set_active` 的视图同步事件。具体工具矩阵与验收见 [docs/12](./12-MCP工具接入.md)。

---

## 11. 测试策略

```
test/
├── mocks/blockbench.js     # Undo / Group / Locator / Vue 桩 + 端口 fake
├── helpers.js              # 造配置树、快照对比
├── doc/{address,field_specs,projection,refs,keys,validate,schema_codec,index}.test.js
├── ops/*.test.js
├── schema/{field_specs,sync,drift}.test.js
└── services/{export,import,validate}.test.js
```

必测清单（对应 §0 的十条改动、§0.2 的十四条收口、§0.3 的八条收口与 §5 的约束；#18–#22 是 v3.2 新增）：

1. 含点/中文/namespace 带点的路径；`*` 在中间 map 层；数组层 `*` 报 `invalid_format`；
2. `sub_parts` 单 key 反例（`{chassis:{…}}`）必须 `invalid_format`，不得被吞成 `{default:…}`；
3. `read_node` → `import_*` **round-trip**：ASCII 规范 key、含 `hit_boxes`、单变体、未解析骨骼、`definition:''`、`power_output:''`、`connector:''`、`locator:''`、`signal_targets:{}`、`power_outputs:{}` 均 `reset_fields` 为空；
4. `field_specs` 不暴露 `id` / `element_markers`；`textures` / `overwrite` / `projected_area` 的类型校验生效；
5. `power_output` / `hit_box.subsystem` / `signal_targets` / `power_outputs` 的清理与重命名；`signal_translations` 不被清理；
6. `coalesce:false`：不同目标不合并、结构动作不合并；
7. 投影剥离内部字段（注入 `element_markers` / `_uuid` / `_marker_uuid` 后不可见）；
8. `"null"` 清洗（`definition:null` / `"null"` 归一化为 `''`，不出现字符串 `"null"`；required 字符串导出时允许 `""` 但被闸门拦）；
9. 导出闸门：空 `hit_boxes` 拦截、`orphan_element` 放行、`invalid_enum` 拦截、空的 `belt_definition.pattern` 拦截；
10. `schema` 漂移：manifest ↔ schema、dispatch map ⊇ schema 类型集合（当前 26 种）；`missing_types` / `missing_fields` / `extra_fields` / `constraint_diffs` / `decode_tolerance` 各自校验，过期条目失败；
11. 严格 key：非规范 `import_sub_part` 返回 `invalid_format`；中文/空白 key、中文或大写 `partId` 同样 `invalid_format`；`loadConfig` 迁移后**子零件**旧 key 全部规范化（`default` → `main`；`.main` / `main.` / `chassis!` / 中文 / 超长 → `legacy_<n>`），marker 同步；
12. 哨兵：只有 `local`/`global` 放行；`part`/`subpart`/`vehicle` 一律 `unresolved_config_ref`（不告警、不迁移）；
13. **required 占位**：新建 basic / engine / wheel_driver / seat / transmission 后立即 `read_node → import_*`；`definition` / `power_output` / `connector` / `locator` 为 `''`，required map 为 `{}`，`reset_fields` 为空；旧数据传 `null` / `"null"` 在 `normalizeUnset` 后同样成功；
14. **required 空 map**：`interact_box.signal_targets`、`transmission.power_outputs`、`car_controller.control_outputs` 的 `encode` 必须保留 `{}` 键；decode 缺失 → `{}`；`decode(encode(x))` 回环；
15. **值校验**：`import_*` 传 `hit_box.type:"banana"` 返回 `invalid_enum`；`belt_definition.length` 传 `0` 返回 `out_of_range`；已有非法值的工程 `canExport` 返回 `ok:false`，但 `loadConfig` 能打开；旧枚举门控（`condition:"NOR"`）只出 `interact_box_condition_legacy_enum` 的 warning，不阻断导出；
16. **key 矩阵**：`import_part` 的 `part_id:"Hull"` / `import_variant` 的 `variant:"门"` / `createSubsystem` 的 `instanceName:"引擎"` / `setField` 新建 `textures.纹理` 全部 `invalid_format`；`ammo_discovery_targets` 的 `machine_max:30mm_feed` 合法，`Machine_Max:30mm_feed` 非法（大写）；
17. **投影边界**：`variants` 的 key 恰好是 `model` 时不得被简写吞掉；`hydrodynamics[""]` 可读可写、`hit_boxes[""]` 报 `invalid_format`；`_uiState` 在根、`element_markers` 在 part，均返回 `unknown_field`；`ammo_discovery_targets` 的 key 按频道名段校验，值为字符串数组；`belt_definition.pattern` 是有序数组，按 `items` 逐条校验 `ammo` / `count`。
18. **replace 的 marker 清理**：`import_part` / `import_variant` / `import_sub_part` 替换成更少的 `sub_parts` / `hit_boxes` / `interact_boxes` / `connectors` 后，旧 marker 不残留、`config_ref` 不指向旧 key；同形替换后每个元素仍只有一个 marker；旧 connector marker 的 `config_ref` 仍是 `definition`（迁移未完成）时，也要靠 `uuids` 被清掉；`Ctrl+Z` 同时恢复配置与 marker。测试至少覆盖一个“骨骼还在、配置条目被删”的场景，证明 `cleanGhostMarkers` 单独拦不住。
19. **connector marker 迁移**：两个 connector 共用同一 `definition` 但 Locator 不同，各自 marker 迁到自己的 key；同名 Locator 跨子零件时用祖先子零件唯一化；`_marker_uuid` 缺失且无法唯一化时走 `legacy_config_ref` + `unresolved_config_ref` warning，不猜、不删 marker；重复加载幂等。
20. **`partId` 路径安全**：`createPart` / `import_part` / 拖拽导入对 `.`、`..`、`.hull`、`hull.`、`con`、`con.1`、`lpt9`、`.._hull`、`a._b` 返回 `invalid_format`；`a.b.c` 仍合法；绕过 `canExport` 直接调导出管线也在 `path.join` 前失败且不写文件；存量非法 `partId` 由 `loadConfig` 记 `key_reserved`，不自动改名。
21. **闸门去重**：`subsystems.<key>.definition:''` 只产生一条 required 错误（`collectIssues` 优先），`definition` 与 `locator` 同时为空时仍是两条（不同 `path.field`）；`validateTree` 的段数组与 `collectIssues` 的对象路径能对齐到同一 `scope/partId/variantName/subPartKey/itemKey`。
22. **`reset_fields` 顶层语义**：`import_part` 省略 `variants.default.tags` / `sub_part.hit_boxes` 时，`reset_fields` 不包含嵌套路径；`read_node` 显示默认值，AI 必须靠“先读全量再改”而不是靠 `reset_fields` 发现嵌套丢失。
23. **事件单一出口**：一次 `ops.setField` 只派发一条 `mm_config_changed`（嵌套编辑不重复），payload 带 `source/label/persist`；空记录不派发；`scheduleSave` 连续调用只落盘一次。
24. **计算属性只读**：选中缺失配置的 sub_part / hit_box / interact_box / connector 时，渲染不新增 `$set` / `delete`；「创建配置」按钮走 `ops.mark*` 并产生一条撤销记录；`loadConfig` 的 `repairMarkerConfigs` 补建四类条目且幂等。
25. **碰撞箱默认值单源**：`createHitBoxConfig().material === 'machine_max:default'`，与 `HitBoxCodec.decode({type:'box'})` 一致；内联 `HIT_BOX_DEFAULTS` 已删除。
26. **碰撞箱材质**：`material:''` 报 `material_required`，`machine_max:not_a_material` 报 `material_ref_missing`，两者都进 `canExport.errors` 并阻断；`machine_max:default` 放行（Java 兜底，不查内容包表）；面板下拉同时展示「（未选择）」与「默认材质」，空值/未知值显示红框与提示。
27. **终端字段标注**：`subsystem.definition:''` 的 `path.field` 为 `definition`，`filterFieldIssues` 能命中且不误命中 `power_output`；`signal_targets.engine_speed.0` 这类嵌套字段归到 `signal_targets`；面板 `fieldClass` 返回 `mm-field-error` / `mm-field-warning`，只改变 label / 控件颜色，不插入原因文案。
28. **已退役 / 未知子系统类型**：工程里带 `machine_max:regen_loader` 时 `migrateIfNeeded` 不抛错、条目连退役字段原样保留、同子零件其余条目照常补默认值；`PartCodec.decode` 对同一输入仍抛 `Unknown dispatch type`（写入链路不回退）；`SubsystemLoadCodec` 对全部已登记类型与 `SubsystemDispatchCodec` 解码结果一致；`collectIssues` 报 `subsystem_type_unknown`（退役类型带替代类型，未知类型不冒充退役说明）；`canExport` 拦下且同一节点只留一条（与 `validateTree` 的 `unknown_type` 去重）。
29. **读盘宽容解码**：`sub_parts` 里一个子零件 `mass: "25"` 时只有它整条保留，兄弟子零件仍拿到默认值；坏碰撞箱条目保留原始值、好条目照常解出；`hit_boxes: []` 与坏的 `element_markers` 整块保留、零件其余字段照常解出；单变体简写 / 变体名恰好为 `model` 的配置与严格解码结果一致；完整闸门上 `collectAllIssues` 既报业务问题也报 schema 值问题，`probeEncodable` 对编码会抛错的零件报 `encode_failed`（该零件已有 error 时跳过）。

---

## 12. `OpResult` 契约

所有 `ops.*` 与工具层统一返回：

```js
{
  ok: true,
  path: ['parts','hull','variants','default','sub_parts','sub_part.machine_max.x','mass'],
  data: { … },                  // 操作特有结果（partId / instanceName / key / action / …）
  changed: true,                // 是否真的写了（false 时无撤销记录）
  before: any, after: any,      // 字段级操作
  reset_fields: string[],       // import*：被重置的**顶层**字段（不是递归 diff）
  dropped_fields: string[],     // subsystem.type 切换：被丢弃的旧类型字段
  cleaned_references: [...],    // remove*/import*：被清理的引用
  unresolved_references: [...], // 兼容字段：= unresolved_bones + unresolved_config_refs 的合并视图
  unresolved_bones: [...],      // warning：骨骼 / Locator 未解析
  introduced_issues: [...],     // 本次引入的问题（同一快照内计算，见下）
  warnings: [...],
}
// 失败（配置引用断裂时明细在 errors[]，code: 'unresolved_config_ref'）
{ ok: false, error: '…', errors: [{ path, code, expected, got, hint }] }
```

**`path` 用规范化后的段数组**回传，工具层直接透传，不再从 `data` 里猜。`collectIssues` / `canExport` 的 `Problem.path` 是对象（`{scope, partId, variantName, subPartKey?, itemKey?, field?}`），与 `OpResult.path` 的段数组是两种口径：前者供面板定位和去重，后者供工具调用方使用，不要混用。

**产生者**：`before/after` ← `doc` 原语；`reset_fields` ← `projection.in`；`dropped_fields` ← `setField` 的 `sideEffect`；`cleaned_references` ← `refs`；`introduced_issues` ← MCP 工具层在调用前后用 `services/validate.collectIssues` 做 diff（op 本身不直接 `require` `services/validate`，保持分层；UI 原生清单仍由 `canExport` 统一产出）。

错误码：`no_project` / `not_found` / `missing_required` / `type_mismatch` / `invalid_enum` / `invalid_format` / `out_of_range` / `duplicate_name` / `unknown_field` / `unknown_type` / `unresolved_config_ref` / `key_reserved` / `edit_in_progress` / `snapshot_too_large` / `io_error`。warning code：`unresolved_bone`、`orphan_element`、`key_reserved`（存量非法 key，导出期转 error）。`non_canonical_key` 已随「命名空间可跨包」退役（D16/D31）。

> **大小写与级别约定**：`Problem.code` / `OpResult.errors[].code` 一律小写 snake_case；`DEFINITION_REF_MISSING` / `DANGLING_SIGNAL_TARGET` 这类大写标识只是规则名或 `CODES` 常量名，不是线上 code。v3.2 把 `KEY_RESERVED` / `ORPHAN_ELEMENT` 统一为 `key_reserved` / `orphan_element`。`key_reserved` 的 `code` 不变，加载期是 warning（`_lastMigration.key_reserved`），导出期由 `canExport` 提升为 error；不要用大小写区分级别。

> v2 的 `ambiguous_path` 已删除（§5.1.1）；新增 `unresolved_config_ref`（配置引用断裂）、`key_reserved`（key 含 `*` 等保留字符）与 `out_of_range`（v3.1 数值越界）；WIP 类型删除后不再有 `unsupported_type`，未知类型统一 `unknown_type`。

---

## 13. 决策记录

| # | 决策 | 结论 | 来源 |
|---|---|---|---|
| D1 | 抽象粒度 | 字段规格表 + 通用 path API | 推荐 |
| D2 | 副作用归属 | ops 只发事件，UI 订阅刷新/落盘 | 推荐 |
| D3 | 错误信封 | 结构化 `errors[]` + 保留 `error` 字符串 | 推荐 |
| D4 | 文件系统用例 | 抽到 `services/`，不进撤销、不暴露 MCP | 推荐 |
| D5 | Vue 耦合 | `doc` 不 require Vue，走端口（§7.1） | v2 修正 v1 的注入时机 |
| D6 | 测试基建 | P1 起 `bun test` | 推荐 |
| D7 | MCP 工具定义 | 手写（工具数 ≤ 15） | 推荐 |
| D8 | 整件通道形态 | 按 kind 拆具名（`importPart` 等） | 用户 |
| D9 | 小件整件通道 | 本期不做 `hit_box`/`interact_box`/`connector` | 用户 |
| D10 | 路径语法 | `string[]` 主 + JSON Pointer 从；`*` 为整段 token；**按位置解析** | 推荐（v3 收口） |
| D11 | 字段规格来源 | 兄弟仓库 schema → vendored → codegen | 推荐（v2） |
| D12 | schema↔Codec 漂移 | 以 schema/上游为准：结构性修复已完成（`hit_box.id` 改 `.default('')`、`STRING.encode` 严格化、required 字段保持 `.field()` + `''` 占位、optional locator 改 `.default('')`、required map `emitEmpty`）+ **字段补齐 6 项已完成**（`launcher.fire_animation`、`regen_loader.belt_label`、`hit_box.module`、`weapon_controller.first_hud_layout` / `third_hud_layout` / `scope_hud_layout`；`missing_fields` 已清空）+ 默认值 1 项（当时是 `regen_loader.projectile_types: []` → `{}`，该类型已在 `2829863a` 拆分退役，现由 `belt_definition` 的必填子块承担同一职责）；`hit_box.overwrite` 的 `physics` / `armor` / `sounds` 分组由 `field_specs.object` 校验；枚举/结构差异由 `field_specs` 在写入/导入/导出三侧拦，其余进 allowlist | 推荐（v3.1 扩，P1 校；D12 结构性修复在 P2 完成） |
| D13 | `track_*` 两种类型 | **已完成（P2）**：Codec + `subsystem_types.js` + 面板动态字段；`missing_types` 清空，Codec 与 schema 均为 19 | 用户 |
| D14 | 可空字段清单 | **撤销「用户可选清单」**；固定内部占位：required 字符串 `''`、required map `{}`；`null` 只用于 upstream `Optional` 无默认值字段（`overwrite`、`seat.allow_use_items`）；编辑不拦、导出阻断 | 用户（§4） |
| D15 | 导出闸门 | `severity==='error'` 阻断导出 | 用户 |
| D16 | key 策略 | **严格规范 key**：ASCII 字符集对所有翻译键强制；子零件 `sub_part.<ns>.<name>` 形态强制并迁移；命名空间只校验字符集，不要求等于 `config.namespace`（D31 修订） | **用户**（第二轮） |
| D17 | key 字符集 | **所有配置 key 纯 ASCII**（模型元素名除外）；`partId` 与 namespace 小写 `[a-z0-9_.-]+` / `[a-z0-9_-]+`（进 resource location），`partId` 还须通过 `isSafePartId`（D25）；其余 `[A-Za-z0-9_.-]+`；中文/空白拒绝 | **用户**（第二轮） |
| D18 | 5 个 WIP 子系统类型 | **已完成删除**：Codec 22→17、registry、allowlist `extra_types`、内置内容包定义（`battery` 3 个 + `ammo_loader` 1 个）同步移除；不保留 decode/read，不提供兼容层 | **用户**（第二轮，2026-10-21 确认同步删除内置定义） |
| D19 | 信号哨兵 | 只有 `local`/`global`；`part`/`subpart`/`vehicle` **不存在**：不保留、不告警、不迁移，按普通未知目标报错。**已完成**：registry 默认值、`signal_target_options`、`App.vue.js` 兜底、`signal_graph` 特殊节点、`RESERVED_SIGNAL_NAMES`、内置 control_groups 全部切换 | **用户**（第二轮，2026-10-21 确认） |
| D20 | required 占位与空容器 | required 字符串保持 `.field()`，内部未配置用 `''`（不用 `null`/nullable）；required map 用 `Codec.map(..., {emitEmpty:true})`，`{}` 也输出；optional 字段用 `.default(...)`；`null` 只用于 upstream `Optional` 无默认值字段（`overwrite`、`seat.allow_use_items`）。导出闸门阻断空 required / 空 `minProperties` | **第三轮审阅** + 上游复核（§3.4、§4.4） |
| D21 | 值校验边界 | Codec 只保证结构可解；枚举/范围/结构/key 由 `doc.field_specs` + `doc.validate` 在 `setField` / `projection.in` / `canExport` 三处执行；**不把枚举塞进 Codec**，避免存量脏值让工程无法打开 | **第三轮审阅**（§5.2.5） |
| D22 | required / optional 判定 | 以上游 `fieldOf` / `optionalFieldOf` 为准：`optionalFieldOf` 是「键可缺失 → 默认值」，不是「值可为 null」；required 字段不 nullable；只有 `optionalFieldOf` 无默认（`Optional` → Java null）的 `overwrite`、`seat.allow_use_items` 用 nullable | **用户追问**（2026-10-21） |
| D23 | 整件替换的旧 marker | `projection.in` 返回 `markerCleanup`（part / variant / sub_part 三级）；`ops.import*` 在同一撤销内按「清旧 marker → 替换节点 → set 新 marker」执行，`sub_part` 级用旧条目 `config_refs` / `uuids` 精确清理 | **第四轮审阅**（§5.3.1） |
| D24 | connector marker 迁移 | 定序匹配 `config_ref` 已是 key → `_marker_uuid` → Locator 名全局唯一 → 祖先子零件内唯一；`definition` 不参与匹配；失败保留 `legacy_config_ref`、`config_ref:null`、warning，不猜 | **第四轮审阅**（§15.2.1） |
| D25 | `partId` 路径安全 | 字符集之外拒绝 `.` / `..` / 首尾点 / Windows 设备名，完整值与 `split('_')[0]` 目录段都查；写入口 `invalid_format`，导出管线二次断言，存量记 `key_reserved` | **第四轮审阅**（§5.1.3） |
| D26 | 闸门问题去重 | 统一 `Problem.path.field`，按 `scope/partId/variantName/subPartKey/itemKey/field` 去重；`collectIssues` 优先，`validateTree` 补空缺；不同字段不合并 | **第四轮审阅**（§4.3） |
| D27 | 计算属性只读 | 渲染期不写配置；缺失条目由 `loadConfig.repairMarkerConfigs` 一次性补建，运行时由面板「创建配置」按钮走 `ops.mark*`；`markSubPart` 在 ops 内建条目 | **P3 实施**（§9） |
| D28 | 变更事件单一出口 | `runConfigEdit` 提交后派发 `mm_config_changed`；UI 只订阅一次做刷新 + `scheduleSave`；嵌套编辑/空记录不重复派发 | **P3 实施**（§7.2） |
| D29 | 导出闸门实现 | `services/export.canExport` 双层校验 + 字段级去重；`export_dialog` 打开与确认各跑一次；`assertSafePartIds` 在写盘前二次断言 | **P3 实施**（§4.3 / §8） |
| D30 | P4 校验落点 | v3.2 原写 `core/validation.js`，但它依赖 `doc/refs.js`，会让 core 反向依赖 doc；改为 `services/validate.js`，保持 `core → doc → ops → services`，`mode/validation_check.js` 只做适配 | **用户确认**（2026-10-21，P4） |
| D31 | 命名空间可编辑 | 子零件 / 连接点 / 交互区 / 子系统的 key 同时是翻译键，命名空间由创作者在面板里编辑（两段式键名控件）；`machine_max` 是模组共享词表，跨包引用合法，`non_canonical_key` 退役。内容包命名空间由包内一级目录决定（`openContentPack().namespaces`），与 `meta.id` 无关；`loadConfig` 按目录纠正旧值，迁移不改写作者选的命名空间 | **用户**（2026-11-19） |
| D32 | 新建实体的默认命名空间 | **`machine_max`**（共享词汇），四类实体一致：`sub_part.machine_max.main` / `connector.machine_max.<骨骼名>` / `interact.machine_max.<骨骼名>` / `subsystem.machine_max.<类型短名>`。与本包导出命名空间（`config.namespace`，决定导出目录与图标地址）**是两个概念**：`ops.shared.namespaceOf()` 取后者，`defaultKeyNamespace()` / `core/naming.js` 的 `DEFAULT_NAMESPACE` 取前者。作者可在键名控件里改成导出命名空间或任一依赖包的命名空间（候选来自 `content_pack_manager.namespaceCandidates()`）。依据是上游车辆包的实际用法：连接点 93% 落 `machine_max`（7 包共用 87 个名字，其中 64 个跨包复用），子系统与交互区的本包命名空间是尚未迁移的存量 | **用户**（2026-11-19："subsystem 也会尽可能复用 mm 的 ns，所以默认给 mm 的 ns"） |
| D33 | lang 生成器的共享词条跳过规则 | 键的命名空间是 `machine_max` **且内置包 lang 已提供中英两条译名** → 不写进本包 `lang/*.json`；否则照写。理由：模组侧按 HashMap 迭代顺序合并各命名空间 lang，本包写同名 mm 键会用 `_toDisplayName` 的直译随机盖掉内置译文；而作者自造的 mm 名字内置包没有，不写就没有译名。判断依据是构建注入的 `__BUILTIN_LANG__`（`src/core/builtin_lang.js`） | **实现**（2026-11-19，替代 D31 里"按完整键原样输出"的旧口径） |
| D34 | 信号目标的作用域与合法目标 | 具名信号目标（`signal_targets` / `control_outputs` / `speed_outputs` / `gear_outputs` / `clutch_outputs` / `ammo_discovery_targets` / `camera_discovery_targets` 等）在**整个 Part（同变体全部子零件）**内解析，合法目标是子系统或连接点，以及 `local` / `global`；交互区**不是**合法接收者（`InteractBox` 只实现 `ISignalSender`，上游记 ERROR 并丢弃这一跳），面板候选不再提供它，存量写法报 warning `interact_box_as_signal_target`。碰撞箱子系统关联（`hit_boxes[*].subsystem`）在同一个 Part（同变体全部子零件）内解析：只接子系统，命中箱几何仍属于自身子零件，面板候选来自整个变体的子系统并按跨子零件追加短名。其余配置引用（`power_output` / `power_outputs` 的 key / `power_target` / `subsystems[*].connector`）仍只在所属子零件内解析。名字的唯一性同样按 Part 判：三类名字共用一套命名空间，新增 / 导入 / 改名都在写入前用 `naming.findNamedEntry` 跨子零件查重（上游解码期重名即抛 `PackContentException`，整份定义双端消失） | **用户**（2026-11-19："现在 mm 侧支持同 part 内寻址了…也应允许指向连接点"）+ 上游 `ISignalSender#setTargetFromNames` / `VariantAttr#validateUniqueNames` |
| D35 | 视点发现表（`camera_discovery_targets`）的校验口径 | 与信号目标同域（整个 Part），但只认 `machine_max:camera` / `machine_max:sight` 终端；频道不能写 `camera_sight`（视点未声明时的默认值，等于全车所有视点），广播频道必须被某台视点的 `discovery_inputs` 声明。三条都是 warning（不阻断导出）：上游三种失效都只表现为"少一个视角"、没有日志，插件只能提示不能判死。上游 `content-check.gradle` 第 16 节按同一口径检查内容包 | **实现**（2026-11-19，随上游 `e48a275c` 的 `camera_discovery_targets` 引入） |
| D36 | 动画关节执行器与 Advanced 连接点 | `machine_max:joint_driver` 是正式类型：安装级只有 `definition` 与 `connector`（指向同子零件的高级连接点），型号静态属性决定 `rotation_order` 与参与驱动的 `axes`。上游 `JointDriverSubsystemAttr.validate` 与 wheel_driver / track_driver / turret_driver 共用 `requireAdvancedConnector`：连接点不存在或不是 Advanced 都抛 `PackContentException`，整份零件定义在双端消失。因此插件补 error `subsystem_connector_not_advanced`（连接点存在、型号可解析、但不是 Advanced），面板的连接点下拉对需要连接点的类型只列 Advanced（已选的 Simple 仍显示并标注原因）；连接点缺失 / 型号缺失继续由 `dangling_signal_target` / `definition_ref_missing` 报 | **实现**（2026-11-24，随上游 `4fcd56e6` 的 `joint_driver` 引入） |
| D37 | 锁扣连接点独占约束与状态输出 | `machine_max:coupler` 的安装级字段为 `definition`、`connector` 和可选的 `state_outputs` 信号表；状态输出按整个 Part 解析，锁止静态参数仍在型号定义中。`connector` 走 Advanced 校验；上游 `CouplerSubsystemAttr.validate` 另外拒绝两件事，都抛 `PackContentException`（整份零件定义双端消失）：① 主动端绑到 `internal: true` 的连接点——内部连接点按定义永久、不可解扣，与锁扣语义互斥，报 error `subsystem_connector_internal`；② 同子零件内两个锁扣抢同一个高级连接点——主动端按连接点名唯一，报 error `subsystem_connector_shared`（指后声明的那一个并点出先占者）。作用域是子零件：车体一处装四扇门的锁扣，各绑各的连接点即合法。吸附范围 / 锁止窗口 / 分离冲量都在型号静态属性里，实例上没有对应字段 | **实现**（连接点约束随上游 `38b90f8e` 引入；`state_outputs` 随当前快照适配） |
| D38 | basic_ai 目标关系表搬家后的处理 | 上游 `4fecc6f7` 把 `orient.target_relations` 从安装属性搬到型号静态属性，实例上只剩 `definition` + `aim_outputs`。插件跟着删掉安装级的 `orient` 字段与规则表编辑器，**保留**旧工程里的残值（宽松解码原样留在内部树与工程文件，不静默删作者数据），但不导出（`BasicAiCodec.encode` 不写未知键，上游 `RecordCodecBuilder` 同样忽略它），并由 `collectIssues` 报 warning `basic_ai_orient_legacy` 指路「抄进型号定义」。理由：数据没坏、只是语义搬了家，挡导出没有意义；而规则表已经写不进零件 JSON，不给提示就等于让作者以为它还生效 | **实现**（2026-12-03，随上游 `4fecc6f7` 的静态属性迁移） |
| Q1 | 内容包定义 JSON | 只读，不纳入业务层 | 用户 |
| Q2 | 交付形态 | 拆两串 commit | 用户 |

---

## 14. 明确不做

| 不做 | 原因 |
|---|---|
| 为每个控件造一个 op | 只是把耦合搬到 ops，还丢失寻址抽象 |
| 把导出/导入/建包塞进 ops | async + 写盘 + 不可撤销 |
| command bus + 元数据 codegen zod schema | 工具数 ≤ 15 时收益不足 |
| 一次性重写 `App.vue.js` | 1,883 行，回归面过大；分三批 |
| 集中化 122 处 toast | 需要消息目录（i18n） |
| 编辑期因校验 error 阻断操作 | 与「渐进填写」模型冲突（§4） |
| 收紧 `additionalProperties` | 会牵连现有导入逻辑，单独排期 |
| 内容包定义 JSON 的编辑通道 | Q1 |

---

## 15. 存量迁移（`loadConfig` 一次性修复）

`loadConfig` 分**三段**，顺序固定，不能合并：

```
A. raw 预处理（必须早于任何 PartLoadCodec.decode）
   1) 备份原始 JSON（services/pack：<project>.mm_project.json.bak）
   2) 已删除 WIP 类型与上游退役类型的旧条目**不自动剔除**：读盘整条保留，导入/导出按 unknown_type 拒绝（§15.3）
   3) required 字符串 null/"null" → ''；required/可选 map null/[] → {}；optional 字段 null 由 .default() 兜底（已实现：normalizeLegacyPlaceholders）
   4) 单变体 / 单子零件简写归一化（按 §5.3.1 第 1 步的判据；必须在 decode 前完成，避免 either 的启发式把 `variants.model` 当成单变体）
B. decode（读盘走 `doc/load.js` 的宽容解码：坏条目剥离后原样塞回、其余走 `PartLoadCodec`；已由 A 段归一化，`either` 不需要猜）
C. key / marker 迁移（子零件 key 规范化、marker.config_ref 改写、容器补全、幽灵清理）
```

结果写入 `config._lastMigration`（瞬态，不进导出），UI 在加载完成后 toast 汇总。除 `key_reserved` 外，connector marker 的迁移结果单独放 `marker_refs`（成功也记 `{uuid, from, to}`，失败记 `legacy_config_ref` + `reason`）；它是 warning，不是 error，不阻塞加载。

> **顺序**：旧占位必须先于任何 decode 清洗（否则 decode 阶段就抛类型错误），因此 A 段必须是独立的 raw 层；B 段之后才允许做任何依赖解码结构的迁移。已退役 / 未知的子系统类型不经 A 段清洗，而是由加载链路的 dispatch 整条保留（§15.3）。

### 15.1 子零件 key 规范化（D16）

```
// 第一遍：把已经是结构合法形态的 key 放进 usedKeys / usedNames，保证结果与遍历顺序无关
for each part, variant:
  usedKeys  = { k | isWellFormedSubPartKey(k) }
  usedNames = { nameOf(k) | isWellFormedSubPartKey(k) }
  for each oldKey of variant.sub_parts (原始顺序):
     newKey = canonicalSubPartKey(oldKey, ns, usedKeys, usedNames)
     if newKey === oldKey: continue
     move entry oldKey → newKey
     usedKeys.add(newKey); usedNames.add(nameOf(newKey))
     rewrite markers: element_markers[variant][uuid].config_ref
        - type === 'sub_part' 且 config_ref === oldKey → newKey
        - type === 'hit_box'  且 config_ref === oldKey → newKey
     record { from: oldKey, to: newKey, reason }
```

`canonicalSubPartKey(key, ns, usedKeys, usedNames)` **不重新实现一套校验**，直接复用 §5.1.3 的 `isWellFormedSubPartKey` / `isValidNameSegment`：

```js
function canonicalSubPartKey(key, ns, usedKeys, usedNames) {
    if (isWellFormedSubPartKey(key)) return key;          // 结构合法（含跨命名空间），原样保留
    var name = extractName(key);                          // 去掉 sub_part.<其它ns>. 前缀
    if (name === 'default') name = 'main';                // 裸 default = 旧 either 简写
    if (!isValidNameSegment(name)) name = nextLegacyName(usedNames);
    return uniqueSubPartKey('sub_part.' + ns + '.' + name, usedKeys);
}
```

> 命名空间由创作者决定：`sub_part.machine_max.chassis` 引用共享词条，迁移不得把它改回 `config.namespace`。只有结构不合法的 key（裸名、非 ASCII、超长）才需要补前缀或改名。

`reason` 取值：`key_format`（不合 §5.1.3 的名称段）、`default_shorthand`（裸 `default` → `main`）、`collision`（`_2` 后缀）、`namespace_fallback`（`config.namespace` 非法）。

`extractName(key)`：

1. 若 key 以 `sub_part.` 开头：取 `sub_part.` 之后的部分；若其中还有 `.`，取**第一个点之后**的整段作为名称段（例如 `sub_part.old.chassis` → `chassis`；`sub_part.chassis` → `chassis`）；没有点则整段作为名称段；
2. 否则整串作为名称段（例如 `chassis`、`default`）。

`isValidNameSegment(name)` 与 §5.1.3 完全一致：非空、长度 1–128、`^[A-Za-z0-9_.-]+$`、不以 `.` 开头/结尾。因此以下全部走 `legacy_<n>`：

| 输入 key | 结果 | 原因 |
|---|---|---|
| `default` | `sub_part.<ns>.main` | 旧 `either` 简写，不是合法子零件名 |
| `main` | `sub_part.<ns>.main` | 裸名称补前缀 |
| `.main` | `sub_part.<ns>.legacy_1` | 名称段以 `.` 开头 |
| `main.` | `sub_part.<ns>.legacy_2` | 名称段以 `.` 结尾 |
| `chassis!` | `sub_part.<ns>.legacy_3` | `!` 不在 `[A-Za-z0-9_.-]` |
| `底盘` | `sub_part.<ns>.legacy_4` | 非 ASCII（D17） |
| 129 个 ASCII 字符 | `sub_part.<ns>.legacy_5` | 长度 > 128 |
| `sub_part.old.chassis` | 原样 | 结构合法；命名空间是作者选择，跨命名空间不迁移 |
| `sub_part.<ns>.chassis` | 原样 | 已规范 |
| `sub_part.<ns>.default` | 原样 | 已经是规范形态；`default` 只在**裸 key** 时视为简写 |
| `main` 与 `sub_part.<ns>.main` 同时存在 | 后者保留，前者 → `sub_part.<ns>.main_2` | 第一遍已把规范 key 放进 `usedKeys` |

`nextLegacyName(usedNames)`：从 `legacy_1` 开始递增，跳过 `usedNames` 中已有的名称；`uniqueSubPartKey(candidate, usedKeys)` 对碰撞追加 `_2`、`_3`…，若追加后超过 128 字符则**截短名称段到 128 − 前缀长度 − 后缀长度**，再去除末尾 `.`；仍为空则改用下一个 `legacy_<n>`。`usedKeys` / `usedNames` 在每次迁移后同步追加，保证同一变体内不产生重复。

**namespace**：`ns = isValidNamespace(config.namespace) ? config.namespace : 'machine_max'`；发生回退时记录 `reason: 'namespace_fallback'`，`config.namespace` 本身不改（导出闸门按 `key_reserved` 拦截）。

> 改写会改变翻译键与模组侧可见名称。中文名（如 `底盘`）迁移后变成 `legacy_1`，用户需要按迁移报告手动改成英文名（D17：key 不允许中文）。`_lastMigration` 逐条列出 old→new，P2 在加载后弹出一次确认列表；迁移前备份。风险见 §16。

### 15.2 其它归一化

| 问题 | 处理 |
|---|---|
| 单变体 / 单子零件简写 | raw 或 decode 阶段归一化为 map；单子零件落到 `sub_part.<ns>.main`（不是 `default`） |
| `sub_parts` 里因 `either` 产生的裸 `default` key | 同上改写为 `sub_part.<ns>.main` |
| 缺失 `hit_boxes` / `connectors` 等容器 | 补空 map（不改语义） |
| `subsystems[*].definition === null` / `power_output: null` / `connector: null` / `locator: null` | **归一到 `''`**（required 字段；`definition` 对所有类型，`power_output/connector` 仅 required 类型）；optional `locator` 也归一到 `''`，与 `.default('')` 等价 |
| `subsystems[*].definition === "null"`（字符串） | raw 阶段转 `''`，避免被当成合法资源地址 |
| `subsystems[*].belt_definition.pattern` 为空数组 | 不归一化；`minItems:1` 在导入（`projection.in`）与导出闸门两侧都判 error |
| `connector` marker 的 `config_ref` 存着 definition | 统一为连接点 key；按 §15.2.1 的定序匹配，匹配不到保留 `legacy_config_ref` + `config_ref:null` 并记 warning，不猜测 |
| `_uuid` / `_marker_uuid` 缺失或失效 | 按骨骼名 / Locator 名重建 |
| 悬空 marker | `cleanGhostMarkers`（已有） |
| 孤儿子零件（配置存在、标记已不存在） | **不再在渲染期删除**；`subPartEntries` 记录 warning，列表保留，用户手动清理（P3 只保证渲染只读；自动清理留待后续） |
| 标记存在、配置条目缺失（sub_part / hit_box / interact_box / connector） | `loadConfig.repairMarkerConfigs` 一次性补建；运行时仍缺时面板显示「创建配置」按钮，走 `ops.mark*` |
| 5 个 WIP 子系统实例（`battery`/`signal_convert`/`joint`/`javascript`/`ammo_loader`）与已退役类型（`machine_max:regen_loader`） | **不迁移、不剔除**：加载时原样保留（§15.3），校验报 `subsystem_type_unknown`，导出闸门按 `unknown_type` 拒绝，用户手动删除条目或按新类型重建 |
| 连接点/子系统/交互区的非 ASCII key | 不改名，记 `key_reserved`（导出期 error），由用户手动重建/重命名；子零件之外不做自动迁移 |
| 零件 / 变体 / 纹理 / 频道名 / `ammo_discovery_targets` 的非 ASCII key，或非小写 `partId` | **不自动改名**（`partId` 会牵动文件名、resource location 与存档），记 `key_reserved`（导出期 error），由用户手动重建 |
| `partId` 为 `.` / `..` / 首尾点 / Windows 设备名 | **不自动改名**；记 `key_reserved`（导出期 error），提示用户重建；导出管线另有 `isSafePartId` 断言（§5.1.3） |
| key 含 `*`（任意 map），或翻译键含 `/` `~` | 记 `key_reserved`，导出期 error；不自动改写；`hit_boxes` / `hydrodynamics` 的元素名不受 `/` `~` 限制 |
| `config.namespace` 非法 | 不自动改；子零件 key 迁移用 `machine_max` 兜底并记录 `namespace_fallback`；导出期 error |

#### 15.2.1 connector marker 的 `config_ref` 迁移

目标：把 `marker.config_ref` 从 `definition`（资源地址）改成连接点 key；幂等，重复加载不改变已迁移结果。

输入：`part.element_markers[variant]` 与 `variant.sub_parts[*].connectors[*]`。按以下顺序匹配，**任一环节唯一命中即停止**：

1. **已经是 key**：`config_ref` 是字符串，且等于某个 `sub_parts[*].connectors` 的 key（在同变体内唯一）→ 保留，不改。
2. **`_marker_uuid` 精确匹配**：`connector._marker_uuid === markerUuid` 的条目恰好一个 → 取该条目的 key。`_marker_uuid` 是 `markConnector` / `bone_resolver` 写入的 Locator UUID，优先级最高。
3. **Locator 名全局唯一**：用 `ports.bones.findNameByUuid(markerUuid)` 取 marker 元素的 Locator 名；`connector.locator === 该名` 的条目恰好一个（跨全部子零件）→ 取该 key。
4. **所属子零件内唯一**：第 3 步命中多个时，用 `detectOwnerSubPart(config, partId, variantName, locatorElement)` 找最近的祖先 `sub_part` marker，得到 `spKey`；再按 `connector.locator === 名 && 所属 spKey` 过滤。恰好一个 → 取该 key。
5. **仍未唯一**：不猜。把旧值保存到 `marker.legacy_config_ref`，`marker.config_ref = null`，在 `_lastMigration.marker_refs` 记
   `{ partId, variantName, uuid, reason: 'connector_not_found' | 'ambiguous_connector', legacy_config_ref }`，
   并产生 warning `unresolved_config_ref`。marker 保留，不删除；`cleanGhostMarkers` 只按元素 UUID 判断幽灵，不会因为 `config_ref:null` 删它。
6. **成功写回**：`marker.config_ref = connKey`；若该 connector 的 `_marker_uuid` 缺失，补成 `markerUuid`。一个 connector 最多对应一个 marker，反向也最多一个 key。

**`definition` 不参与匹配**：同一个 definition 可以被多个 connector 共用（不同 Locator），按 definition 找条目必然多解；它只作为第 5 步的 `legacy_config_ref` 保留。也**不允许**“取第一个匹配”或“按数组顺序猜”。

测试：两个 connector 共用同一 `definition`、分别挂在两个 Locator 上，各自 marker 必须迁到自己的 key；删掉其中一个 Locator 后加载，另一个仍正确，缺失的那个走 `legacy_config_ref` + warning；同名 Locator 跨两个子零件且 `_marker_uuid` 缺失时，用祖先子零件唯一化，祖先也缺失则 warning（§11 #19）。

#### 15.3 已退役 / 未知的子系统类型

上游会退役子系统类型（`machine_max:regen_loader` 在 0.6.0 拆成弹药架 `machine_max:regen_ammo_rack` 与自动装弹机 `machine_max:ammo_loader`），工程文件里因此可能留着插件已不认的 `type`。这类条目按「读盘保留、写入拒绝」处理。

**解码器分两个实例**（`codec/codecs/subsystem_codec.js`，共用一张 `SUBSYSTEM_CODECS` 表）：

| 链路 | 实例 | 未知 `type` |
|---|---|---|
| 工程加载（`core/config.js` 的 `ensureDefaults`） | `PartLoadCodec` → `VariantLoadCodec` → `SubPartLoadCodec` → `SubsystemLoadCodec` | 整条原样保留（深拷贝），工程照常打开 |
| 导入 part JSON、导出编码 | `PartCodec` → `VariantCodec` → `SubPartCodec` → `SubsystemDispatchCodec` | 抛 `Unknown dispatch type` |

`Codec.dispatch(key, map, {onUnknown:'keep'})` 只放宽 **decode**；`encode` 对未知类型永远抛错，不会把模组不认识的类型写进内容包。

**为什么不一律抛错**：`loadConfig()` 在进入「零件定义」模式的 `onSelect` 里被调用，decode 一抛整个模式就进不去，工程等于打不开。保留条目后由下面的提示与闸门接管。

**提示与拦截**：

- `core/subsystem_types.js` 的 `RETIRED_TYPES` 登记退役 id → `{displayName, detail, replacements}`。从 `SUBSYSTEM_TYPES` 删类型时必须同时加进这张表，否则面板与校验只能按「未知类型」提示。
- `services/validate.js` 对 `getTypeMeta(type)` 为空的条目报 `subsystem_type_unknown`（error）：退役类型带中文名、退役原因与替代类型；其余按「拼写错误 / 来自更新版本」提示。`path.field` 留空，与 `validateTree` 的 `unknown_type` 同键，导出闸门去重后只留一条带退役说明的。
- `src/ui/SubPartPanel.vue.js` 的 `resolveSubsystemTypeName` 与 `SubsystemPanel.vue.js` 的 `typeDisplayName` 对退役类型显示退役表里的中文名，其余未知类型显示原始 id；`SubsystemPanel` 的 `typeMissing` 分支在类型区下给出说明（该类型的 `dynamicFields` 为空，没有可编辑项）。
- 导出被 `canExport` 拦下（`unknown_type` / `subsystem_type_unknown`），不会写出模组加载不了的零件。

**不自动换算**：`regen_loader` 的旧字段（配弹表、发现输出）与弹药架的 `belt_definition` 没有一一对应关系，自动迁移只能靠猜。条目保留原样，作者决定删掉还是按新类型重建（`ops.subsystem.deleteSubsystem` 与 `renameSubsystem` 都不需要类型元数据，未知类型的条目也能删、能改名）。

**无损改名的解码别名**：`machine_max:track_drive` 是上游 `SubsystemKinds` 的遗留类型别名，语义与 `machine_max:track_driver` 完全相同。`core/subsystem_aliases.js` 集中登记该别名与内置旧型号 ID `machine_max:track_drive_heavy` → `machine_max:track_driver_heavy`：`Codec.dispatch` 的 `aliases` 让严格与宽松两个子系统 Codec 在 decode 时归一为规范类型、encode 始终输出规范 ID，规范登记表仍只有 26 条；`TrackDriverCodec` 对 `definition` 字段的旧内置 ID 做同样的双向归一（自定义定义 ID 不改写），所以导入旧 part JSON 时也会得到规范值；`core/config.js` 的 `normalizeLegacyPlaceholders` 在工程加载时同时规范化类型与内置旧型号 ID，原文不被修改。它不属于退役类型，不登记进 `RETIRED_TYPES`，校验与导出看到的已是规范值；真正未知或已退役的类型仍走上两段的保留与拦截。

**测试**：`test/core/config.test.js`（加载保留 + 严格链路不回退）、`test/codec/codec_contract.test.js`（两个实例的严格性差异与已登记类型等价）、`test/core/validation_types.test.js`（问题码与文案）、`test/services/export.test.js`（闸门与去重），见 §11 #28。

#### 15.4 读盘的宽容解码：非法数据不挡加载

工程文件是信任边界外的输入（作者手改、更早的插件写、第三方工具生成）。任何一处类型不对都不该让工程打不开：`loadConfig()` 在「零件定义」模式的 `onSelect` 里调用，解码一抛错，整个模式就进不去。

**分层**（`doc/load.js`）：

| 函数 | 链路 | 行为 |
|---|---|---|
| `doc/load.js#decodePart` | 读盘（`utils/persistence.js` → `migrateIfNeeded(config, { decodePart })`） | 逐层剥离解不出来的条目，其余照常走 codec 补默认值；剥掉的条目原样塞回，问题只记日志 |
| `doc/shapes.js#decodeStrict` | 写入（导入 part JSON、`projectIn`） | 解不出来就拒绝写入 |

剥离粒度按容器走（`fieldSpecs.getContainers`：`variants` / `sub_parts` / `hit_boxes` / `interact_boxes` / `connectors` / `subsystems`）：一个坏碰撞箱只保留它自己，父级子零件仍拿到默认值。容器本身不是对象（`hit_boxes: []`）、`element_markers` 不是对象、`parts[x]` 不是对象，都按同样的方式整块保留。

简写形态（`variants.model` 是字符串、`sub_parts` 的 key 不含 `.` / `:`）整块交给 codec，不逐条遍历——判定与 `Codec.either` 的启发式一致，逐条走会把单变体简写当成变体名。

**非法值怎么让人看见**：加载只保留、不修复，报告交给校验：

- `doc/validate.js` 的值校验在 `collectIssues` 之外独立跑（`services/issues.js` 合并两者）。容器不是对象会被判 `type_mismatch`；因此「加载保留 + 校验报错」是配对的，不能只留一半。
- `services/validate.js` 遍历时不再假设 `parts[x]` / `variants[x]` / `sub_parts[x]` / 容器是对象，坏节点各自报一条可定位的问题，不抛异常。
- 导出闸门在这份清单之外再做一次编码试跑（§4.3），闸门放行的数据一定写得出文件。
- **不改掉就无法导出**：`canExport` 里既有 schema 值错误、也有业务错误与试跑错误，任一 error 都让 `export_dialog` 保持打开。

**为什么保留原件而不是自动填一个合法值**：自动填值等于替作者改数据——`mass: "25"` 到底该是 25、250 还是别的，插件猜不出来；静默覆盖还会让「原本写错了什么」永久消失。保留原文 + 面板上可直接编辑的输入框 + 明确的错误信息，是唯一不丢信息的修法。宿主提供的「重置为默认值」不属于加载流程，需要时按条目显式触发。

**归一化只碰「空占位」**：`normalizeLegacyPlaceholders` 把 `null` / `"null"` / **空数组**当「未配置」处理（`''` / `{}`）；有内容的数组原样留着，由校验报错——把数组换成 `{}` 等于把作者的数据删掉。

**测试**：`test/doc/load.test.js`（粒度、保留、简写 parity）、`test/core/config.test.js`（默认与注入解码器两条路）、`test/services/issues.test.js`（合并清单、容器形状、编码试跑）、`test/doc/validate.test.js`（容器类型错），见 §11 #29。

---

## 16. 风险与回滚

| 风险 | 对策 |
|---|---|
| 子零件 key 迁移改变模组侧可见名称（存档/引用可能按名匹配） | 仅迁移非规范 key；中文名改 `legacy_<n>` 并在迁移报告中保留原名；`_lastMigration` 明细 + 加载后确认；迁移前自动生成一份 `.mm_project.json.bak`（`services/pack` 提供） |
| 删除 WIP 类型或上游退役类型后，含这些类型的存量工程无法解析 | 加载链路用 `SubsystemLoadCodec` 原样保留条目（工程照常打开、能进零件定义模式）；校验报 `subsystem_type_unknown`，导出闸门按 `unknown_type` 拦住；不自动剔除、不自动换算（§15.3） |
| 工程里有类型不对的字段（`mass: "25"`、`hit_boxes: []`）导致整个工程打不开 | 读盘走 `doc/load.js` 的宽容解码：坏条目原样保留、其余照常补默认值（§15.4）；`collectAllIssues` 把 schema 值问题与业务问题并成一份清单，面板 / Blockbench 原生校验都能看到，修好之前 `canExport` 不放行 |
| 旧哨兵 `part`/`subpart`/`vehicle` 变成未知目标错误 | D19 的明确选择：不告警、不迁移；导出闸门拦住，用户改成 `local`/`global` 或真实节点 key |
| 严格配置引用会拒绝手工写的悬空目标 | `errors[]` 带完整 path 与候选值；`mode:'replace'` 可先修引用再导入；MCP 返回 `unresolved_config_ref` 提示 |
| 删除计算属性写入后，存量「标记有、配置无」不再自动补建 | §15 的 load-time repair + 面板显式按钮 + `setField` 的 `ensure` |
| 整件替换丢字段 | `reset_fields` / `dropped_fields` 回传 + 工具描述明示 |
| 导出闸门改变现有行为（从「总是成功」到「被拦」） | P3 单独 commit；先跑一次全量校验看现有工程有多少 error |
| 批量导入撤销粒度回退 | **已修（0.5.5，docs/15）**：`importParts` 把冲突决议提前到开记录之前，整批一次 `runConfigEdit`，无嵌套 |
| 端口未注入（早于 `plugin.js onload`） | 端口默认空实现 + `assertPorts()` 在 ops 入口做一次软检查 |
| required 空串/空 map 在导出时仍是 `''`/`{}`，若绕过 `canExport` 直接调 generator，会产出空 required 值（`definition:''` 不是合法 ResourceLocation） | 导出只有一个入口 `services/export.js`；generator 不在 `ui/menu` 直接调用；P3 验收里加「直接调用 generator 的测试必须失败」 |
| required map `emitEmpty` 让输出从「省略」变成 `{}`，可能与旧内容包逐字节不同 | 语义等价（schema required）；P3 用「旧工程导出 → 再导入 → 再导出」做 round-trip 对比，不要求与旧版本逐字节一致 |
| `power_outputs` 的 key 清理/改名新增引用面 | 先补测试（删除/重命名 transmission 的目标），再改 `refs`；第 13 行单独 review |
| 整件替换先清 marker，后续写入异常导致 marker 丢失 | 所有校验 / 引用解析在 `runConfigEdit` 之前完成；`clearScope` + 节点写入 + `set(plan)` 同步执行，异常由 `runConfigEdit` 的快照回滚一起恢复 |
| connector marker 迁移多解产生大量 warning | `_lastMigration.marker_refs` 按 `(partId, variantName, uuid)` 去重，加载后汇总一次 toast；warning 不阻塞加载 |
| 存量不安全 `partId` 被 `key_reserved` 阻断导出 | 不静默改名；导出前给出明确 path 与 hint，用户重建零件；`isSafePartId` 在导出管线二次断言，避免绕过闸门写文件 |
| 子零件 key 迁移在 128 字符边界截短，可能产生新的碰撞 | `uniqueSubPartKey` 截短后再查 `used`；迁移报告记录 `reason:'collision'`，加载后一次性确认 |
| 第三轮新增的 `validateTree` 与 `collectIssues` 重复报同一问题 | 统一 `Problem.path.field` 后按 **scope / partId / variantName / subPartKey / itemKey / field** 去重（§4.3），不再按 `path + code`；P3 测试断言 `definition:''` 只出一条 |
| P2/P3 交叉改动同一批文件 | P2 只碰「写配置」，P3 只碰「副作用」 |

---

## 17. 参考资料

- 撤销：[docs/11](./11-接入Blockbench原生撤销.md) · MCP：[docs/12](./12-MCP工具接入.md)
- Codec：[docs/08](./08-序列化反序列化-Codec体系重构.md) / [src/codec/AGENTS.md](../src/codec/AGENTS.md)
- 校验：[docs/10](./10-校验与错误提示重构实现计划.md) / [src/services/validate.js](../src/services/validate.js)
- 上游 schema：`../../Machine-Max/src/main/resources/spark_modules/Machine-Max_Builtin/machine_max/docs/zh_cn/schemas/`
- 现有整件通道：[src/import/drag_import.js](../src/import/drag_import.js) + [src/import/bone_resolver.js](../src/import/bone_resolver.js)
- 模组侧信号解析：[ISignalSender.java](../../Machine-Max/src/main/java/io/github/sweetzonzi/machine_max/common/mech/signal/ISignalSender.java)（`local` / `global` 的唯一依据）
