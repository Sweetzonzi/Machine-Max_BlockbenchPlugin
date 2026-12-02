// 文件: src/ops/project.js
// 用途: 工程级设置动作（当前只有 config.scale — 工程级导出缩放）
// 所属模块: MachineMax Blockbench 插件
//
// 与 part / variant 等定义级动作分开：config.scale 是每个工程唯一的有效倍率，
// 不由面板的逐变体字段编辑，只在工程设置 / 导出对话框里改。

'use strict';

var projectScale = require('../core/project_scale.js');
var { runConfigEdit } = require('../core/undo.js');
var shared = require('./shared.js');

/**
 * 设置工程级缩放（导出时写到全部 Part 的全部变体）。
 *
 * 校验在开撤销记录之前完成：非数字 / 零 / 负值 / 非有限值 / 转 float 后溢出或
 * 下溢到零都直接拒绝，不写半截。值未变化时返回 `changed:false`，不产生撤销记录。
 *
 * @param {Object} config - 完整配置对象
 * @param {{scale?: number|string, value?: number|string, label?: string,
 *          source?: string, persist?: boolean}} options
 *        `scale`（或 `value`）是目标倍率，接受数字与可解析的数字字符串
 * @returns {Object} OpResult：`{ ok, path, changed, before, after, data }` 或 `{ ok:false, error, errors }`
 */
function setProjectScale(config, options) {
    options = options || {};
    config = shared.configOrNull(config);
    if (!config) return shared.fail('配置不可用，请先打开项目');

    var raw = options.scale !== undefined ? options.scale : options.value;
    var next = projectScale.parseScaleInput(raw);
    var path = ['scale'];
    if (next === null) {
        return shared.fail('工程缩放必须是数字', [shared.makeError(
            path, 'invalid_format', '有限的正数', raw,
            '输入一个数字，例如 1.5 表示放大到 1.5 倍')]);
    }
    if (!projectScale.isValidScale(next)) {
        return shared.fail(projectScale.describeScaleProblem(next), [shared.makeError(
            path, 'out_of_range', '有限且严格大于 0 的 float32 数值', next,
            projectScale.describeScaleProblem(next))]);
    }

    var current = config.scale;
    var currentValid = projectScale.isValidScale(current);
    if (currentValid && projectScale.isSameScale(current, next)) {
        return shared.ok({ path: path, changed: false, before: current, after: current, data: { scale: current } });
    }

    runConfigEdit(options.label || '修改工程缩放', function () {
        shared.setProp(config, 'scale', next);
    }, {
        coalesce: false,
        source: options.source || 'ui',
        persist: options.persist !== false,
    });

    return shared.ok({
        path: path,
        changed: true,
        before: currentValid ? current : projectScale.DEFAULT_SCALE,
        after: config.scale,
        data: { scale: config.scale },
    });
}

module.exports = {
    setProjectScale: setProjectScale,
};
