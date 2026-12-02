'use strict';

// 导入期的变体倍率策略（services/import_plan 的 scale 部分）。
//
// 三条契约：
//   1. 未声明 scale 的变体按 1.0 处理；
//   2. 同一批内容倍率一致但与 config.scale 不同 → 交给对话框（needsPrompt）；
//   3. 同一零件内 / 跨零件不一致，或存在非法值 → 报可定位问题并拒绝整批。

const { describe, test, expect } = require('bun:test');
const importPlan = require('../../src/services/import_plan.js');
const { PartCodec } = require('../../src/codec/codecs/part_codec.js');

/** 用零件定义（variants 可以是单变体简写或具名 map）解码成内部配置 */
function decodePart(variants) {
    return PartCodec.decode({ variants: variants });
}

function entry(fileName, partConfig) {
    return { fileName: fileName, partId: fileName.replace(/\.json$/, ''), partConfig: partConfig };
}

describe('services/import_plan 变体倍率', () => {
    test('collectVariantScales：声明值 / 非法值 / 去重', () => {
        var info = importPlan.collectVariantScales(decodePart({
            left: { model: 'machine_max:left', scale: 2 },
            right: { model: 'machine_max:right', scale: 2 },
            broken: { model: 'machine_max:broken', scale: 0 },
            plain: { model: 'machine_max:plain' },
        }));
        expect(info.declared.length).toBe(2);
        expect(info.distinct).toEqual([2]);
        expect(info.invalid.length).toBe(1);
        expect(info.invalid[0].variant).toBe('broken');
        expect(info.invalid[0].reason).toBe('not_positive');
    });

    test('未声明倍率按 1.0：与工程 1.0 一致时不提示', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', textures: {} })),
        ], 1);
        expect(assessment.ok).toBe(true);
        expect(assessment.importedScale).toBe(1);
        expect(assessment.needsPrompt).toBe(false);
    });

    test('未声明倍率按 1.0：工程值为 2.0 时提示（不能默认吞掉差异）', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull' })),
        ], 2);
        expect(assessment.ok).toBe(true);
        expect(assessment.importedScale).toBe(1);
        expect(assessment.needsPrompt).toBe(true);
        expect(assessment.currentScale).toBe(2);
    });

    test('全批一致但与工程不同 → 只提示，不拒绝', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', scale: 1.5 })),
            entry('turret.json', decodePart({ model: 'machine_max:turret', scale: 1.5 })),
        ], 1);
        expect(assessment.ok).toBe(true);
        expect(assessment.reason).toBe(null);
        expect(assessment.importedScale).toBe(1.5);
        expect(assessment.needsPrompt).toBe(true);
    });

    test('同一零件内两个变体倍率不同 → 拒绝并给出可定位路径', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({
                left: { model: 'machine_max:left', scale: 1 },
                right: { model: 'machine_max:right', scale: 2 },
            })),
        ], 1);
        expect(assessment.ok).toBe(false);
        expect(assessment.reason).toBe('variant_scale_conflict');
        var paths = assessment.problems.map(function (p) { return p.path; });
        expect(paths).toContain('hull.json → variants.left.scale');
        expect(paths).toContain('hull.json → variants.right.scale');
    });

    test('跨零件倍率不同 → 拒绝并列出每个零件的有效倍率', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', scale: 1 })),
            entry('turret.json', decodePart({ model: 'machine_max:turret', scale: 2 })),
        ], 1);
        expect(assessment.ok).toBe(false);
        expect(assessment.reason).toBe('variant_scale_conflict');
        var paths = assessment.problems.map(function (p) { return p.path; });
        expect(paths).toContain('hull.json → 变体有效倍率');
        expect(paths).toContain('turret.json → 变体有效倍率');
    });

    test('非法倍率（0 / 负值 / 非数 / 下溢）→ 拒绝，原因可定位到变体字段', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', scale: 0 })),
        ], 1);
        expect(assessment.ok).toBe(false);
        expect(assessment.reason).toBe('variant_scale_invalid');
        expect(assessment.problems[0].path).toBe('hull.json → variants.default.scale');
        expect(assessment.problems[0].reason).toBe('not_positive');

        var under = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', scale: 1e-46 })),
        ], 1);
        expect(under.ok).toBe(false);
        expect(under.problems[0].reason).toBe('float_underflow');

        var wrongType = importPlan.assessImportScales([
            entry('hull.json', decodePart({ model: 'machine_max:hull', scale: '2' })),
        ], 1);
        expect(wrongType.ok).toBe(false);
        expect(wrongType.problems[0].reason).toBe('not_finite_number');
    });

    test('describeScaleProblems：文案包含路径与数值', () => {
        var assessment = importPlan.assessImportScales([
            entry('hull.json', decodePart({
                left: { model: 'machine_max:left', scale: 1 },
                right: { model: 'machine_max:right', scale: 2 },
            })),
        ], 1);
        var text = importPlan.describeScaleProblems(assessment);
        expect(text).toContain('不一致');
        expect(text).toContain('hull.json → variants.left.scale = 1');
        expect(importPlan.describeScaleProblems({ ok: true, problems: [] })).toBe('');
    });

    test('stripVariantScales：收敛成 config.scale 之前的清理，可统计条目数', () => {
        var part = decodePart({
            left: { model: 'machine_max:left', scale: 2 },
            right: { model: 'machine_max:right', scale: 2 },
        });
        expect(importPlan.stripVariantScales(part)).toBe(2);
        expect(part.variants.left.scale).toBeUndefined();
        expect(part.variants.right.scale).toBeUndefined();
        expect(importPlan.stripVariantScales(part)).toBe(0);
    });
});
