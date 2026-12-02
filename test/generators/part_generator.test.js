'use strict';

// 导出生成器的工程缩放：两种变体写法都写到每个变体对象上，且不碰实时配置。
//
// 两种写法来自方案约定：
//   - 单变体简写：variants 自身就是变体（对象上直接带 scale）
//   - 具名写法：variants 是「变体名 → 变体」的 map（每个变体各带 scale）
// 都是模组侧 VariantAttr 的真实解码分支。

const { describe, test, expect } = require('bun:test');
const helpers = require('../helpers.js');
const { generatePartJSON, generateAllParts } = require('../../src/generators/part_generator.js');
const { PartCodec } = require('../../src/codec/codecs/part_codec.js');
const importPlan = require('../../src/services/import_plan.js');

/** 具名变体：left / right 两个变体 */
function partWithNamedVariants() {
    return helpers.createPart({
        variants: {
            left: helpers.createVariant({ model: 'machine_max:model/left' }),
            right: helpers.createVariant({ model: 'machine_max:model/right' }),
        },
    });
}

describe('generators/part_generator 工程缩放', () => {
    test('单变体简写：variants 自身带 scale', () => {
        var out = generatePartJSON(helpers.createPart(), 1.5);
        expect(typeof out.variants.model).toBe('string');
        expect(out.variants.scale).toBe(1.5);
        expect(JSON.stringify(out.variants)).toContain('"scale":1.5');
    });

    test('具名写法：每个变体对象都带同一个 scale', () => {
        var out = generatePartJSON(partWithNamedVariants(), 1.5);
        expect(out.variants.left.scale).toBe(1.5);
        expect(out.variants.right.scale).toBe(1.5);
        expect(out.variants.left.model).toBe('machine_max:model/left');
    });

    test('scale = 1 也显式写出（导出产物每个变体都带 scale）', () => {
        var out = generatePartJSON(helpers.createPart(), 1);
        expect(out.variants.scale).toBe(1);
        var named = generatePartJSON(partWithNamedVariants(), 1);
        expect(named.variants.left.scale).toBe(1);
        expect(named.variants.right.scale).toBe(1);
    });

    test('省略 scale 参数时按 1.0', () => {
        var out = generatePartJSON(helpers.createPart());
        expect(out.variants.scale).toBe(1);
    });

    test('不修改实时配置对象：没有把 scale 写进 config.parts', () => {
        var config = helpers.createConfig();
        config.scale = 2;
        var out = generateAllParts(config);

        expect(out.hull.variants.scale).toBe(2);
        expect(config.parts.hull.variants.default.scale).toBeUndefined();
        expect(config.scale).toBe(2);
    });

    test('全部零件统一写入（跨 Part 同一倍率）', () => {
        var config = helpers.createConfig();
        config.parts.turret = helpers.createPart({ variants: { default: helpers.createVariant() } });
        config.scale = 0.5;
        var out = generateAllParts(config);
        expect(out.hull.variants.scale).toBe(0.5);
        expect(out.turret.variants.scale).toBe(0.5);
    });

    test('非法 config.scale 时导出生成直接抛错（不留半份产物）', () => {
        var config = helpers.createConfig();
        config.scale = 0;
        expect(function () { generateAllParts(config); }).toThrow(/工程缩放/);

        config.scale = 1e-46;
        expect(function () { generateAllParts(config); }).toThrow(/过小/);
    });

    test('两种写法的导出产物都能被 PartCodec 解码回变体 scale（往返）', () => {
        var single = PartCodec.decode(JSON.parse(JSON.stringify(
            generatePartJSON(helpers.createPart(), 1.5))));
        expect(single.variants.default.scale).toBe(1.5);

        var named = PartCodec.decode(JSON.parse(JSON.stringify(
            generatePartJSON(partWithNamedVariants(), 0.75))));
        expect(named.variants.left.scale).toBe(0.75);
        expect(named.variants.right.scale).toBe(0.75);

        // 导入评估：同一批内容两个 Part 的倍率一致 → 与当前工程不同时提示
        var assessment = importPlan.assessImportScales([
            { fileName: 'single.json', partId: 'single', partConfig: single },
            { fileName: 'named.json', partId: 'named', partConfig: named },
        ], 1);
        expect(assessment.ok).toBe(false);   // 1.5 与 0.75 不同 → 批内不一致
        expect(assessment.reason).toBe('variant_scale_conflict');

        var uniform = importPlan.assessImportScales([
            { fileName: 'named.json', partId: 'named', partConfig: named },
        ], 1);
        expect(uniform.ok).toBe(true);
        expect(uniform.importedScale).toBe(0.75);
        expect(uniform.needsPrompt).toBe(true);
    });
});
