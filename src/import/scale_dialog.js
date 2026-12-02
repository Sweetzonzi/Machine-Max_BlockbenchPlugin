/**
 * scale_dialog.js — 导入倍率与工程设置不一致时的决议对话框
 *
 * 触发条件（见 services/import_plan.js 的 assessImportScales）：同一批导入内容的
 * 全部变体倍率一致，但与当前工程的 config.scale 不同。不一致的批次在更早一步就被
 * 拒绝，不会走到这里；本对话框只问「采用导入值」还是「保留当前工程值」。
 *
 * 两种选择都不丢信息：采用 = 把工程缩放改成导入值；保留 = 继续用当前工程值，
 * 导入变体自带的 scale 在写入前被统一收敛掉（导出始终只读 config.scale）。
 *
 * 使用 Blockbench 原生 Dialog API。
 */

'use strict';

const { createLogger } = require('../utils/logger.js');

/** 模块日志 */
var log = createLogger('ScaleDialog');

/**
 * 显示导入倍率决议对话框。
 *
 * @param {Object} options
 * @param {number} options.importedScale - 本批导入内容统一的变体倍率
 * @param {number} options.currentScale - 当前工程的 config.scale
 * @param {number} [options.entryCount] - 本批零件数（用于说明影响范围）
 * @param {function} onResolve - 回调，参数为 'adopt' | 'keep' | 'cancel'
 *   'adopt'  - 采用导入值：把 config.scale 改为导入值
 *   'keep'   - 保留当前工程值：导入变体里的倍率被忽略
 *   'cancel' - 放弃整批，不写任何东西
 */
function showScaleDialog(options, onResolve) {
    options = options || {};
    var imported = options.importedScale;
    var current = options.currentScale;
    var count = options.entryCount || 0;

    var lines = [
        '本批导入的变体倍率统一为 <b>' + imported + '</b>，当前工程缩放是 <b>' + current + '</b>'
        + (count ? '（共 ' + count + ' 个零件）' : '') + '。',
        '工程级缩放只有一个值，导出时统一写到全部 Part 的全部变体上，请选择采用哪一个：',
    ];

    log.info('showScaleDialog: 显示倍率决议对话框', {
        importedScale: imported,
        currentScale: current,
        entryCount: count,
    });

    new Dialog({
        id: 'mm_import_scale_conflict',
        title: '导入倍率与工程缩放不一致',
        width: 520,
        lines: lines,
        form: {
            action: {
                type: 'select',
                label: '操作',
                options: {
                    adopt: '采用导入值（把工程缩放改为 ' + imported + '）',
                    keep: '保留当前工程值（按 ' + current + ' 导出，忽略导入的倍率）',
                },
                value: 'keep',
            },
        },
        onConfirm: function (formData) {
            var action = formData.action === 'adopt' ? 'adopt' : 'keep';
            log.info('showScaleDialog: 用户选择', { action: action });
            onResolve(action);
        },
        onCancel: function () {
            log.info('showScaleDialog: 用户取消（放弃整批）');
            onResolve('cancel');
        },
    }).show();
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { showScaleDialog };
}
