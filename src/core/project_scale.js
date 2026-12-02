// 文件: src/core/project_scale.js
// 用途: 工程级缩放（config.scale）的默认值、合法性判据与输入归一（唯一实现）
// 所属模块: MachineMax Blockbench 插件
//
// 语义：无量纲等比倍率，< 1 缩小、> 1 放大。每个工程只有一个持久化的有效值，
// 导出时写到该工程全部 Part 的全部变体的 scale 字段。
//
// 为什么按 float32 再核一遍：模组侧 VariantAttr.scale 的解码规则是「转成 float
// 后必须有限且严格大于零」。零、负值、非数、无穷、下溢到零都会被拒绝，而 JS 的
// number 是 double——1e-45 这类十进制文本在 double 里仍是正数，写成 float 却是 0，
// 1e39 则溢出成 Infinity。两者都会让整份零件定义在模组侧解码失败，所以合法性
// 判定必须同时看 double 与 float32 两侧。
//
// 纯函数：不 require Blockbench / Vue，不读写全局状态。

'use strict';

/** 工程缩放的缺省值：1.0 表示保持原尺寸 */
var DEFAULT_SCALE = 1.0;

/** 浮点比较容差：只用于「值是否等于缺省 / 两个工程值是否相同」的判定 */
var SCALE_EPSILON = 1e-6;

/** 非法原因 → 面向用户的中文说明 */
var REASON_HINTS = {
    not_finite_number: '必须是有限数字（不支持 NaN、Infinity 与空白输入）',
    not_positive: '必须严格大于 0（0 与负值都会被模组拒绝）',
    float_overflow: '数值超出 float32 的表示范围（不能大于 3.4e38）',
    float_underflow: '数值过小，转成 float32 后是 0（可表示的最小正数约 1.4e-45）',
};

/**
 * 合法原因判据。
 *
 * @param {*} value - 待判定的缩放值
 * @returns {string|null} 非法原因键；合法返回 null
 */
function scaleInvalidReason(value) {
    if (typeof value !== 'number' || !isFinite(value)) return 'not_finite_number';
    if (value <= 0) return 'not_positive';
    var asFloat = Math.fround(value);
    if (!isFinite(asFloat)) return 'float_overflow';
    if (asFloat <= 0) return 'float_underflow';
    return null;
}

/**
 * 是否是合法的工程缩放。
 *
 * @param {*} value
 * @returns {boolean}
 */
function isValidScale(value) {
    return scaleInvalidReason(value) === null;
}

/**
 * 非法原因的说明文案。
 *
 * @param {*} value - 原始值（用于在文案里回显）
 * @returns {string} 中文说明；合法值返回空串
 */
function describeScaleProblem(value) {
    var reason = scaleInvalidReason(value);
    if (!reason) return '';
    return '工程缩放 ' + String(value) + ' ' + REASON_HINTS[reason];
}

/**
 * 把 UI / MCP 的输入归一成数字。只接受数字与可解析的数字字符串。
 *
 * @param {*} value - Dialog 表单值（Blockbench 的 number 字段仍可能是字符串）或 MCP 数字
 * @returns {number|null} 归一后的数字；无法解析时返回 null
 */
function parseScaleInput(value) {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string') return null;
    var text = value.trim();
    if (text === '') return null;
    var parsed = Number(text);
    // 非数字文本（'abc' / '1.5x'）按格式错误处理；NaN / Infinity 是数字字面量，
    // 交给 isValidScale 按范围报错。
    return isFinite(parsed) ? parsed : null;
}

/**
 * 两个工程缩放是否相同（容差内）。
 *
 * @param {number} a
 * @param {number} b
 * @returns {boolean}
 */
function isSameScale(a, b) {
    if (!isValidScale(a) || !isValidScale(b)) return false;
    return Math.abs(a - b) <= SCALE_EPSILON;
}

/**
 * 取工程的有效缩放用于导出 / 比较。缺省（undefined / 缺字段）按 1.0；
 * 存在但非法时抛错，避免把非法值写进导出产物。
 *
 * @param {Object} config - MMProjectConfig
 * @returns {number} 合法的正数倍率
 * @throws {Error} 配置里存在非法缩放值（code = 'invalid_project_scale'）
 */
function resolveScale(config) {
    var raw = config ? config.scale : undefined;
    if (raw === undefined) return DEFAULT_SCALE;
    var reason = scaleInvalidReason(raw);
    if (!reason) return raw;
    var error = new Error('工程缩放（config.scale）无效：' + describeScaleProblem(raw));
    error.code = 'invalid_project_scale';
    error.reason = reason;
    throw error;
}

/**
 * 读取用于界面展示的缩放：缺省或非法时回退 1.0。
 *
 * 非法值仍会被校验拦下，这里只保证对话框能打开并显示一个可编辑的基准值。
 *
 * @param {Object} config
 * @returns {number}
 */
function displayScaleOf(config) {
    var raw = config ? config.scale : undefined;
    return isValidScale(raw) ? raw : DEFAULT_SCALE;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        DEFAULT_SCALE: DEFAULT_SCALE,
        SCALE_EPSILON: SCALE_EPSILON,
        scaleInvalidReason: scaleInvalidReason,
        isValidScale: isValidScale,
        describeScaleProblem: describeScaleProblem,
        parseScaleInput: parseScaleInput,
        isSameScale: isSameScale,
        resolveScale: resolveScale,
        displayScaleOf: displayScaleOf,
    };
}
