/**
 * 子系统类型注册表（统一数据源）
 *
 * 每个条目的 dynamicFields 定义了该子系统类型的动态属性字段列表，
 * 与 Java 端 common/mech/subsystem/attr/dynamic_attr/ 下各 *SubsystemAttr
 * 类的 RecordCodecBuilder 一一对应。
 *
 * 面板、导出过滤器、创建对话框均透过本模块提供的 API 读取字段定义，
 * 新增类型只需在本数组末尾追加一条，无需修改任何其他文件。
 */

/**
 * 子系统类型元数据条目结构：
 * {
 *   id: 'machine_max:engine',           // 类型 ID，与 Java SubsystemTypes 枚举 + 资源位置对应
 *   displayName: '发动机',               // 中文显示名
 *   category: 'power',                  // 分类：power | control | utility | experimental
 *   dynamicFields: [{                   // 动态属性字段描述符列表
 *       field: string,                  //   JSON 键名，与 Java RecordCodecBuilder.fieldOf() 一致
 *       label: string,                  //   面板中文标签
 *       editor: string,                 //   编辑器类型（见 EDITOR_LABELS）
 *       required: boolean,              //   Java 端 fieldOf（必填）或 optionalFieldOf（可选）
 *       defaultValue: any,              //   创建实例时的默认值
 *       options: string[],              //   (仅 editor === 'enum_selector') 可选值列表
 *   }],
 *   modules: [{                         // (仅模块化子系统) 耐久模块清单，与 Java defineModules() 一致
 *       name: string,                   //   JSON 模块名，也是碰撞箱 module 字段的合法取值
 *       label: string,                  //   面板中文标签
 *       critical: boolean,              //   归零是否判整机摧毁
 *       optional: boolean,              //   型号定义里可省略该模块（省略即不存在）
 *   }],
 * }
 */

var SUBSYSTEM_TYPES = [
    // ===== power 分类 =====
    {
        id: 'machine_max:engine',
        displayName: '发动机',
        category: 'power',
        dynamicFields: [
            { field: 'definition',    label: '型号定义',      editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'power_output',  label: '功率输出目标',  editor: 'power_target',        required: true,  defaultValue: '' },
            { field: 'speed_outputs', label: '转速信号输出',  editor: 'signal_targets',       required: false, defaultValue: { engine_speed: ['global', 'local'] } },
        ],
    },
    {
        id: 'machine_max:motor',
        displayName: '电动机',
        category: 'power',
        dynamicFields: [
            { field: 'definition',    label: '型号定义',      editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'power_output',  label: '功率输出目标',  editor: 'power_target',        required: true,  defaultValue: '' },
            { field: 'speed_outputs', label: '转速信号输出',  editor: 'signal_targets',       required: false, defaultValue: { motor_speed: ['local', 'global'] } },
        ],
    },
    {
        id: 'machine_max:gearbox',
        displayName: '变速箱',
        category: 'power',
        dynamicFields: [
            { field: 'definition',    label: '型号定义',     editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'power_output',  label: '功率输出目标', editor: 'power_target',        required: true,  defaultValue: '' },
            { field: 'gear_outputs',  label: '挡位信号输出', editor: 'signal_targets',       required: false, defaultValue: { gear: ['local', 'global'] } },
            { field: 'clutch_outputs', label: '离合信号输出', editor: 'signal_targets',      required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:transmission',
        displayName: '分动箱',
        category: 'power',
        dynamicFields: [
            { field: 'definition',    label: '型号定义',     editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'power_outputs', label: '功率输出分配', editor: 'power_outputs_map',    required: true,  defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:track_driver',
        displayName: '履带驱动',
        category: 'power',
        dynamicFields: [
            { field: 'definition',    label: '型号定义',     editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'connector',     label: '关联连接点',   editor: 'connector_selector',  required: true,  defaultValue: '' },
            { field: 'speed_outputs', label: '履带速度输出', editor: 'signal_targets',       required: false, defaultValue: { track_speed: ['local', 'global'] } },
            { field: 'force_outputs', label: '履带驱动力输出', editor: 'signal_targets',     required: false, defaultValue: { track_force: ['local', 'global'] } },
        ],
    },
    // ===== control 分类 =====
    {
        id: 'machine_max:car_controller',
        displayName: '车辆控制器',
        category: 'control',
        dynamicFields: [
            { field: 'definition',       label: '型号定义',      editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'control_outputs',  label: '控制信号输出',  editor: 'signal_targets',      required: true,  defaultValue: { car_control: [] } },
            { field: 'speed_outputs',    label: '速度信号输出',  editor: 'signal_targets',      required: false, defaultValue: { vehicle_speed: ['local', 'global'] } },
            { field: 'throttle_outputs', label: '油门信号输出',  editor: 'signal_targets',      required: false, defaultValue: { throttle: ['local', 'global'] } },
            { field: 'steering_outputs', label: '转向信号输出',  editor: 'signal_targets',      required: false, defaultValue: { steering: ['local', 'global'] } },
            { field: 'brake_outputs',    label: '刹车信号输出',  editor: 'signal_targets',      required: false, defaultValue: { brake: ['local', 'global'] } },
            { field: 'handbrake_outputs',label: '手刹信号输出',  editor: 'signal_targets',      required: false, defaultValue: { handbrake: ['local', 'global'] } },
        ],
    },
    {
        id: 'machine_max:motorbike_controller',
        displayName: '摩托车控制器',
        category: 'control',
        dynamicFields: [
            { field: 'definition',       label: '型号定义',      editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'control_outputs',  label: '控制信号输出',  editor: 'signal_targets',      required: true,  defaultValue: { car_control: [] } },
            { field: 'speed_outputs',    label: '速度信号输出',  editor: 'signal_targets',      required: false, defaultValue: { vehicle_speed: ['local', 'global'] } },
            { field: 'throttle_outputs', label: '油门信号输出',  editor: 'signal_targets',      required: false, defaultValue: { throttle: ['local', 'global'] } },
            { field: 'steering_outputs', label: '转向信号输出',  editor: 'signal_targets',      required: false, defaultValue: { steering: ['local', 'global'] } },
            { field: 'brake_outputs',    label: '刹车信号输出',  editor: 'signal_targets',      required: false, defaultValue: { brake: ['local', 'global'] } },
            { field: 'handbrake_outputs',label: '手刹信号输出',  editor: 'signal_targets',      required: false, defaultValue: { handbrake: ['local', 'global'] } },
        ],
    },
    {
        id: 'machine_max:track_controller',
        displayName: '履带控制器',
        category: 'control',
        dynamicFields: [
            { field: 'definition',      label: '型号定义',      editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'control_outputs', label: '控制信号输出',  editor: 'signal_targets',      required: true,  defaultValue: { car_control: [] } },
            { field: 'speed_outputs',   label: '速度信号输出',  editor: 'signal_targets',      required: false, defaultValue: { vehicle_speed: ['local', 'global'] } },
        ],
    },
    // ===== utility 分类 =====
    {
        id: 'machine_max:joint_driver',
        displayName: '动画关节执行器',
        category: 'utility',
        // 型号定义里的 axes / rotation_order 决定驱动哪些轴；安装级只挑型号与高级连接点
        dynamicFields: [
            { field: 'definition', label: '型号定义',   editor: 'definition_selector', required: true, defaultValue: '' },
            { field: 'connector',  label: '关联连接点', editor: 'connector_selector',  required: true, defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:coupler',
        displayName: '锁扣',
        category: 'utility',
        // 主动端是一个高级连接点；被动端不配置，运行时按几何发现同载具内最近的兼容简单端。
        // 吸附/锁止范围与分离冲量在型号定义的静态属性里；state_outputs 是可选的扣合状态信号。
        dynamicFields: [
            { field: 'definition', label: '型号定义',   editor: 'definition_selector', required: true, defaultValue: '' },
            { field: 'connector',  label: '关联连接点', editor: 'connector_selector',  required: true, defaultValue: '' },
            { field: 'state_outputs', label: '扣合状态输出', editor: 'signal_targets', required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:wheel_driver',
        displayName: '轮胎驱动器',
        category: 'utility',
        dynamicFields: [
            { field: 'definition',             label: '型号定义',        editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'connector',              label: '关联连接点',      editor: 'connector_selector',  required: true,  defaultValue: '' },
            { field: 'roll_speed_outputs',     label: '滚动速度信号输出',editor: 'signal_targets',      required: false, defaultValue: {} },
            { field: 'steering_angle_outputs', label: '转向角度信号输出',editor: 'signal_targets',      required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:seat',
        displayName: '座位',
        category: 'utility',
        dynamicFields: [
            { field: 'definition',              label: '型号定义',          editor: 'definition_selector',   required: true,  defaultValue: '' },
            { field: 'locator',                 label: '关联定位器',        editor: 'locator_selector',      required: false, defaultValue: '' },
            { field: 'control_group_preset',    label: '控制组预设',        editor: 'control_group_selector', required: false, defaultValue: '' },
            { field: 'passenger_num_outputs',   label: '乘客数信号输出',    editor: 'signal_targets',        required: false, defaultValue: { passenger_num: ['local', 'global'] } },
            { field: 'camera_discovery_targets', label: '摄像机发现握手目标', editor: 'signal_targets',      required: false, defaultValue: {} },
            { field: 'loader_discovery_inputs', label: '装载方发现频道', editor: 'channel_list', required: false, defaultValue: [] },
            { field: 'interact_inputs',         label: '额外交互输入频道', editor: 'channel_list', required: false, defaultValue: [] },
            { field: 'dismount_locators',       label: '下车定位器（按优先级）', editor: 'locator_list', required: false, defaultValue: [] },
            // 目标获取能力的安装级覆盖（上游可选对象，null = 沿用型号定义；型号也没有则纯观察）。
            // 新建 / 未覆盖时不预置能力；面板勾选后才写入完整覆盖块。
            { field: 'targeting',               label: '目标获取能力覆盖', editor: 'viewpoint_targeting_editor', required: false, defaultValue: null },
        ],
    },
    {
        id: 'machine_max:light',
        displayName: '灯光',
        category: 'utility',
        dynamicFields: [
            { field: 'definition',       label: '型号定义',   editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'locator',          label: '光源定位器', editor: 'locator_selector',    required: true,  defaultValue: '' },
            // 可选：缺省 false 时只随刚体运动；true 时按画出来的那一帧骨骼采样
            { field: 'follow_animation', label: '跟随骨骼动画', editor: 'boolean_toggle', required: false, defaultValue: false },
        ],
    },
    {
        id: 'machine_max:item_storage',
        displayName: '物品存储',
        category: 'utility',
        dynamicFields: [
            { field: 'definition', label: '型号定义', editor: 'definition_selector', required: true,  defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:basic',
        displayName: '基础（无额外面板）',
        category: 'utility',
        dynamicFields: [
            { field: 'definition', label: '型号定义', editor: 'definition_selector', required: true,  defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:reactive_armor',
        displayName: '爆反附加装甲',
        category: 'utility',
        // 灵敏度阈值 trigger_penetration 在型号定义的静态属性里，安装级只有型号
        dynamicFields: [
            { field: 'definition', label: '型号定义', editor: 'definition_selector', required: true,  defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:warhead',
        displayName: '弹头',
        category: 'utility',
        // 引信阈值（min_impact_speed / trigger_load / delay）、装药效果与手动起爆频道
        // 都在型号定义的静态属性里，安装级只有型号。碰撞箱按 module 指定哪些面是引信：
        // 只有 module = fuze 的面能触发，装药是 charge，两块都是关键模块。
        modules: [
            { name: 'fuze',   label: '引信', critical: true,  optional: true },
            { name: 'charge', label: '装药', critical: true,  optional: false },
        ],
        dynamicFields: [
            { field: 'definition', label: '型号定义', editor: 'definition_selector', required: true,  defaultValue: '' },
        ],
    },
    // ===== experimental 分类 =====
    {
        id: 'machine_max:camera',
        displayName: '可转镜头',
        category: 'experimental',
        dynamicFields: [
            { field: 'definition', label: '型号定义',     editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'locator',    label: '摄像机定位器', editor: 'locator_selector',    required: false, defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:turret_driver',
        displayName: '炮塔',
        category: 'experimental',
        dynamicFields: [
            { field: 'definition',       label: '型号定义',    editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'connector',        label: '关联连接点',  editor: 'connector_selector',  required: true,  defaultValue: '' },
            { field: 'rotation_outputs', label: '角度反馈输出',editor: 'signal_targets',       required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:weapon_controller',
        displayName: '武器控制器',
        category: 'experimental',
        dynamicFields: [
            { field: 'definition',       label: '型号定义',       editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'control_outputs',  label: '控制信号输出',   editor: 'signal_targets',       required: false, defaultValue: { weapon_control: [] } },
            { field: 'camera_discovery_targets', label: '视点发现握手目标', editor: 'signal_targets', required: false, defaultValue: {} },
            { field: 'first_hud_layout', label: '第一人称 HUD 布局', editor: 'text_input',        required: false, defaultValue: 'machine_max:empty' },
            { field: 'third_hud_layout', label: '第三人称 HUD 布局', editor: 'text_input',        required: false, defaultValue: 'machine_max:empty' },
            { field: 'scope_hud_layout', label: '瞄准镜 HUD 布局',   editor: 'text_input',        required: false, defaultValue: 'machine_max:empty' },
        ],
    },
    {
        id: 'machine_max:launcher',
        displayName: '发射器',
        category: 'experimental',
        // 炮管 / 炮闩是定义里的固定模块，电容由型号自行声明（laser 类才有）
        modules: [
            { name: 'barrel',    label: '炮管', critical: false, optional: false },
            { name: 'breech',    label: '炮闩', critical: true,  optional: false },
            { name: 'capacitor', label: '电容', critical: false, optional: true },
        ],
        dynamicFields: [
            { field: 'definition',     label: '型号定义',    editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'locator',        label: '发射点定位器', editor: 'locator_selector',    required: true,  defaultValue: '' },
            { field: 'fire_animation', label: '开火动画名',   editor: 'text_input',          required: false, defaultValue: 'fire' },
            { field: 'ammo_outputs',   label: '弹药反馈输出', editor: 'signal_targets',      required: false, defaultValue: {} },
            { field: 'ammo_discovery_targets', label: '装弹机查询', editor: 'signal_targets', required: false, defaultValue: {} },
            { field: 'loader_discovery_targets', label: '装填人员查询', editor: 'signal_targets', required: false, defaultValue: {} },
            { field: 'loader_time_multipliers', label: '装填岗位时间倍率', editor: 'channel_number_map', required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:sight',
        displayName: '固定炮镜',
        category: 'experimental',
        dynamicFields: [
            { field: 'definition', label: '型号定义',     editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'locator',    label: '瞄准镜定位器', editor: 'locator_selector',    required: false, defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:regen_ammo_rack',
        displayName: '再生弹药架',
        category: 'experimental',
        // 交付规格是逐实例的必填块：pattern 与 length 由面板的结构化编辑器写入，
        // 新建实例给一份空配弹（pattern 为空由完整性规则判错，直到作者填入弹种）
        dynamicFields: [
            { field: 'definition',            label: '型号定义', editor: 'definition_selector',  required: true,  defaultValue: '' },
            { field: 'belt_definition',       label: '交付规格', editor: 'belt_definition_editor', required: true,  defaultValue: { pattern: [], length: 1 } },
            { field: 'ammo_discovery_inputs', label: '供弹服务频道', editor: 'channel_list',      required: false, defaultValue: [] },
        ],
    },
    {
        id: 'machine_max:ammo_rack',
        displayName: '物品弹药架',
        category: 'experimental',
        // 物品往返尚未实现，实例上只有型号引用
        dynamicFields: [
            { field: 'definition', label: '型号定义', editor: 'definition_selector', required: true, defaultValue: '' },
        ],
    },
    {
        id: 'machine_max:ammo_loader',
        displayName: '自动装弹机',
        category: 'experimental',
        // 机构同时是发射器的提供方与弹药架的需求方：输入频道对外声明，
        // 查询表按子系统名指向上游弹药架
        dynamicFields: [
            { field: 'definition',            label: '型号定义',   editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'ammo_discovery_inputs', label: '供弹服务频道', editor: 'channel_list',      required: false, defaultValue: [] },
            { field: 'ammo_discovery_targets', label: '上游弹药架查询', editor: 'signal_targets', required: false, defaultValue: {} },
            { field: 'loader_discovery_targets', label: '装填人员查询', editor: 'signal_targets', required: false, defaultValue: {} },
            { field: 'loader_time_multipliers', label: '装填岗位时间倍率', editor: 'channel_number_map', required: false, defaultValue: {} },
        ],
    },
    {
        id: 'machine_max:basic_ai',
        displayName: '基础 AI',
        category: 'experimental',
        // 无人炮手在 2026-12 抽成 basic_ai：安装级除型号外只有平铺的瞄准输出表
        // （aim_outputs，与 control_outputs / rotation_outputs 同构）。
        // 目标关系表（orient.target_relations）在上游 2026-12-03 的改动里搬到型号的
        // 静态属性，安装项只选型号与接线——工程里没有这个字段，面板也不编辑它；
        // 存量工程里的旧值由 collectIssues 报 basic_ai_orient_legacy（warning，不导出）。
        // 上游记录驾驶族 / 常规输入族将来加为 move_outputs / regular_outputs，不新增
        // 嵌套层级；搜索/交战距离在型号静态属性里。
        dynamicFields: [
            { field: 'definition',  label: '型号定义',  editor: 'definition_selector', required: true,  defaultValue: '' },
            { field: 'aim_outputs', label: '瞄准输出',  editor: 'signal_targets',      required: false, defaultValue: {} },
        ],
    },
];

/** 按 id 索引的类型字典（构建时生成） */
var TYPE_MAP = {};
(function () {
    for (var i = 0; i < SUBSYSTEM_TYPES.length; i++) {
        TYPE_MAP[SUBSYSTEM_TYPES[i].id] = SUBSYSTEM_TYPES[i];
    }
})();

// =============================================================================
// 已退役类型
// =============================================================================

/**
 * 曾经发布、但已从 SUBSYSTEM_TYPES 移除的类型。
 *
 * 工程文件里可能还留着这些 id（加载时会原样保留，见
 * codec/codecs/subsystem_codec.js 的 SubsystemLoadCodec），校验据此给出
 * 「已退役 + 替代类型」的提示，面板据此显示中文名而不是一串 id。
 *
 * 只登记确实发布过的类型。拼写错误、来自更新版本的类型不在此列——那种情况
 * 归入「未知类型」。
 */
var RETIRED_TYPES = {
    'machine_max:regen_loader': {
        displayName: '再生装弹机（已退役）',
        detail: '上游把它拆成了弹药架 machine_max:regen_ammo_rack 与自动装弹机 machine_max:ammo_loader，' +
            '旧的配弹表与发现配置没有等价字段，无法自动换算',
        replacements: ['machine_max:regen_ammo_rack', 'machine_max:ammo_loader'],
    },
    'machine_max:lighting': {
        displayName: '灯光（旧类型名）',
        detail: '上游把类型 id 从 machine_max:lighting 改名成 machine_max:light，' +
            '字段不变（definition / locator），可直接把 type 改写成新 id',
        replacements: ['machine_max:light'],
    },
};

/**
 * 获取已退役类型的说明
 * @param {string} typeId - 类型 ID
 * @returns {{displayName: string, detail: string, replacements: string[]}|null} 未退役返回 null
 */
function getRetiredTypeInfo(typeId) {
    return RETIRED_TYPES[typeId] || null;
}

// =============================================================================
// 公共工具函数
// =============================================================================

/**
 * 获取指定子系统类型的完整元数据
 * @param {string} typeId - 类型 ID，如 'machine_max:engine'
 * @returns {Object|null} 元数据对象，未知类型返回 null
 */
function getTypeMeta(typeId) {
    return TYPE_MAP[typeId] || null;
}

/**
 * 获取所有子系统类型列表
 * @returns {Object[]} 全部类型条目数组（浅拷贝）
 */
function getAllTypes() {
    return SUBSYSTEM_TYPES.slice();
}

/**
 * 按分类筛选子系统类型
 * @param {string} category - 分类名
 * @returns {Object[]} 筛选后的类型条目数组
 */
function getTypesByCategory(category) {
    return SUBSYSTEM_TYPES.filter(function (t) { return t.category === category; });
}

/**
 * 获取所有类型按分类组织
 * @returns {Object} { power: [...], control: [...], utility: [...], experimental: [...] }
 */
function getTypesGroupedByCategory() {
    var result = { power: [], control: [], utility: [], experimental: [] };
    for (var i = 0; i < SUBSYSTEM_TYPES.length; i++) {
        var t = SUBSYSTEM_TYPES[i];
        if (result[t.category]) {
            result[t.category].push(t);
        }
    }
    return result;
}

/**
 * 获取指定子系统类型的动态属性字段描述符列表
 * @param {string} typeId - 类型 ID
 * @returns {Object[]} 字段描述符数组，未知类型返回空数组
 */
function getDynamicFields(typeId) {
    var meta = TYPE_MAP[typeId];
    return meta ? meta.dynamicFields.slice() : [];
}

/**
 * 获取指定子系统类型的耐久模块清单
 *
 * 只有模块化子系统（把耐久拆成若干模块的类型）才有条目；其余类型返回空数组，
 * 碰撞箱上的 module 字段对它们不生效。
 *
 * @param {string} typeId - 类型 ID
 * @returns {Object[]} 模块描述符数组（浅拷贝），非模块化或未知类型返回空数组
 */
function getModules(typeId) {
    var meta = TYPE_MAP[typeId];
    return (meta && meta.modules) ? meta.modules.slice() : [];
}

/**
 * 判断模块名是否是给定子系统类型声明的模块之一
 * @param {string} typeId - 类型 ID
 * @param {string} name - 碰撞箱 module 字段的取值
 * @returns {boolean} 该类型声明了这个模块时返回 true
 */
function hasModule(typeId, name) {
    var modules = getModules(typeId);
    for (var i = 0; i < modules.length; i++) {
        if (modules[i].name === name) return true;
    }
    return false;
}

/**
 * 获取模块名候选列表，供碰撞箱面板的 module 输入做补全
 * @param {string} typeId - 类型 ID
 * @returns {string[]} 模块名数组，非模块化类型返回空数组
 */
function getModuleNames(typeId) {
    return getModules(typeId).map(function (m) { return m.name; });
}

/**
 * 获取指定子系统类型的字段默认值对象（兼容旧接口 getTypeDefaults）
 * @param {string} typeId - 类型 ID
 * @returns {Object} 默认值对象（深拷贝，不包含 definition 和 type）
 */
function getTypeDefaults(typeId) {
    var fields = getDynamicFields(typeId);
    var result = {};
    for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        if (f.field === 'definition') continue;
        result[f.field] = JSON.parse(JSON.stringify(f.defaultValue));
    }
    return result;
}

/**
 * 获取指定子系统类型的特有字段列表（兼容旧接口 getTypeSpecificFields）
 * @param {string} typeId - 类型 ID
 * @returns {string[]} 字段键名数组
 */
function getTypeSpecificFields(typeId) {
    var fields = getDynamicFields(typeId);
    var names = [];
    for (var i = 0; i < fields.length; i++) {
        names.push(fields[i].field);
    }
    return names;
}

/**
 * 判断子系统类型是否需要选择定位器（locator）
 * @param {string} typeId
 * @returns {boolean}
 */
function needsLocator(typeId) {
    var fields = getDynamicFields(typeId);
    for (var i = 0; i < fields.length; i++) {
        if (fields[i].editor === 'locator_selector') return true;
    }
    return false;
}

/**
 * 判断子系统类型是否需要选择连接点（connector）
 * @param {string} typeId
 * @returns {boolean}
 */
function needsConnector(typeId) {
    var fields = getDynamicFields(typeId);
    for (var i = 0; i < fields.length; i++) {
        if (fields[i].editor === 'connector_selector') return true;
    }
    return false;
}

/**
 * 获取子系统类型需要显示信号编辑器字段名列表（兼容旧接口 signalOutputs）
 *
 * 返回 editor 为 signal_targets 或 power_target 或 power_outputs_map 的字段名，
 * 这些字段需要信号频道编辑器或目标选择器 UI。
 *
 * @param {string} typeId
 * @returns {string[]}
 */
function getSignalOutputFieldNames(typeId) {
    var fields = getDynamicFields(typeId);
    var result = [];
    for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        // 只有非 definition/非引用选择器的字段需要信号编辑器
        if (f.editor === 'signal_targets' || f.editor === 'power_target' || f.editor === 'power_outputs_map') {
            result.push(f.field);
        }
    }
    return result;
}

/**
 * 编辑器类型的中文标签
 */
var EDITOR_LABELS = {
    definition_selector: '型号定义选择器',
    locator_selector: '定位器选择器',
    locator_list: '定位器列表编辑器',
    connector_selector: '连接点选择器',
    power_target: '功率目标选择器',
    signal_targets: '信号频道编辑器',
    power_outputs_map: '功率输出映射编辑器',
    enum_selector: '枚举下拉菜单',
    text_input: '文本输入框',
    json_textarea: 'JSON 编辑框',
    channel_list: '服务频道列表编辑器',
    channel_number_map: '频道数值映射编辑器',
    belt_definition_editor: '交付规格编辑器',
    viewpoint_targeting_editor: '视点目标获取能力编辑器',
};

/**
 * 获取编辑器类型的中文标签
 * @param {string} editorType - 编辑器类型标识
 * @returns {string}
 */
function getEditorLabel(editorType) {
    return EDITOR_LABELS[editorType] || editorType;
}

/** 分类颜色映射 */
var CATEGORY_COLORS = {
    power: '#e67e22',
    control: '#3498db',
    utility: '#2ecc71',
    experimental: '#9b59b6',
};

/**
 * 获取类型在面板上的显示颜色
 * @param {string} typeId
 * @returns {string} CSS 色值
 */
function getTypeColor(typeId) {
    var meta = TYPE_MAP[typeId];
    if (!meta) return '#888';
    return CATEGORY_COLORS[meta.category] || '#888';
}

/** 分类中文标签 */
var CATEGORY_LABELS = {
    power: '动力',
    control: '控制',
    utility: '功能',
    experimental: '实验',
};

/**
 * 获取类型分类的中文标签
 * @param {string} category
 * @returns {string}
 */
function getCategoryLabel(category) {
    return CATEGORY_LABELS[category] || category;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        SUBSYSTEM_TYPES: SUBSYSTEM_TYPES,
        getTypeMeta: getTypeMeta,
        getRetiredTypeInfo: getRetiredTypeInfo,
        getAllTypes: getAllTypes,
        getTypesByCategory: getTypesByCategory,
        getTypesGroupedByCategory: getTypesGroupedByCategory,
        getDynamicFields: getDynamicFields,
        getModules: getModules,
        hasModule: hasModule,
        getModuleNames: getModuleNames,
        getTypeDefaults: getTypeDefaults,
        getTypeSpecificFields: getTypeSpecificFields,
        needsLocator: needsLocator,
        needsConnector: needsConnector,
        getSignalOutputFieldNames: getSignalOutputFieldNames,
        getEditorLabel: getEditorLabel,
        getTypeColor: getTypeColor,
        getCategoryLabel: getCategoryLabel,
    };
}
