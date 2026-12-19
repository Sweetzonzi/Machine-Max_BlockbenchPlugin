// 文件: src/codec/codecs/subsystem_codec.js
// 用途: 26 种正式子系统类型的独立 codec + SubsystemDispatchCodec（按 type 字段路由）
// 所属模块: MachineMax Blockbench 插件
//
// 字段定义与 src/core/subsystem_types.js 中 dynamicFields 一一对应。
// 每个子系统 codec 只定义该类型的特有字段（不含 type 判别器字段）。
//
// 参考: docs/08-序列化反序列化-Codec体系重构.md

const { Codec } = require('../Codec.js');
const {
    LEGACY_SUBSYSTEM_TYPE_ALIASES,
    canonicalSubsystemDefinitionId,
} = require('../../core/subsystem_aliases.js');

// ==================== 第一批（7 种）====================

/**
 * EngineCodec — 发动机
 * 字段: definition, power_output, speed_outputs
 */
const EngineCodec = Codec.record({
    definition:     Codec.STRING.field(),
    power_output:   Codec.STRING.field(),
    speed_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * WheelDriverCodec — 轮胎驱动器
 * 字段: definition, connector, roll_speed_outputs, steering_angle_outputs
 */
const WheelDriverCodec = Codec.record({
    definition:             Codec.STRING.field(),
    connector:              Codec.STRING.field(),
    roll_speed_outputs:     Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    steering_angle_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * SeatCodec — 座位
 * 字段: definition, locator, control_group_preset, passenger_num_outputs,
 *       camera_discovery_targets, loader_discovery_inputs, interact_inputs,
 *       dismount_locators, first_hud_layout, third_hud_layout, allow_use_items,
 *       targeting
 *
 * dismount_locators 为有序的下车定位器名称列表（列表顺序即优先级），
 * 空列表表示该座位未声明下车点。
 *
 * loader_discovery_inputs 是装载方发现频道（上游 2026-11 由
 * reload_operator_discovery_inputs 改名）；interact_inputs 是安装级追加的
 * 交互输入频道，与型号定义的 interact_inputs 取并集。
 *
 * 最后三个字段是安装级覆盖（上游 optional 无默认值）：缺省表示沿用型号定义
 * 的 views.first_hud_layout / views.third_hud_layout / allow_use_items。
 * 字符串用 '' 表示省略；allow_use_items 必须三态（null=省略），否则型号定义
 * 为 true 时无法用 false 覆盖。
 *
 * targeting 是上游可选的目标获取能力安装级覆盖（Optional<ViewpointTargeting>）：
 * 缺省（内部 null）表示沿用型号定义里的 targeting，型号也没写就是纯观察视点；
 * 一旦写了就是完整覆盖（不与型号逐字段合并），search_range 必填。
 */
const ViewpointTargetingCodec = Codec.record({
    search_range:              Codec.FLOAT.field(),
    identify_range:            Codec.FLOAT.nullable(),
    lock_range:                Codec.FLOAT.nullable(),
    night_vision:              Codec.FLOAT.default(0),
    reference_silhouette_area: Codec.FLOAT.default(2.0),
});

// 与上游 ViewpointTargeting.fromRaw / 构造器同口径：距离与参考面积是有限正数，
// 夜视位于 [0,1]，识别 / 锁定距离可选且不得超过发现距离。单字段由 field_specs
// 再做一遍值校验；这里的错误信息标出具体字段，便于严格导入 / 编码试跑定位。
function assertViewpointTargeting(value, path) {
    var prefix = (path ? path + ': ' : '') + 'targeting.';
    function requirePositive(field) {
        if (!(typeof value[field] === 'number' && isFinite(value[field]) && value[field] > 0)) {
            throw new Error(prefix + field + ' must be a finite number greater than 0, got ' + value[field]);
        }
    }
    requirePositive('search_range');
    var optionalRanges = ['identify_range', 'lock_range'];
    for (var i = 0; i < optionalRanges.length; i++) {
        var field = optionalRanges[i];
        if (value[field] === null || value[field] === undefined) continue;
        requirePositive(field);
        if (value[field] > value.search_range) {
            throw new Error(prefix + field + ' must not exceed search_range, got '
                + value[field] + ' > ' + value.search_range);
        }
    }
    if (!(typeof value.night_vision === 'number' && isFinite(value.night_vision)
        && value.night_vision >= 0 && value.night_vision <= 1)) {
        throw new Error(prefix + 'night_vision must be a finite number in [0, 1], got ' + value.night_vision);
    }
    requirePositive('reference_silhouette_area');
}

const decodeViewpointTargeting = ViewpointTargetingCodec.decode;
ViewpointTargetingCodec.decode = function (raw, path) {
    var decoded = decodeViewpointTargeting.call(this, raw, path);
    assertViewpointTargeting(decoded, path);
    return decoded;
};
const encodeViewpointTargeting = ViewpointTargetingCodec.encode;
ViewpointTargetingCodec.encode = function (obj, path) {
    var encoded = encodeViewpointTargeting.call(this, obj, path);
    if (encoded) {
        // 默认值 / 省略的可选能力在编码结果里被跳过，校验时补回语义默认值。
        assertViewpointTargeting(Object.assign({
            identify_range: null,
            lock_range: null,
            night_vision: 0,
            reference_silhouette_area: 2.0,
        }, encoded), path);
    }
    return encoded;
};

const SeatCodec = Codec.record({
    definition:               Codec.STRING.field(),
    locator:                  Codec.STRING.default(''),
    control_group_preset:     Codec.STRING.default(''),
    passenger_num_outputs:    Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    camera_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    loader_discovery_inputs:  Codec.STRING.list().default([]),
    interact_inputs:          Codec.STRING.list().default([]),
    dismount_locators:        Codec.STRING.list().default([]),
    first_hud_layout:         Codec.STRING.default(''),
    third_hud_layout:         Codec.STRING.default(''),
    allow_use_items:          Codec.BOOL.nullable(),
    targeting:                ViewpointTargetingCodec.nullable(),
});

/**
 * GearboxCodec — 变速箱
 * 字段: definition, power_output, gear_outputs, clutch_outputs
 *
 * clutch_outputs 是离合踏板反馈（频道 → 目标名）：离合接合输出 0、断开
 * （含自动换挡瞬间）输出 1，缺省空表表示不发送。
 */
const GearboxCodec = Codec.record({
    definition:     Codec.STRING.field(),
    power_output:   Codec.STRING.field(),
    gear_outputs:   Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    clutch_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * CarControllerCodec — 车辆控制器
 * 字段: definition, control_outputs, speed_outputs, throttle_outputs, steering_outputs, brake_outputs, handbrake_outputs
 */
const CarControllerCodec = Codec.record({
    definition:        Codec.STRING.field(),
    control_outputs:   Codec.map(Codec.STRING, Codec.STRING.list(), { emitEmpty: true }).default({}),
    speed_outputs:     Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    throttle_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    steering_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    brake_outputs:     Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    handbrake_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * MotorCodec — 电动机
 * 字段: definition, power_output, speed_outputs
 */
const MotorCodec = Codec.record({
    definition:     Codec.STRING.field(),
    power_output:   Codec.STRING.field(),
    speed_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * BasicCodec — 基础（无额外面板）
 * 字段: definition
 */
const BasicCodec = Codec.record({
    definition: Codec.STRING.field(),
});

// ==================== 第二批（4 种）====================

/**
 * ItemStorageCodec — 物品存储
 * 字段: definition
 */
const ItemStorageCodec = Codec.record({
    definition: Codec.STRING.field(),
});

/**
 * LightCodec — 灯光（`machine_max:light`，上游 2026-11 由 `lighting` 改名）
 * 字段: definition, locator, follow_animation
 *
 * `follow_animation`（上游 2026-12 新增，可选）：缺省 false 时光源挂在定位器的
 * 绑定姿态上、只随刚体运动；true 时按画出来的那一帧骨骼采样，体积光贴住会动的
 * 灯具本体。上游是 Optional<Boolean> 缺省 false，因此用 `.default(false)`：
 * 等于默认值时导出省略，读回得到同一个有效值。
 */
const LightCodec = Codec.record({
    definition:       Codec.STRING.field(),
    locator:          Codec.STRING.default(''),
    follow_animation: Codec.BOOL.default(false),
});

/**
 * MotorbikeControllerCodec — 摩托车控制器
 * 字段: definition, control_outputs, speed_outputs, throttle_outputs, steering_outputs, brake_outputs, handbrake_outputs
 */
const MotorbikeControllerCodec = Codec.record({
    definition:        Codec.STRING.field(),
    control_outputs:   Codec.map(Codec.STRING, Codec.STRING.list(), { emitEmpty: true }).default({}),
    speed_outputs:     Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    throttle_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    steering_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    brake_outputs:     Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    handbrake_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * TransmissionCodec — 分动箱
 * 字段: definition, power_outputs
 */
const TransmissionCodec = Codec.record({
    definition:     Codec.STRING.field(),
    power_outputs:  Codec.map(Codec.STRING, Codec.FLOAT, { emitEmpty: true }).default({}),   // 频道→减速比（数值）
});

/**
 * JointDriverCodec — 动画关节执行器
 * 字段: definition, connector
 *
 * connector 指向本子零件上的一个**高级**连接点（Advanced）：执行器读取该连接点
 * locator 的动画位姿，按型号定义的 axes 驱动物理关节。上游
 * JointDriverSubsystemAttr.validate 要求连接点必须存在且是 Advanced，
 * 否则整份零件定义在双端消失（见 services/validate.js 的
 * subsystem_connector_not_advanced）。
 */
const JointDriverCodec = Codec.record({
    definition: Codec.STRING.field(),
    connector:  Codec.STRING.field(),
});

/**
 * CouplerCodec — 锁扣
 * 字段: definition, connector, state_outputs
 *
 * connector 指向本子零件上的一个**高级**连接点作为主动端，被动端不配置
 * （运行时在同一载具内按几何发现最近的兼容简单端）。上游
 * CouplerSubsystemAttr.validate 除 requireAdvancedConnector 外还拒绝两件事：
 * 绑到 internal 连接点（内部连接点按定义永久、不可解扣），以及同子零件内两个
 * 锁扣抢同一个连接点——两者都抛 PackContentException，整份零件定义在双端消失
 * （见 services/validate.js 的 subsystem_connector_internal /
 * subsystem_connector_shared）。
 */
const CouplerCodec = Codec.record({
    definition: Codec.STRING.field(),
    connector:  Codec.STRING.field(),
    state_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});


// ==================== 第三批（6 种）====================

/**
 * CameraCodec — 摄像机
 * 字段: definition, locator, aim_output_targets
 */
const CameraCodec = Codec.record({
    definition: Codec.STRING.field(),
    locator:    Codec.STRING.default(''),
});

/**
 * TurretDriverCodec — 炮塔
 * 字段: definition, connector, rotation_outputs
 */
const TurretDriverCodec = Codec.record({
    definition:        Codec.STRING.field(),
    connector:         Codec.STRING.field(),
    rotation_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * WeaponControllerCodec — 武器控制器
 * 字段: definition, control_outputs, camera_discovery_targets,
 *       first_hud_layout, third_hud_layout, scope_hud_layout
 *
 * camera_discovery_targets 是本火控负责的视点发现表（频道 → 目标名），与
 * control_outputs 分开：那张表是命令输出，这张只做只读发现，不写信号槽、
 * 也不赋予对镜头的控制权。缺省空表表示本火控不声明任何视点。
 */
const WeaponControllerCodec = Codec.record({
    definition:               Codec.STRING.field(),
    control_outputs:          Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    camera_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    first_hud_layout:         Codec.STRING.default('machine_max:empty'),
    third_hud_layout:         Codec.STRING.default('machine_max:empty'),
    scope_hud_layout:         Codec.STRING.default('machine_max:empty'),
});

/**
 * LauncherCodec — 发射器
 * 字段: definition, locator, fire_animation, ammo_outputs, ammo_discovery_targets,
 *       loader_discovery_targets, loader_time_multipliers
 *
 * ammo_discovery_targets 是发射器自己的上游查询表（频道 → 目标名）：
 * 结构变化时按它只读发现同一装配体内的自动装弹机。
 *
 * loader_* 是人工装填的用人查询（上游 2026-11 由 reload_operator_* 改名）：
 * 前者把装填人员频道指向座位，后者给同一批频道标岗位时间倍率
 * （键取前者的频道名，缺省按 1.0）。
 */
const LauncherCodec = Codec.record({
    definition:             Codec.STRING.field(),
    locator:                Codec.STRING.field(),
    fire_animation:         Codec.STRING.default('fire'),
    ammo_outputs:           Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    ammo_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    loader_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    loader_time_multipliers:  Codec.map(Codec.STRING, Codec.FLOAT).default({}),
});

/**
 * SightCodec — 瞄准镜
 * 字段: definition, locator
 */
const SightCodec = Codec.record({
    definition: Codec.STRING.field(),
    locator:    Codec.STRING.default(''),
});

/**
 * RegenAmmoRackCodec — 再生弹药架
 * 字段: definition, belt_definition, ammo_discovery_inputs
 *
 * belt_definition 是逐实例的交付规格。Java 侧 AmmoBelt 的 container_id 与 recharge
 * 都是 optionalFieldOf 无默认值（Optional → null），因此这两个用 .nullable()：
 * null 表示省略，encode 时跳过。
 */
const BeltPatternEntryCodec = Codec.record({
    ammo:   Codec.STRING.field(),
    count:  Codec.INT.field(),
});

const BeltRechargeCodec = Codec.record({
    regen_per_minute:       Codec.FLOAT.field(),
    regen_delay:            Codec.FLOAT.default(0),
    energy_cost_per_round:  Codec.FLOAT.default(0),
});

const BeltDefinitionCodec = Codec.record({
    container_id:  Codec.STRING.nullable(),
    label:         Codec.STRING.default(''),
    pattern:       BeltPatternEntryCodec.list().field(),
    length:        Codec.INT.field(),
    recharge:      BeltRechargeCodec.nullable(),
});

const RegenAmmoRackCodec = Codec.record({
    definition:             Codec.STRING.field(),
    belt_definition:        BeltDefinitionCodec.field(),
    ammo_discovery_inputs:  Codec.STRING.list().default([]),
});

/**
 * ReactiveArmorCodec — 爆反附加装甲
 * 字段: definition（灵敏度阈值在型号定义的静态属性里，安装级没有别的字段）
 */
const ReactiveArmorCodec = Codec.record({
    definition: Codec.STRING.field(),
});

/**
 * WarheadCodec — 零件弹头（上游 2026-12 新增）
 * 字段: definition
 *
 * 安装级只有型号引用：引信阈值（min_impact_speed / trigger_load / delay）、
 * 装药效果（charge.warhead）与手动起爆频道 control_inputs 都在型号定义的
 * 静态属性里，装到碰撞箱上只决定"哪些面能起爆"（碰撞箱的 module = fuze）。
 */
const WarheadCodec = Codec.record({
    definition: Codec.STRING.field(),
});

/**
 * AmmoRackCodec — 物品弹药架
 * 字段: definition（物品往返尚未实现，实例上没有别的字段）
 */
const AmmoRackCodec = Codec.record({
    definition: Codec.STRING.field(),
});

/**
 * AmmoLoaderCodec — 自动装弹机
 * 字段: definition, ammo_discovery_inputs, ammo_discovery_targets,
 *       loader_discovery_targets, loader_time_multipliers
 *
 * loader_* 与发射器同形（上游 2026-11 由 reload_operator_* 改名）：
 * 机构的人工段按这张查询表找装填人员座位。
 */
const AmmoLoaderCodec = Codec.record({
    definition:             Codec.STRING.field(),
    ammo_discovery_inputs:  Codec.STRING.list().default([]),
    ammo_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    loader_discovery_targets: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    loader_time_multipliers:  Codec.map(Codec.STRING, Codec.FLOAT).default({}),
});

/**
 * TrackControllerCodec — 履带控制器
 * 字段: definition, control_outputs, speed_outputs
 */
const TrackControllerCodec = Codec.record({
    definition:       Codec.STRING.field(),
    control_outputs:  Codec.map(Codec.STRING, Codec.STRING.list(), { emitEmpty: true }).default({}),
    speed_outputs:    Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

/**
 * TrackDriverCodec — 履带驱动
 * 字段: definition, connector, speed_outputs, force_outputs
 *
 * 规范类型 ID 是 machine_max:track_driver；旧 ID machine_max:track_drive 由 dispatch
 * 的 aliases 参数解析到同一张登记（只用于解码，写出一律规范 ID）。
 */
const TrackDriverCodec = Codec.record({
    definition:     Codec.STRING.field(),
    connector:      Codec.STRING.field(),
    speed_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
    force_outputs:  Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});
// 内置履带驱动型号随类型一起更名为 machine_max:track_driver_heavy。旧内容 / 旧工程
// 引用旧内置 ID 时在 decode 归一、写出规范 ID；只改写内置旧 ID，自定义型号保持原样。
const decodeTrackDriverFields = TrackDriverCodec.decode;
TrackDriverCodec.decode = function (raw, path) {
    var decoded = decodeTrackDriverFields.call(this, raw, path);
    if (decoded && typeof decoded.definition === 'string') {
        decoded.definition = canonicalSubsystemDefinitionId(decoded.definition);
    }
    return decoded;
};
const encodeTrackDriverFields = TrackDriverCodec.encode;
TrackDriverCodec.encode = function (obj, path) {
    if (obj && typeof obj.definition === 'string') {
        var canonical = canonicalSubsystemDefinitionId(obj.definition);
        if (canonical !== obj.definition) obj = Object.assign({}, obj, { definition: canonical });
    }
    return encodeTrackDriverFields.call(this, obj, path);
};

/**
 * BasicAiCodec — 基础 AI（上游 2026-12 由无人炮手抽象）
 * 字段: definition, aim_outputs
 *
 * aim_outputs 是平铺的瞄准输出接线（频道 → 目标名，与 control_outputs 同构），
 * 结构由 field_specs 校验，Codec 只保证它是 map。
 *
 * 目标关系表（原安装级 orient.target_relations）在上游 2026-12-03 搬到型号的
 * 静态属性：安装项不再有 orient，旧工程里残留的键按宽松解码保留在内存里、编码时
 * 省略（上游 RecordCodecBuilder 同样忽略未知键），由 collectIssues 报 warning。
 */
const BasicAiCodec = Codec.record({
    definition:  Codec.STRING.field(),
    aim_outputs: Codec.map(Codec.STRING, Codec.STRING.list()).default({}),
});

// ==================== Dispatch Codec ====================

/** 类型判别值 → 子 codec。严格与加载两个实例共用这一张表。 */
const SUBSYSTEM_CODECS = {
    'machine_max:engine':               EngineCodec,
    'machine_max:motor':                MotorCodec,
    'machine_max:gearbox':              GearboxCodec,
    'machine_max:transmission':         TransmissionCodec,
    'machine_max:joint_driver':         JointDriverCodec,
    'machine_max:coupler':              CouplerCodec,
    'machine_max:car_controller':       CarControllerCodec,
    'machine_max:motorbike_controller': MotorbikeControllerCodec,
    'machine_max:wheel_driver':         WheelDriverCodec,
    'machine_max:seat':                 SeatCodec,
    'machine_max:light':                LightCodec,
    'machine_max:item_storage':         ItemStorageCodec,
    'machine_max:basic':                BasicCodec,
    'machine_max:camera':               CameraCodec,
    'machine_max:turret_driver':        TurretDriverCodec,
    'machine_max:weapon_controller':    WeaponControllerCodec,
    'machine_max:launcher':             LauncherCodec,
    'machine_max:sight':                SightCodec,
    'machine_max:regen_ammo_rack':      RegenAmmoRackCodec,
    'machine_max:ammo_rack':            AmmoRackCodec,
    'machine_max:ammo_loader':          AmmoLoaderCodec,
    'machine_max:track_controller':     TrackControllerCodec,
    'machine_max:track_driver':         TrackDriverCodec,
    'machine_max:reactive_armor':       ReactiveArmorCodec,
    'machine_max:warhead':              WarheadCodec,
    'machine_max:basic_ai':             BasicAiCodec,
};

/**
 * SubsystemDispatchCodec — 按 type 字段路由到各子系统 codec（严格）
 *
 * encode: 读取 obj.type → 路由到子 codec → 输出 { type, ...fields }
 * decode: 读取 raw.type → 路由到子 codec → 输出完整对象（含 type）
 *
 * 未知 type 一律报错。导入 part JSON（doc/shapes.js）与导出编码走这个实例：
 * 写出一个模组不认识的类型没有意义，宁可在写入前拒绝。
 */
const SubsystemDispatchCodec = Codec.dispatch('type', SUBSYSTEM_CODECS, {
    aliases: LEGACY_SUBSYSTEM_TYPE_ALIASES,
});

/**
 * SubsystemLoadCodec — 工程加载专用（onUnknown: 'keep'）
 *
 * 工程文件里可能留着上游已退役的类型（例如 machine_max:regen_loader 在
 * 0.6.0 被拆成弹药架与自动装弹机），或由更新版本插件写入的类型。条目原样
 * 保留进内部树：工程照常打开，校验把它报成错误并指出退役后的替代类型，
 * 导出闸门仍然拦下，作者自己决定删掉还是重建。
 *
 * 只用读盘（core/config.js 的 ensureDefaults）。写入链路继续用严格实例。
 */
const SubsystemLoadCodec = Codec.dispatch('type', SUBSYSTEM_CODECS, {
    onUnknown: 'keep',
    aliases: LEGACY_SUBSYSTEM_TYPE_ALIASES,
});

// ==================== 导出 ====================

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        SubsystemDispatchCodec,
        SubsystemLoadCodec,
        EngineCodec,
        WheelDriverCodec,
        SeatCodec,
        ViewpointTargetingCodec,
        GearboxCodec,
        CarControllerCodec,
        MotorCodec,
        BasicCodec,
        ItemStorageCodec,
        LightCodec,
        MotorbikeControllerCodec,
        TransmissionCodec,
        JointDriverCodec,
        CouplerCodec,
        CameraCodec,
        TurretDriverCodec,
        WeaponControllerCodec,
        LauncherCodec,
        SightCodec,
        RegenAmmoRackCodec,
        AmmoRackCodec,
        AmmoLoaderCodec,
        TrackControllerCodec,
        TrackDriverCodec,
        ReactiveArmorCodec,
        WarheadCodec,
        BasicAiCodec,
    };
}
