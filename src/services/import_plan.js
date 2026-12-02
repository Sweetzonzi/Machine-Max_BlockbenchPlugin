// 文件: src/services/import_plan.js
// 用途: 批量导入的纯策略层 — 解析结果 → 导入计划 → 冲突决议（docs/15 §4.2）
// 所属模块: MachineMax Blockbench 插件
//
// 零副作用：不读盘、不写配置、不弹框、不 toast、不打日志。
// I/O（读文件 / 归一化失败）在 import/drag_import.js 的 normalizeInputs；
// 写配置与撤销边界在 drag_import.js 的 applyPlan。
//
// 依赖：lib/json_text.js（纯文本）、doc/keys.js（key 规范）、codec（PartCodec.decode）、
// core/config.js（decode 前的旧值归一化）。

'use strict';

var jsonText = require('../lib/json_text.js');
var keys = require('../doc/keys.js');
var projectScale = require('../core/project_scale.js');
var PartCodec = require('../codec/codecs/part_codec.js').PartCodec;
var normalizePartConfig = require('../core/config.js').normalizePartConfig;

var JSON_SUFFIX_RE = /\.json$/i;

/** 严格的对象判定（排除 null / 数组） */
function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 取路径的最后一段（`/` 与 `\` 都算分隔符）；无路径返回 ''。 */
function basenameOf(filePath) {
    if (!filePath) return '';
    var s = String(filePath);
    var slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return slash >= 0 ? s.slice(slash + 1) : s;
}

/** `variants` 必须是非空普通对象（数组不算，原型上的东西不算）。 */
function hasVariants(partConfig) {
    var variants = partConfig && partConfig.variants;
    if (!variants || typeof variants !== 'object' || Array.isArray(variants)) return false;
    return Object.keys(variants).length > 0;
}

/**
 * 把归一化后的输入解析成导入计划。只读 `existingParts`，不修改任何入参。
 *
 * 失败归属：I/O 相关的 `read_failed` / `empty_content` 通常由 `normalizeInputs` 产出；
 * 本函数只对"取不到文件名 / content 不是字符串 / 内容为空"做防御性兜底，其余判定：
 * `bad_json`（注释剥离后仍不是合法 JSON）、`bad_part`（不是零件定义 / 零变体）、
 * `bad_part_id`（文件名不是安全的 partId）。
 *
 * @param {Array<{name?: string, content?: string, path?: string}>} inputs
 * @param {Object<string, any>} existingParts - `config.parts`（只读）
 * @returns {{
 *   entries: Array<{
 *     fileName: string, partId: string, partConfig: Object,
 *     state: 'new'|'existing'|'duplicate',
 *     leaderIndex: number|null
 *   }>,
 *   failures: Array<{fileName: string, reason: string, detail?: string}>,
 *   existingIds: string[],
 *   duplicateIds: string[],
 *   takenIds: string[]
 * }}
 */
function planImports(inputs, existingParts) {
    var parts = existingParts || {};
    var entries = [];
    var failures = [];
    var existingIds = [];
    var duplicateIds = [];
    var existingSeen = new Set();
    // partId → 第一个同 id 条目在 entries 中的下标；用 Map 避免 `constructor` 命中原型
    var leaderOf = new Map();

    var list = Array.isArray(inputs) ? inputs : [];
    for (var i = 0; i < list.length; i++) {
        var input = list[i] || {};
        var fileName = input.name ? String(input.name) : basenameOf(input.path);
        if (!fileName) {
            failures.push({ fileName: '', reason: 'read_failed', detail: '缺少文件名与路径' });
            continue;
        }
        if (typeof input.content !== 'string') {
            failures.push({ fileName: fileName, reason: 'read_failed', detail: '内容不是字符串' });
            continue;
        }
        if (input.content.trim() === '') {
            failures.push({ fileName: fileName, reason: 'empty_content' });
            continue;
        }

        var raw;
        try {
            raw = jsonText.parseJSONWithComments(input.content);
        } catch (err) {
            failures.push({
                fileName: fileName,
                reason: 'bad_json',
                detail: err && err.message ? err.message : String(err),
            });
            continue;
        }

        var partConfig;
        try {
            // raw 是本次解析出来的局部对象，就地归一化（退役枚举 / 旧占位）后再 decode
            partConfig = PartCodec.decode(normalizePartConfig(raw));
        } catch (err) {
            failures.push({
                fileName: fileName,
                reason: 'bad_part',
                detail: err && err.message ? err.message : String(err),
            });
            continue;
        }
        if (!hasVariants(partConfig)) {
            failures.push({ fileName: fileName, reason: 'bad_part', detail: '没有定义变体' });
            continue;
        }

        var partId = fileName.replace(JSON_SUFFIX_RE, '');
        if (!keys.isSafePartId(partId)) {
            failures.push({ fileName: fileName, reason: 'bad_part_id', detail: partId });
            continue;
        }

        var state;
        var leaderIndex = null;
        var hasLeader = leaderOf.has(partId);
        if (hasLeader) {
            // 同批更早的条目已有该 id：不论配置里是否也有，都按 leader 的结果处理
            state = 'duplicate';
            leaderIndex = leaderOf.get(partId);
            if (duplicateIds.indexOf(partId) < 0) duplicateIds.push(partId);
        } else if (Object.prototype.hasOwnProperty.call(parts, partId)) {
            state = 'existing';
            if (!existingSeen.has(partId)) {
                existingSeen.add(partId);
                existingIds.push(partId);
            }
        } else {
            state = 'new';
        }
        if (!hasLeader) leaderOf.set(partId, entries.length);

        entries.push({
            fileName: fileName,
            partId: partId,
            partConfig: partConfig,
            state: state,
            leaderIndex: leaderIndex,
        });
    }

    return {
        entries: entries,
        failures: failures,
        existingIds: existingIds,
        duplicateIds: duplicateIds,
        takenIds: Object.keys(parts),
    };
}

/**
 * 把计划 + 整批决议解析成可执行条目（纯函数，不修改 `plan`）。
 *
 * 分配顺序：先给所有 `new` 占位（`finalId = partId`），再按 `entries` 顺序处理
 * `existing` / `duplicate`；`used` 的初值是 `plan.takenIds`（配置里**全部**既有 key），
 * 因此改名结果不会撞上本批之外的零件。
 *
 * @param {ReturnType<typeof planImports>} plan
 * @param {'overwrite'|'skip'|'rename'|'cancel'} action
 * @returns {{entries: Array<Object>, cancelled: boolean}}
 */
function resolvePlan(plan, action) {
    var entries = plan.entries || [];
    var resolved = entries.map(function (e) {
        return {
            fileName: e.fileName,
            partId: e.partId,
            partConfig: e.partConfig,
            state: e.state,
            leaderIndex: e.leaderIndex,
            action: null,
            finalId: null,
        };
    });

    if (action === 'cancel') {
        for (var c = 0; c < resolved.length; c++) resolved[c].action = 'cancel';
        return { entries: resolved, cancelled: true };
    }
    if (action !== 'overwrite' && action !== 'skip' && action !== 'rename') {
        throw new TypeError('resolvePlan: 未知的 action "' + action + '"');
    }

    var used = new Set(plan.takenIds || []);

    // 第一遍：new 条目先占位，避免 existing 改名时抢走本批新增文件的 partId
    for (var i = 0; i < resolved.length; i++) {
        var e = resolved[i];
        if (e.state !== 'new') continue;
        e.action = 'create';
        e.finalId = e.partId;
        used.add(e.finalId);
    }

    // 第二遍：existing / duplicate
    for (var j = 0; j < resolved.length; j++) {
        var cur = resolved[j];
        if (cur.state === 'new') continue;

        if (cur.state === 'duplicate') {
            var leader = resolved[cur.leaderIndex];
            if (!leader || leader.action === null) {
                throw new Error('resolvePlan: duplicate 条目的 leader 尚未决议');
            }
            if (leader.action === 'skip' || leader.action === 'cancel') {
                cur.action = leader.action;
                continue;
            }
            cur.action = 'rename';
            cur.finalId = keys.reservePartId(cur.partId, used);
            used.add(cur.finalId);
            continue;
        }

        if (action === 'overwrite') {
            cur.action = 'overwrite';
            cur.finalId = cur.partId;
        } else if (action === 'skip') {
            cur.action = 'skip';
            cur.finalId = cur.partId;
        } else {
            cur.action = 'rename';
            cur.finalId = keys.reservePartId(cur.partId, used);
            used.add(cur.finalId);
        }
    }

    return { entries: resolved, cancelled: false };
}

// =============================================================================
// 变体倍率（scale）—— 导入期的统一目标评估
// =============================================================================
//
// 工程里只有 config.scale 一个有效倍率，导出会写到全部变体的 scale 上。导入的零件
// 定义可能自带逐变体的 scale：这里只负责「把差异找出来」，不做静默归一。
//   - 有非法值（0 / 负值 / 非数 / 转 float 溢出或下溢）→ 报可定位问题并拒绝整批；
//   - 同一批内倍率不一致（同一零件内、或跨零件/跨文件）→ 报可定位问题并拒绝整批，
//     要求作者先明确统一目标；
//   - 全批一致但与当前 config.scale 不同 → 交给调用方弹框询问「采用导入值 / 保留当前工程值」。
// 以上判定都是纯函数：不读盘、不写配置、不弹框。

/**
 * 收集一个零件定义里各变体的 scale。
 *
 * 未声明的变体按 1.0 处理（模组侧运行时缺省值），因此 `distinct` 只记录**声明值**，
 * 由调用方按「没有声明 → 1.0」补默认。
 *
 * @param {Object} partConfig - PartCodec.decode 之后的零件配置
 * @returns {{declared: Array<{variant: string, scale: number}>,
 *            invalid: Array<{variant: string, value: *, reason: string}>,
 *            distinct: number[]}} 声明值 / 非法值 / 去重后的合法声明值
 */
function collectVariantScales(partConfig) {
    var variants = partConfig && partConfig.variants;
    var declared = [];
    var invalid = [];
    var distinct = [];
    if (!isObject(variants)) return { declared: declared, invalid: invalid, distinct: distinct };

    Object.keys(variants).forEach(function (name) {
        var variant = variants[name];
        if (!isObject(variant) || !hasOwn(variant, 'scale')) return;
        var raw = variant.scale;
        if (projectScale.isValidScale(raw)) {
            declared.push({ variant: name, scale: raw });
            if (distinct.indexOf(raw) < 0) distinct.push(raw);
        } else {
            invalid.push({
                variant: name,
                value: raw,
                reason: projectScale.scaleInvalidReason(raw),
            });
        }
    });

    return { declared: declared, invalid: invalid, distinct: distinct };
}

/**
 * 评估整批导入内容的变体倍率。
 *
 * @param {Array<{fileName?: string, partId?: string, partConfig: Object}>} entries
 * @param {number} [currentScale] - 当前工程的 config.scale
 * @returns {{
 *   ok: boolean,
 *   reason: null|'variant_scale_invalid'|'variant_scale_conflict',
 *   problems: Array<{fileName: string, partId: string, variantName: string,
 *                    value: *, scale: number|null, reason: string, path: string}>,
 *   importedScale: number|null,
 *   currentScale: number,
 *   needsPrompt: boolean
 * }} `ok:false` 时整批拒绝；`needsPrompt` 时由调用方询问采用导入值还是保留当前工程值
 */
function assessImportScales(entries, currentScale) {
    var list = Array.isArray(entries) ? entries : [];
    var current = projectScale.isValidScale(currentScale)
        ? currentScale : projectScale.DEFAULT_SCALE;
    var problems = [];
    var perEntry = [];

    for (var i = 0; i < list.length; i++) {
        var entry = list[i] || {};
        var partId = String(entry.partId || '');
        var fileName = String(entry.fileName || partId);
        var info = collectVariantScales(entry.partConfig);
        for (var bi = 0; bi < info.invalid.length; bi++) {
            var bad = info.invalid[bi];
            problems.push({
                fileName: fileName,
                partId: partId,
                variantName: bad.variant,
                value: bad.value,
                scale: null,
                reason: bad.reason,
                path: fileName + ' → variants.' + bad.variant + '.scale',
            });
        }
        perEntry.push({
            fileName: fileName,
            partId: partId,
            declared: info.declared,
            distinct: info.distinct,
            // 没有声明 → 1.0；同一件内出现多个声明值 → null（分叉，下面单独报）
            effective: info.distinct.length === 1 ? info.distinct[0]
                : (info.distinct.length === 0 ? projectScale.DEFAULT_SCALE : null),
        });
    }

    if (problems.length > 0) {
        return {
            ok: false,
            reason: 'variant_scale_invalid',
            problems: problems,
            importedScale: null,
            currentScale: current,
            needsPrompt: false,
        };
    }

    var conflict = false;
    var values = [];
    for (var j = 0; j < perEntry.length; j++) {
        var item = perEntry[j];
        if (item.distinct.length > 1) {
            conflict = true;
            for (var di = 0; di < item.declared.length; di++) {
                problems.push({
                    fileName: item.fileName,
                    partId: item.partId,
                    variantName: item.declared[di].variant,
                    value: item.declared[di].scale,
                    scale: item.declared[di].scale,
                    reason: 'variant_scale_conflict',
                    path: item.fileName + ' → variants.' + item.declared[di].variant + '.scale',
                });
            }
            continue;
        }
        // 本件内部已分叉的条目不参与跨件比较（上面已按变体逐个报过）
        if (item.effective !== null) values.push(item.effective);
    }

    // 跨零件 / 跨文件的倍率分叉
    var distinctAcross = values.filter(function (value, index) {
        return values.indexOf(value) === index;
    });
    if (distinctAcross.length > 1) {
        conflict = true;
        for (var k = 0; k < perEntry.length; k++) {
            var cur = perEntry[k];
            if (cur.effective === null) continue;   // 该件内部已单独报过
            problems.push({
                fileName: cur.fileName,
                partId: cur.partId,
                variantName: '',
                value: cur.effective,
                scale: cur.effective,
                reason: 'variant_scale_conflict',
                path: cur.fileName + ' → 变体有效倍率',
            });
        }
    }

    if (conflict) {
        return {
            ok: false,
            reason: 'variant_scale_conflict',
            problems: problems,
            importedScale: null,
            currentScale: current,
            needsPrompt: false,
        };
    }

    var importedScale = distinctAcross.length === 1 ? distinctAcross[0] : null;
    return {
        ok: true,
        reason: null,
        problems: [],
        importedScale: importedScale,
        currentScale: current,
        needsPrompt: importedScale !== null && !projectScale.isSameScale(importedScale, current),
    };
}

/**
 * 评估结果 → 一条可定位的提示文案（整批拒绝时用）。
 *
 * @param {ReturnType<typeof assessImportScales>} assessment
 * @returns {string} 空串表示没有需要报告的问题
 */
function describeScaleProblems(assessment) {
    if (!assessment || assessment.ok || !assessment.problems.length) return '';
    var head = assessment.reason === 'variant_scale_invalid'
        ? '导入被拒绝：变体倍率必须是有限的正数（零、负值、非数、无穷与下溢到零都会被模组拒绝）'
        : '导入被拒绝：同一批内容的变体倍率不一致，请先统一目标倍率';
    var shown = assessment.problems.slice(0, 6).map(function (p) {
        var value = p.value !== undefined ? p.value : p.scale;
        return p.path + ' = ' + String(value);
    });
    var suffix = assessment.problems.length > shown.length
        ? '；等 ' + assessment.problems.length + ' 处'
        : '';
    return head + '：' + shown.join('；') + suffix;
}

/**
 * 删除导入定义里各变体自带的 scale（把倍率收敛到 config.scale 之后调用）。
 *
 * @param {Object} partConfig
 * @returns {number} 删除的条目数
 */
function stripVariantScales(partConfig) {
    var variants = partConfig && partConfig.variants;
    var removed = 0;
    if (!isObject(variants)) return removed;
    Object.keys(variants).forEach(function (name) {
        var variant = variants[name];
        if (isObject(variant) && hasOwn(variant, 'scale')) {
            delete variant.scale;
            removed++;
        }
    });
    return removed;
}

module.exports = {
    planImports: planImports,
    resolvePlan: resolvePlan,
    collectVariantScales: collectVariantScales,
    assessImportScales: assessImportScales,
    describeScaleProblems: describeScaleProblems,
    stripVariantScales: stripVariantScales,
};
