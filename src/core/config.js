// 文件: src/core/config.js
// 用途: 配置工厂函数 + 版本迁移引擎 — 使用 Codec 驱动所有默认值
// 所属模块: MachineMax Blockbench 插件
//
// 数据流: constants.js(CONFIG_VERSION) + codec/* → 工厂 → persistence.js / mode/*
// 不依赖 config_defaults.js（子工厂默认值内联以保持旧 schema 兼容）

'use strict';

const { CONFIG_VERSION } = require('./constants.js');
const { DEFAULT_SCALE } = require('./project_scale.js');
const { PartCodec, PartLoadCodec } = require('../codec/codecs/part_codec.js');
const { VariantCodec } = require('../codec/codecs/variant_codec.js');
const { SubPartCodec } = require('../codec/codecs/sub_part_codec.js');
const { HitBoxCodec } = require('../codec/codecs/hit_box_codec.js');
const { createLogger } = require('../utils/logger.js');
const { canonicalSubsystemType, canonicalSubsystemDefinitionId } = require('./subsystem_aliases.js');

/** 模块日志 */
var log = createLogger('Config');

// ==================== 版本迁移 ====================

const MIGRATIONS = {
    2: function (v1config) {
        // v1 配置（无 $schema_version）或 v2→v3 迁移
        var v3 = v1config.project || v1config;
        v3.$schema_version = 3;
        v3.projectiles = v3.projectiles || {};
        v3.connector_defs = v3.connector_defs || {};
        v3.subsystem_defs = v3.subsystem_defs || {};
        v3.material_defs = v3.material_defs || {};
        log.info('MIGRATIONS: 配置从 v1→v3 迁移完成');
        return v3;
    },
    3: function (v3config) {
        // 移除旧版共享定义字段，添加内容包路径字段
        delete v3config.connector_defs;
        delete v3config.subsystem_defs;
        delete v3config.material_defs;
        delete v3config.projectiles;
        delete v3config.namespace;
        delete v3config.packMeta;
        v3config.contentPackPath = v3config.contentPackPath || '';
        v3config.dependencyPaths = v3config.dependencyPaths || [];
        v3config.$schema_version = 4;
        log.info('MIGRATIONS: 配置从 v3→v4 迁移完成');
        return v3config;
    },
};

// ==================== 子工厂默认值（内联，保持旧 schema 兼容） ====================
// 注意：HitBox 已改为直接用 HitBoxCodec.decode（默认值唯一真源）；
// InteractBox / Subsystem / Connector 的 codec 与旧调用方仍有形状差异，暂保留内联默认值。

const INTERACT_BOX_DEFAULTS = {
    bone: '',
    interact_mode: 'fast',
    condition: 'true',
    signal_targets: {},
};

/** 子系统实例基础默认值（不含类型专属字段） */
const SUBSYSTEM_INSTANCE_DEFAULTS = {
    type: '',
    definition: '',
};

/** 连接点实例完整默认值（含信号字段） */
const CONNECTOR_INSTANCE_DEFAULTS = {
    locator: '',
    definition: '',
    power_target: '',
    signal_translations: {},
    signal_targets: {},
    internal: false,
    overwrite: {},
};

// ==================== 工厂函数 ====================

/**
 * 创建空白的项目配置（顶层 MMProjectConfig）
 * _uiState 保留手写初始化（不可 codec 化——这些是运行时 UI 状态）；
 * scale 是工程级导出倍率（无量纲、缺省 1.0），没有对应的行内 codec。
 */
function createBlankConfig() {
    log.debug('createBlankConfig: 创建空白配置，版本=' + CONFIG_VERSION);
    return {
        $schema_version: CONFIG_VERSION,
        modelFile: '',
        parts: {},
        scale: DEFAULT_SCALE,
        contentPackPath: '',
        dependencyPaths: [],
        _uiState: {
            activeMode: 'part',
            activePartId: '',
            activeVariantName: '',
            iconCamera: {
                direction: null,
                assemblyDirection: null,
                fill: 0.9,
                framing: 'uniform',
                conventionVersion: 2,
            },
        },
    };
}

/**
 * 创建新的零件配置，使用 PartCodec.decode 填充字段默认值
 * @param {string} partId - 零件 ID
 * @param {string} [initialVariantName] - 初始变体名（可选）
 * @returns {Object} 填充了默认值的新零件配置
 */
function createPartConfig(partId, initialVariantName) {
    log.debug('createPartConfig: 创建零件配置', { partId: partId, variant: initialVariantName });
    var part = PartCodec.decode({ id: partId });

    if (initialVariantName) {
        part.variants[initialVariantName] = VariantCodec.decode({ model: '' });
    }

    return part;
}

/**
 * 创建新的变体配置，使用 VariantCodec.decode 填充字段默认值
 * @returns {Object} 填充了默认值的新变体配置
 */
function createVariantConfig() {
    log.debug('createVariantConfig: 创建变体配置');
    return VariantCodec.decode({ model: '' });
}

/**
 * 创建新的子零件配置，使用 SubPartCodec.decode 填充字段默认值
 * @returns {Object} 填充了默认值的新子零件配置
 */
function createSubPartConfig() {
    log.debug('createSubPartConfig: 创建子零件配置');
    return SubPartCodec.decode({});
}

/**
 * 创建新的碰撞箱配置（默认值唯一真源：HitBoxCodec）
 */
function createHitBoxConfig() {
    log.debug('createHitBoxConfig: 创建碰撞箱配置');
    return HitBoxCodec.decode({ id: 'part', type: 'box' });
}

/**
 * 创建新的交互区配置（旧 schema，内联默认值）
 */
function createInteractBoxConfig() {
    log.debug('createInteractBoxConfig: 创建交互区配置');
    return JSON.parse(JSON.stringify(INTERACT_BOX_DEFAULTS));
}

/**
 * 创建新的子系统实例配置（旧 schema，内联默认值）
 * 类型专属字段的默认值由调用方按 type 从 subsystem_types.js 合并
 */
function createSubsystemConfig() {
    log.debug('createSubsystemConfig: 创建子系统配置');
    return JSON.parse(JSON.stringify(SUBSYSTEM_INSTANCE_DEFAULTS));
}

/**
 * 创建新的连接点实例配置（含信号字段，旧 schema，内联默认值）
 */
function createConnectorInstanceConfig() {
    log.debug('createConnectorInstanceConfig: 创建连接点实例配置');
    return JSON.parse(JSON.stringify(CONNECTOR_INSTANCE_DEFAULTS));
}

// ==================== 旧占位归一化 ====================
//
// 旧工程 / 旧 MCP 输入会用 null / "null" / [] 表示「未配置」。required 字段在
// decode 阶段不能是 null（`fieldOf` 只接受字符串/对象），所以必须在 decode 前
// 归一化成内部占位：required 字符串 → ''，required map → {}。optional 字段的
// null 由 Codec `.default()` 的解码宽容兜底（见 docs/13 §3.4、§4.4）。

var REQUIRED_STRING_FIELDS = ['definition', 'power_output', 'connector', 'locator'];
var SUBSYSTEM_MAP_FIELDS = [
    'signal_targets', 'power_outputs', 'control_outputs',
    'speed_outputs', 'gear_outputs', 'clutch_outputs', 'roll_speed_outputs', 'steering_angle_outputs',
    'passenger_num_outputs', 'camera_discovery_targets', 'throttle_outputs',
    'steering_outputs', 'brake_outputs', 'handbrake_outputs', 'rotation_outputs',
    'ammo_outputs', 'ammo_discovery_targets', 'force_outputs',
];

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function normalizeStringField(obj, field) {
    if (!obj || typeof obj !== 'object' || !hasOwn(obj, field)) return;
    if (obj[field] === null || obj[field] === 'null') obj[field] = '';
}

function normalizeMapField(obj, field) {
    if (!obj || typeof obj !== 'object' || !hasOwn(obj, field)) return;
    // 空数组是旧工程「未配置」的占位，归一成 {}。
    // 非空数组不在这里改写：那是有内容的坏形状，由加载解码原样保留、由校验报错，
    // 悄悄换成 {} 等于把作者的数据删了。
    if (obj[field] === null || (Array.isArray(obj[field]) && obj[field].length === 0)) {
        obj[field] = {};
    }
}

function forEachEntry(obj, field, fn) {
    var map = obj && obj[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) return;
    Object.keys(map).forEach(function (key) {
        var entry = map[key];
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) fn(entry);
    });
}

function normalizeHitBox(hitBox) {
    normalizeStringField(hitBox, 'id');
    normalizeStringField(hitBox, 'module');
    normalizeStringField(hitBox, 'subsystem');
}

function normalizeInteractBox(interactBox) {
    normalizeMapField(interactBox, 'signal_targets');
}

function normalizeConnector(connector) {
    normalizeStringField(connector, 'definition');
    normalizeStringField(connector, 'power_target');
    normalizeMapField(connector, 'signal_targets');
    normalizeMapField(connector, 'signal_translations');
}

function normalizeSubsystem(subsystem) {
    if (subsystem && typeof subsystem === 'object' && !Array.isArray(subsystem)) {
        // 上游把履带驱动改名为 track_driver，旧类型 ID 只作解码别名：加载时
        // 直接规范成新 ID，后续校验 / 编码 / 面板都只处理规范值。旧工程引用
        // 已更名的内置型号时一并迁移；自定义包的型号 ID 保持原样。
        subsystem.type = canonicalSubsystemType(subsystem.type);
        subsystem.definition = canonicalSubsystemDefinitionId(subsystem.definition);
    }
    REQUIRED_STRING_FIELDS.forEach(function (field) {
        normalizeStringField(subsystem, field);
    });
    SUBSYSTEM_MAP_FIELDS.forEach(function (field) {
        normalizeMapField(subsystem, field);
    });
}

/**
 * 方块碰撞模式里的退役枚举值：`ground_hard` 并入 `ground`，
 * 台阶立面的抬升改由 `climb_assist` 单独表达。
 */
function normalizeBlockCollision(subPart) {
    if (subPart.block_collision !== 'ground_hard') return;
    subPart.block_collision = 'ground';
    subPart.climb_assist = true;
}

function normalizeSubPart(subPart) {
    normalizeBlockCollision(subPart);
    normalizeMapField(subPart, 'hit_boxes');
    normalizeMapField(subPart, 'interact_boxes');
    normalizeMapField(subPart, 'connectors');
    normalizeMapField(subPart, 'subsystems');
    forEachEntry(subPart, 'hit_boxes', normalizeHitBox);
    forEachEntry(subPart, 'interact_boxes', normalizeInteractBox);
    forEachEntry(subPart, 'connectors', normalizeConnector);
    forEachEntry(subPart, 'subsystems', normalizeSubsystem);
}

function normalizeVariant(variant) {
    forEachEntry(variant, 'sub_parts', normalizeSubPart);
}

/**
 * 归一化单个零件配置（原地修改）：逐变体归一化其子零件的旧值/旧占位。
 *
 * @param {Object} part - 零件配置（形如 parts[partId]）
 * @returns {Object} 同一个对象
 */
function normalizePartConfig(part) {
    var variants = part && part.variants;
    if (!variants || typeof variants !== 'object') return part;
    // 单变体简写：model 是字符串；多变体 map 的值是对象（即使变体名恰好叫 model）
    if (typeof variants.model === 'string') {
        normalizeVariant(variants);
    } else {
        Object.keys(variants).forEach(function (name) {
            var variant = variants[name];
            if (variant && typeof variant === 'object' && !Array.isArray(variant)) {
                normalizeVariant(variant);
            }
        });
    }
    return part;
}

/**
 * 在 decode 前把旧占位 / 退役枚举归一化为内部合法值，返回深拷贝（不修改入参）。
 *
 * @param {Object} config - 原始项目配置
 * @returns {Object} 归一化后的配置
 */
function normalizeLegacyPlaceholders(config) {
    if (!config || typeof config !== 'object') return config;
    var result = JSON.parse(JSON.stringify(config));
    var parts = result.parts;
    if (!parts || typeof parts !== 'object' || Array.isArray(parts)) return result;

    Object.keys(parts).forEach(function (partId) {
        normalizePartConfig(parts[partId]);
    });

    return result;
}

/**
 * 填充配置的缺失默认值：顶层字段用 createBlankConfig 合并，
 * 每个零件用 `opts.decodePart` 解码以填充 codec 定义的字段默认值。
 *
 * 默认解码器是 PartLoadCodec：工程里可能留着上游已退役的子系统类型
 * （machine_max:regen_loader 在 0.6.0 被拆分），严格的 dispatch 会抛
 * "Unknown dispatch type"，整个工程便打不开了。加载实例把这些条目原样保留。
 *
 * `opts.decodePart(part, partId)` 允许调用方换成更宽容的解码器（utils/persistence
 * 传 doc/load.js 的 decodePart：坏条目原样保留、其余照常解出）。解码仍抛错时
 * 这件零件保留原始数据，绝不让读盘失败。导入 part JSON 与导出编码走严格的 PartCodec。
 *
 * 注意：PartCodec 的 variants 字段使用 either codec（单 variant 简写 vs map 展开），
 * either 的启发式检测会将非空的 variant map 误判为单个 variant 对象。
 * 因此处理时临时移除 variants，decode 完成后恢复。
 *
 * @param {Object} config - 要修复的配置
 * @param {Object} [opts] - { decodePart(part, partId) → part, onDecodeError(partId, err) }
 * @returns {Object} 修复后的配置
 */
function ensureDefaults(config, opts) {
    opts = opts || {};
    var decodePart = typeof opts.decodePart === 'function'
        ? opts.decodePart
        : function (part) { return PartLoadCodec.decode(part); };

    if (!config || typeof config !== 'object') {
        log.warn('ensureDefaults: 配置无效，返回空白配置');
        return createBlankConfig();
    }

    // 顶层字段的默认值合并（保持原有行为）
    var result = Object.assign({}, createBlankConfig(), config);

    if (!result.parts) result.parts = {};
    if (!result._uiState) {
        result._uiState = { activeMode: 'part', activePartId: '', activeVariantName: '' };
    }
    if (!result._uiState.iconCamera || typeof result._uiState.iconCamera !== 'object') {
        result._uiState.iconCamera = { direction: null, assemblyDirection: null, fill: 0.9, framing: 'uniform', conventionVersion: 2 };
    } else if (!('assemblyDirection' in result._uiState.iconCamera)) {
        result._uiState.iconCamera.assemblyDirection = null;
    }

    // 用解码器填充每个零件（含 variants / sub_parts / 各条目）的默认值。
    // 单变体简写由 either 的「model 是字符串」判据识别，多 key map（包括键名恰好为
    // model 的变体）走 map 解码，因此不用先把 variants 摘出来。
    var partKeys, i, pk, part;
    partKeys = Object.keys(result.parts);
    for (i = 0; i < partKeys.length; i++) {
        pk = partKeys[i];
        part = result.parts[pk];
        try {
            result.parts[pk] = decodePart(part, pk);
        } catch (e) {
            // 兜底：解码器自己失败也不能让读盘失败（宽容解码器不抛错，这里只防回归）
            log.warn('ensureDefaults: 零件 "' + pk + '" 解码失败，保留原始数据', e);
            if (typeof opts.onDecodeError === 'function') opts.onDecodeError(pk, e);
            result.parts[pk] = part;
        }
    }

    log.debug('ensureDefaults: 完成');
    log.debug('ensureDefaults: packMeta 状态', {
        hasPackMeta: 'packMeta' in result,
        packMetaType: typeof result.packMeta,
        packMetaKeys: result.packMeta ? Object.keys(result.packMeta) : [],
        name: result.packMeta ? result.packMeta.name : null,
        author: result.packMeta ? result.packMeta.author : null,
        description: result.packMeta ? result.packMeta.description : null,
    });
    return result;
}

/**
 * 检查配置版本，如果需要则进行迁移
 * 迁移完成后调用 ensureDefaults 填充新版本字段的默认值
 *
 * @param {Object} config - 原始配置
 * @param {Object} [opts] - 透传给 ensureDefaults 的 { decodePart, onDecodeError }
 * @returns {Object} 迁移并修复后的配置
 */
function migrateIfNeeded(config, opts) {
    if (!config || typeof config !== 'object') {
        log.info('migrateIfNeeded: 无版本号，应用默认值');
        return ensureDefaults(config, opts);
    }

    // 先归一化旧占位，再做版本迁移与 decode（docs/13 §15：raw → decode → key 迁移）
    config = normalizeLegacyPlaceholders(config);

    if (!config.$schema_version) {
        log.info('migrateIfNeeded: 无版本号，应用默认值');
        return ensureDefaults(config, opts);
    }

    var version = config.$schema_version;
    if (version === CONFIG_VERSION) {
        log.debug('migrateIfNeeded: 配置已是最新版本 v' + version);
        return ensureDefaults(config, opts);
    }

    log.info('migrateIfNeeded: 配置需要迁移', { from: version, to: CONFIG_VERSION });
    var migrated = JSON.parse(JSON.stringify(config));
    var v;
    for (v = version; v < CONFIG_VERSION; v++) {
        if (MIGRATIONS[v]) {
            migrated = MIGRATIONS[v](migrated);
            log.debug('migrateIfNeeded: 迁移步骤 v' + v + ' 完成');
        }
    }
    // 迁移可能移动 parts 的位置（如 v1 的 project 包装），迁移后再归一化一次
    return ensureDefaults(normalizeLegacyPlaceholders(migrated), opts);
}

/**
 * 从完整的 MMProjectConfig 中获取当前编辑的零件
 * @param {Object} config - MM 项目配置
 * @returns {Object|null} 当前活跃零件配置，不存在时返回 null
 */
function getActivePart(config) {
    if (!config || !config.parts) {
        log.debug('getActivePart: 配置或零件列表为空');
        return null;
    }
    var partId = config._uiState?.activePartId;
    if (!partId) {
        log.debug('getActivePart: 无活跃零件 ID');
        return null;
    }
    var part = config.parts[partId] || null;
    log.debug('getActivePart: ' + (part ? '找到零件 ' + partId : '零件 ' + partId + ' 不存在'));
    return part;
}

/**
 * 从完整的 MMProjectConfig 中获取当前编辑的变体
 * @param {Object} config - MM 项目配置
 * @returns {Object|null} 当前活跃变体配置，不存在时返回 null
 */
function getActiveVariant(config) {
    var part = getActivePart(config);
    if (!part) return null;
    var variantName = config._uiState?.activeVariantName;
    if (!variantName) {
        log.debug('getActiveVariant: 无活跃变体名');
        return null;
    }
    var variant = part.variants[variantName] || null;
    log.debug('getActiveVariant: ' + (variant ? '找到变体 ' + variantName : '变体 ' + variantName + ' 不存在'));
    return variant;
}

// ==================== 导出 ====================

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        CONFIG_VERSION,
        createBlankConfig,
        createPartConfig,
        createVariantConfig,
        createSubPartConfig,
        createHitBoxConfig,
        createInteractBoxConfig,
        createSubsystemConfig,
        createConnectorInstanceConfig,
        ensureDefaults,
        migrateIfNeeded,
        normalizeLegacyPlaceholders,
        normalizePartConfig,
        getActivePart,
        getActiveVariant,
    };
}
