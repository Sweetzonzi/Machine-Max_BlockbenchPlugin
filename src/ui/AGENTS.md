# AGENTS.md — src/ui/（用户界面层）

## 概览

Vue 2 属性面板 + BarMenu + 导出对话框。重构前 `App.vue.js` 为 1035 行单体文件，现已拆分为多个独立模块。

## 结构

```
src/ui/
├── App.vue.js              # 主 Vue 2 面板（约1844行，mm-main-panel；字段编辑统一走 ops.setField，计算属性只读）
├── SubPartPanel.vue.js     # 子零件属性子组件（289行）
├── HitBoxPanel.vue.js      # 碰撞箱属性子组件（118行）
├── SignalFlowPanel.vue.js  # 信号流图可视化面板（579行）
├── KeyNameEditor.vue.js    # 两段式键名编辑（命名空间 + 名称，四面板共用）
├── tag_dialog_helper.js    # 标签对话框辅助模块（222行）
├── menu.js                 # BarMenu 注册与菜单入口（319行）
├── components/             # 共享 Vue 组件 / mixin
│   ├── field_issues.js             # 终端字段校验标注 mixin（fieldClass / fieldLevel，只标红不显示原因）
│   ├── definition_viewer.js        # 通用只读定义查看器（5 个"查看定义"入口共用）
│   ├── SignalTargetEditor.vue.js   # 信号目标编辑器（三面板复用）
│   ├── RuleListEditor.vue.js       # 有序规则表编辑器（schema oneOf 驱动，basic_ai 目标关系表）
│   ├── LocatorPicker.vue.js        # 定位器选择（输入框 + datalist + 自由文本）
│   └── KeyValueEditor.vue.js       # 键值对编辑器
├── export/                 # 导出对话框（管线已在 services/）
│   └── export_dialog.js    # showExportDialog / showPackSettingsDialog
├── dialogs/                # 对话框子组件（由 menu.js 调用）
│   ├── icon_generator_dialog.js # 生成图标：设置 → 预览 → 写入
│   ├── aging_texture_dialog.js # 多源涂装做旧生成：三强度 / seed / 载具截图预览 / 加入纹理列表 / 导出 PNG
│   ├── pack_setup_dialog.js    # 内容包设置向导主入口（转发拆分模块）
│   ├── pack_create_dialog.js   # 创建新内容包
│   ├── pack_open_dialog.js     # 打开已有内容包（+ 按 meta.dependencies 静默解析依赖）
│   ├── dependency_editor.js    # 依赖路径编辑 + 管理对话框（链式解析在 services/pack.js）
│   ├── part_dialogs.js         # 新建零件 / 项目管理（工具栏·面板·右键菜单共用）
│   ├── pack_common.js          # 内容包对话框公共工具（applyPackPath：校验 + 解析依赖 + 一次写入）
│   ├── subsystem_dialog.js     # 子系统型号查看对话框（只读）
│   ├── connector_dialog.js     # 连接点定义查看对话框（只读）
│   ├── material_dialog.js      # 材质定义查看对话框（只读）
│   ├── projectile_dialog.js    # 投射物定义查看对话框（只读）
│   └── control_group_dialog.js # 控制组预设查看对话框（只读）
└── panels/                 # HTML 模板（编译时常量）
    ├── part_definition_panel.html  # 主面板模板 → TEMPLATE_PART_PANEL
    ├── sub_part_panel.html         # 子零件模板 → TEMPLATE_SUB_PART_PANEL
    ├── hit_box_panel.html          # 碰撞箱模板 → TEMPLATE_HIT_BOX_PANEL
    ├── subsystem_panel.html        # 子系统面板 → TEMPLATE_SUBSYSTEM_PANEL
    ├── connector_panel.html        # 连接点面板 → TEMPLATE_CONNECTOR_PANEL
    ├── interact_box_panel.html     # 交互区面板 → TEMPLATE_INTERACT_BOX_PANEL
    └── key_name_editor.html        # 键名编辑控件 → TEMPLATE_KEY_NAME_EDITOR
```

## 查找指引

| 任务 | 文件 | 说明 |
|------|------|------|
| 修改属性面板布局 | `App.vue.js` + `panels/*.html` | Vue 2 组件树: mm-main-panel → mm-sub-part-panel, mm-hit-box-panel, mm-signal-flow-panel |
| 修改子零件面板 | `SubPartPanel.vue.js` + `sub_part_panel.html` | 骨骼范围、物理属性、碰撞箱列表 |
| 修改碰撞箱面板 | `HitBoxPanel.vue.js` + `hit_box_panel.html` | 碰撞箱尺寸、材质覆写 |
| 修改信号流图面板 | `SignalFlowPanel.vue.js` | SVG 力导向图，数据来自 `lib/signal_graph.js`。边按字段分四类：信号（灰）/ 控制（绿）/ 动力（橙）/ 转速（蓝），另有**发现**（紫、虚线）——`*_discovery_targets` 是只读握手（上游 `resolveViewpoints` / `resolveTargets` 只按名字查终端），不写信号槽也不下发命令，`_edgeTypeForField` 单列一类 |
| 修改键名 / 命名空间编辑 | `KeyNameEditor.vue.js` + `panels/key_name_editor.html` | `<mm-key-name-editor type=… :key-value=…>`；命名空间与名称分两段，只 emit `name-change(oldKey, newKey)` |
| 修改标签对话框 | `tag_dialog_helper.js` | `showAddTagDialog(vm, variant)` — 标签 CRUD + 颜色哈希 |
| 添加新工具栏动作 | `menu.js` → `registerMachineMaxMenu()` | 菜单是纯对象 `{name, icon, click}` — Blockbench 中无 MenuItem 类 |
| 接线导出 | `../services/export.js` → `executeExport()` | 串联 6 个生成器 + codec 编码 → 通过 `file_writer.js` 写入；对话框只消费统计结果 |
| 添加设置字段 | `export/export_dialog.js` → `showPackSettingsDialog()` / `showExportDialog()` | 两个对话框都带「工程缩放」数字字段（`config.scale`，缺省 1.0），`onConfirm` 里经 `ops.setProjectScale` 写入（撤销边界在 ops 内）；新增设置照此在 form 里加字段 |
| 内容包对话框 | `dialogs/pack_setup_dialog.js` | 向导主入口，转发 create/open/dependency 三个拆分模块 |
| 打开已有内容包 | `dialogs/pack_open_dialog.js` | 调 `pack_common.applyPackPath(strict:true)`：校验 meta → 按 `meta.dependencies` 在包父目录解析依赖 → 路径 + 依赖一次写入；未解析到的 id 弹 warning toast 让用户手动选 |
| 新建零件 / 项目管理对话框 | `dialogs/part_dialogs.js` | 工具栏·面板·右键菜单共用；新建零件走 `ops.createPart`，项目管理改路径走 `pack_common.applyPackPath(strict:false)`（同样解析依赖） |
| 生成图标 | `dialogs/icon_generator_dialog.js` | 设置 → 预览 → 写入；预览只渲染，写入后调 `ops.setPartIcons` |
| 生成做旧贴图 | `dialogs/aging_texture_dialog.js` | 第一张源涂装从 Cube 面绑定自动识别；列表选中项只有在已绑定时才优先，无需额外点选。对话框内只勾选追加替换涂装。Cube 表面采样后生成 16 阶段；通过临时原生贴图层和图标离屏渲染预览当前模型，不依赖零件定义；确认后加入普通可编辑 Texture，不自动绑定 Cube；独立菜单命令从当前画布导出 PNG |
| 定义查看对话框 | `components/definition_viewer.js` | `showDefinitionViewer()` — 5 个"查看定义"入口共用；列表 + 来源徽标 + 只读标记 + 统计条 |
| 信号目标编辑器 | `components/SignalTargetEditor.vue.js` | SubsystemPanel / ConnectorPanel / InteractBoxPanel 复用；频道增删改、目标过滤去重。候选来自 `utils/signal_target_options.buildSignalTargetOptions(subParts, ns, currentSpKey)`，作用域是**整个变体**（跨子零件候选的 label 追加 ` · <子零件短名>`），交互区不进候选（只发不收）。`power_output` / `power_outputs` 的候选走同文件的 `buildPowerTargetOptions`（只含当前子零件、无 `local`/`global`），由 `SubsystemPanel` 的 `powerTargetOptions` prop 传入 |
| 有序规则表编辑器 | `components/RuleListEditor.vue.js` | 字段 spec 是「数组 + `items.oneOf`」时用它（当前只有 basic_ai 的 `orient`）。判别值 / 公共列 / 每支参数由 `doc/rule_spec.js` 从 `field_specs` 派生，数组操作在 `lib/rule_edit.js`（切分支整行重建，从结构上排除参数叠加）。组件只吃数组、只吐数组，容器（`orient`）与写回由面板负责；「未配置」与「空表」语义相反，两种状态分开显示。**不要再给这类字段加 JSON 输入** |
| 终端字段校验标注 | `components/field_issues.js` | App 按 `byItem` / `bySubPart` / `byPartVariant` 切片传 `issue-list`；面板用 `fieldClass(field)` 标红，不显示原因文案。规则表按子路径 `field.rulesKey.<i>` 做行级标注 |
| 定位器选择 | `components/LocatorPicker.vue.js` | 输入框 + datalist 提示 + 自由文本；不存在的值标红/黄但不拦截输入 |
| 修改面板样式 | `../styles/mm_mode.css` | 所有类以 `mm-` 为前缀；CSS 自定义属性用于主题 |
| 修复 Vue 响应式错误 | `App.vue.js` | 使用 `this.$set(obj, key, val)` 处理嵌套变更 |

## 约定

- **Vue 2 $set 必用**: 始终使用 `this.$set()` / `this.$delete()` 处理嵌套对象/数组变更。直接 `array.push()` / `obj.prop = val` 在 Vue 2 中静默失效。
- **事件生命周期**: `Blockbench.on()` 返回清理函数——保存返回值并在 `beforeDestroy()` 中调用。
- **模板常量**: `TEMPLATE_PART_PANEL`、`TEMPLATE_SUB_PART_PANEL`、`TEMPLATE_HIT_BOX_PANEL` 是 esbuild `define` 全局变量——永远不要 `require()` 它们。修改后需 `npm run build`。
- **对话框模式**: 所有交互使用 `new Dialog({id, title, form, onConfirm}).show()` — 需要 `.show()` 链式调用。
- **对话框不做业务逻辑（撤销）**: `onConfirm` 里只收集输入、调用 `src/ops/` 的操作函数、处理 `{ok,error}` 与提示；
  **不要**在对话框回调里直接改配置，也不要在这里包 `runConfigEdit`——撤销边界在操作函数内部，
  这样同一个动作从工具栏/面板/右键菜单/MCP 触发都自带撤销。
- **标签调色板**: `_hashTagColor()` 通过哈希将标签映射到 8 种 CSS 颜色之一——可能存在碰撞。
- **配置访问**: 始终通过 `getConfig()` 从 `utils/persistence.js` 获取，不要直接读取 `Project.machine_max_plugin`。
- **字段提交点（撤销）**: 模板不要用 `v-model` 直接绑配置字段（`v-model` 绕过 methods，撤销快照会拿到改完之后的值）。
  改用 `:value` / `:checked` + `@change`，调用 `ops.setField(config, { path, value, coalesce? })`；输入框优先 `@change`（失焦/回车提交）。
- **面板不直写配置**: `SubsystemPanel` / `ConnectorPanel` 的列表/字典编辑只构造新值并 emit `field-change`，由 App 统一写；不要 `$set(this.config, …)`。
- **键名编辑统一用 `<mm-key-name-editor>`**: 传 `type` + `:key-value`，只 emit `name-change(oldKey, newKey)`，迁移由 ops 的 `rename*` 完成。命名空间由创作者编辑，可跨包引用 `machine_max` 共享词条，只校验格式；候选表（`machine_max` + 本包 + 各依赖包）来自 `content_pack_manager.namespaceCandidates()`。新建实体的默认命名空间是 `machine_max`（`core/naming.js` 的 `DEFAULT_NAMESPACE`），不要在各面板里自己拼 `type + '.' + namespace`。
- **计算属性只读**: computed 里不得 `$set` / `$delete` 配置；缺失条目由 `loadConfig.repairMarkerConfigs` 补建，运行时用「创建配置」按钮走 `ops.mark*`。
- **变更事件订阅一次**: `App.vue.js` mounted 订阅 `mm_config_changed` → 同步 `_uiState.activePartId/activeVariantName` + `refreshOutlinerIcons()` + `markerVersion.v++` + `scheduleSave()`（`persist:false` 时跳过落盘）；`beforeDestroy` 里清理。
- **落盘**: 字段/结构动作不直接 `saveConfig()`；由事件触发 300ms 防抖。只有 `Blockbench.on('save')`（Ctrl+S）与导出完成保留同步 `saveConfig()`。
- **不再新用 `wrapMethodMap`**: 字段/结构动作都由 ops 内部开撤销；旧手工包装仅作为过渡保留。
- **撤销记录标签**: `ops.setField` 默认按路径生成；需要更可读时传 `label`。

## 反模式

- **直接数组变更** 而不使用 `$set`: `array.push()`, `array.splice()`, `array.length = 0`
- **保存无错误边界**: 事件订阅里的 `scheduleSave` 由 `persistence` 统一兜底；不要在 UI 里裸调 `saveConfig()` 后假设一定写盘成功。
- **回退模板掩盖错误**: `typeof TEMPLATE_XXX !== 'undefined' ? TEMPLATE_XXX : '<p>...</p>'` — 若运行时模板缺失，会静默显示损坏的 UI 而非抛出错误
- **直接调用 `MenuBar.addMenu`**: Blockbench 5.0.7 已移除该 API；`new BarMenu` 构造时已写入 `MenuBar.menus`，注册后调用 `MenuBar.update()` 重建菜单栏。直接调用会抛 `TypeError` 并中断 `onload`，连带 MCP 工具注册不执行。
