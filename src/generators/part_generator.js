const { createLogger } = require('../utils/logger.js');
const { PartCodec } = require('../codec/codecs/part_codec.js');
const projectScale = require('../core/project_scale.js');

/** 模块日志 */
var log = createLogger('GenPart');

/**
 * parts/*.json 生成器 — 将 MMProjectConfig.parts 中的零件配置导出为 MachineMax 格式的 JSON 文件
 */

/**
 * 把工程级缩放写到编码结果的每个变体对象上（导出副本专用）。
 *
 * 编码由 `Codec.either` 决定形状：唯一变体且键名是 `default` 时折叠成「单变体简写」
 * （对象自身就是变体），否则是「变体名 → 变体」的 map。两种形状都要带上同一个值，
 * 这也是模组侧解码的两条分支。
 *
 * `scale` 不进 VariantCodec（工程里只有 config.scale 一个有效值），所以编码结果里
 * 本来没有该字段；这里显式补齐，包括 1.0——让导出产物每个变体都自带倍率，
 * 读产物的人不需要知道运行时缺省值。
 *
 * @param {Object} encoded - PartCodec.encode 的结果（会原地写）
 * @param {number} scale - 合法的正数倍率
 * @returns {Object} 同一个 encoded 对象
 */
function applyVariantScale(encoded, scale) {
    if (!encoded || typeof encoded !== 'object' || Array.isArray(encoded)) return encoded;
    var variants = encoded.variants;
    if (!variants || typeof variants !== 'object' || Array.isArray(variants)) return encoded;

    // 单变体简写：variants 自身就是变体（model 是字符串；变体名恰好叫 model 时值是对象）
    if (typeof variants.model === 'string') {
        variants.scale = scale;
        return encoded;
    }
    Object.keys(variants).forEach(function (name) {
        var variant = variants[name];
        if (variant && typeof variant === 'object' && !Array.isArray(variant)) {
            variant.scale = scale;
        }
    });
    return encoded;
}

/**
 * 生成单个零件的导出 JSON。
 *
 * @param {Object} partConfig - 零件配置（内部树）
 * @param {number} [scale] - 工程级缩放；省略时按 1.0
 * @returns {Object} 导出 JSON（含每个变体的 scale）
 */
function generatePartJSON(partConfig, scale) {
    return applyVariantScale(PartCodec.encode(partConfig),
        scale === undefined ? projectScale.DEFAULT_SCALE : scale);
}

/**
 * 将对象中的 UUID key 解析为 Blueprint 元素的骨骼名（Group.name）
 * 运行时数据使用骨骼名而不是 UUID 作为 hit_boxes/interact_boxes 的键
 * @param {Object<string, *>} obj - UUID 为 key 的对象
 * @returns {Object<string, *>} 骨骼名为 key 的新对象
 */
function _resolveUUIDKeys(obj) {
    var resolved = {};
    for (var key in obj) {
        var boneName = key;
        if (typeof Group !== 'undefined' && Group.all) {
            var group = Group.all.find(function(g) { return g.uuid === key; });
            if (group) boneName = group.name;
        }
        resolved[boneName] = obj[key];
    }
    return resolved;
}

/**
 * 遍历零件配置，将所有 hit_boxes 和 interact_boxes 的 UUID 键解析为骨骼名（Group.name）。
 * UUID 用于编辑模式下稳定追踪，导出时需转为可读的骨骼名。
 * @param {Object} partConfig - 零件配置（会修改原对象）
 * @returns {Object} 修改后的 partConfig
 */
function _resolveAllUUIDKeys(partConfig) {
    if (!partConfig || !partConfig.variants) return partConfig;
    for (var vKey in partConfig.variants) {
        var sub_parts = partConfig.variants[vKey].sub_parts;
        if (!sub_parts) continue;
        for (var spKey in sub_parts) {
            var sp = sub_parts[spKey];
            if (!sp) continue;
            if (sp.hit_boxes && typeof sp.hit_boxes === 'object') {
                sp.hit_boxes = _resolveUUIDKeys(sp.hit_boxes);
            }
            if (sp.interact_boxes && typeof sp.interact_boxes === 'object') {
                sp.interact_boxes = _resolveUUIDKeys(sp.interact_boxes);
            }
        }
    }
    return partConfig;
}

/**
 * 生成全部零件的导出 JSON。
 *
 * 工程缩放只解析一次并套到每个零件的每个变体上；值非法时 `resolveScale` 抛错，
 * 此时调用方（executeExport）尚未写盘——导出管线在更早的步骤也会先拦一次。
 *
 * @param {Object} projectConfig - MMProjectConfig
 * @returns {Object<string, Object>} partId → 导出 JSON
 * @throws {Error} config.scale 存在但不是有限正数
 */
function generateAllParts(projectConfig) {
    var scale = projectScale.resolveScale(projectConfig);
    const parts = projectConfig.parts || {};
    const result = {};

    for (const [partId, partConfig] of Object.entries(parts)) {
        // 深拷贝后解析 UUID 为骨骼名，避免修改实时配置
        var cloned = JSON.parse(JSON.stringify(partConfig));
        _resolveAllUUIDKeys(cloned);
        result[partId] = generatePartJSON(cloned, scale);
    }

    log.info('generateAllParts: 已生成 ' + Object.keys(result).length + ' 个零件（scale=' + scale + '）');
    return result;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { generatePartJSON, generateAllParts, applyVariantScale };
}
