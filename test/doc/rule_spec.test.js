'use strict';

// 规则表描述由 field_specs 的 oneOf 派生：这里用**真实生成的 spec** 断言，
// 上游改形状后若描述器没跟上，会在单测里暴露，而不是等作者看到一栏空白下拉。

const { describe, test, expect } = require('bun:test');

const fieldSpecs = require('../../src/doc/field_specs.js');
const ruleSpec = require('../../src/doc/rule_spec.js');

const TYPE_ID = 'machine_max:basic_ai';

function basicAiOrientSpec() {
    return fieldSpecs.getFieldSpec('subsystem', 'orient', TYPE_ID);
}

describe('rule_spec.fromFieldSpec', () => {
    test('basic_ai 的 orient 能识别出 target_relations', () => {
        const desc = ruleSpec.fromFieldSpec(basicAiOrientSpec());
        expect(desc.ok).toBe(true);
        expect(desc.rulesKey).toBe('target_relations');
        expect(desc.ambiguous).toBe(false);
    });

    test('判别列是 type，公共列只有 relation', () => {
        const desc = ruleSpec.fromFieldSpec(basicAiOrientSpec());
        expect(desc.discriminator).toBe('type');
        expect(desc.common.map((c) => c.field)).toEqual(['relation']);
        expect(desc.common[0].control).toBe('select');
    });

    test('五个分支与上游 schema 一致', () => {
        const desc = ruleSpec.fromFieldSpec(basicAiOrientSpec());
        expect(desc.branches.map((b) => b.value)).toEqual([
            'team', 'entity_type', 'entity_type_tag', 'any', 'hostility',
        ]);
        expect(desc.branches.map((b) => b.label)).toEqual([
            '队伍', '实体类型', '实体类型标签', '任何目标', '敌对分类',
        ]);
    });

    test('每支参数按 schema 取舍：team 带 name、entity_type 带 id、any 无参数', () => {
        const desc = ruleSpec.fromFieldSpec(basicAiOrientSpec());
        expect(desc.branchMap.team.params.map((p) => p.field)).toEqual(['name']);
        expect(desc.branchMap.team.params[0].control).toBe('text');
        expect(desc.branchMap.team.params[0].hint).toContain('区分大小写');

        expect(desc.branchMap.entity_type.params.map((p) => p.field)).toEqual(['id']);
        expect(desc.branchMap.entity_type.params[0].control).toBe('resource');
        expect(desc.branchMap.entity_type.params[0].label).toBe('实体 ID');

        // 同一参数名在不同分支下叫法不同：tag 的 id 是标签，且不能写 # 前缀
        expect(desc.branchMap.entity_type_tag.params[0].label).toBe('标签 ID');
        expect(desc.branchMap.entity_type_tag.params[0].hint).toContain('不加 #');

        expect(desc.branchMap.any.params).toEqual([]);
    });

    test('枚举值带中文标签，关系值四个选项', () => {
        const desc = ruleSpec.fromFieldSpec(basicAiOrientSpec());
        const relation = desc.common[0];
        expect(relation.options.map((o) => o.value)).toEqual(['friendly', 'neutral', 'hostile', 'unknown']);
        expect(relation.options.map((o) => o.label)).toEqual(['友方', '中立', '敌对', '未知']);

        const hostility = desc.branchMap.hostility.params[0];
        expect(hostility.control).toBe('select');
        expect(hostility.options.map((o) => o.value)).toEqual(['enemy', 'neutral', 'passive']);
        expect(hostility.options.map((o) => o.label)).toEqual(['敌对生物', '中立', '被动生物']);
    });

    test('非规则表字段返回 not_rule_array 而不是抛错', () => {
        expect(ruleSpec.fromFieldSpec(fieldSpecs.getFieldSpec('subsystem', 'aim_outputs', TYPE_ID)).ok).toBe(false);
        expect(ruleSpec.fromFieldSpec(fieldSpecs.getFieldSpec('subsystem', 'definition', TYPE_ID)).ok).toBe(false);
        expect(ruleSpec.fromFieldSpec(null).ok).toBe(false);
    });

    test('字段里有两个数组 oneOf 时标 ambiguous', () => {
        const one = {
            type: 'array',
            items: { oneOf: [{ properties: { type: { enum: ['a'] } }, required: ['type'] }] },
        };
        const desc = ruleSpec.fromFieldSpec({
            type: 'object',
            properties: { first: one, second: one },
        });
        expect(desc.ok).toBe(true);
        expect(desc.rulesKey).toBe('first');
        expect(desc.ambiguous).toBe(true);
    });

    test('没有单值枚举判别列时返回 no_discriminator', () => {
        const desc = ruleSpec.buildDescriptor({
            type: 'array',
            items: {
                oneOf: [
                    { properties: { relation: { enum: ['a', 'b'] } } },
                    { properties: { score: { type: 'number' } } },
                ],
            },
        });
        expect(desc.ok).toBe(false);
        expect(desc.reason).toBe('no_discriminator');
    });

    test('字段本身是数组也能识别（rulesKey 为 null）', () => {
        const branch = (kind, own, ownType) => ({
            properties: Object.assign({
                kind: { enum: [kind], required: true },
                weight: { type: 'number', required: true },
            }, own),
            required: ['kind', 'weight', ownType],
        });
        const desc = ruleSpec.fromFieldSpec({
            type: 'array',
            items: { oneOf: [branch('a', { x: { type: 'string' } }, 'x'), branch('b', { y: { type: 'string' } }, 'y')] },
        });
        expect(desc.ok).toBe(true);
        expect(desc.rulesKey).toBe(null);
        // 各支都有的 weight 归公共列，只有 x / y 才是参数
        expect(desc.common.map((c) => c.field)).toEqual(['weight']);
        expect(desc.common[0].control).toBe('number');
        expect(desc.branchMap.a.params.map((p) => p.field)).toEqual(['x']);
        expect(desc.branchMap.a.label).toBe('a');
    });
});
