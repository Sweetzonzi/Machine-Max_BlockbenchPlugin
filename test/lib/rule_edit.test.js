'use strict';

// 规则表的数组操作全在 lib/rule_edit.js：组件只渲染 + emit。
// 这里钉住三条容易退化的行为：切分支整行重建、调序不越界、摘要读得懂。

const { describe, test, expect } = require('bun:test');

const fieldSpecs = require('../../src/doc/field_specs.js');
const ruleSpec = require('../../src/doc/rule_spec.js');
const ruleEdit = require('../../src/lib/rule_edit.js');

const desc = ruleSpec.fromFieldSpec(fieldSpecs.getFieldSpec('subsystem', 'orient', 'machine_max:basic_ai'));

describe('rule_edit 默认值', () => {
    test('新规则默认 team / friendly / 空队伍名', () => {
        expect(ruleEdit.defaultRule(desc)).toEqual({ type: 'team', relation: 'friendly', name: '' });
    });

    test('描述无效时返回空对象而不是抛错', () => {
        expect(ruleEdit.defaultRule({ ok: false })).toEqual({});
        expect(ruleEdit.defaultRule(null)).toEqual({});
    });
});

describe('rule_edit 切分支', () => {
    test('切到 any 丢掉 name，保住 relation', () => {
        const rule = { type: 'team', relation: 'hostile', name: 'blue' };
        expect(ruleEdit.rebuildForBranch(desc, rule, 'any')).toEqual({ type: 'any', relation: 'hostile' });
    });

    test('切到 hostility 补上 value 的默认值', () => {
        const rule = { type: 'team', relation: 'neutral', name: 'blue' };
        expect(ruleEdit.rebuildForBranch(desc, rule, 'hostility'))
            .toEqual({ type: 'hostility', relation: 'neutral', value: 'enemy' });
    });

    test('切到 entity_type 只保留 id，不残留旧的 name', () => {
        const rule = { type: 'team', relation: 'friendly', name: 'blue' };
        const next = ruleEdit.rebuildForBranch(desc, rule, 'entity_type');
        expect(next).toEqual({ type: 'entity_type', relation: 'friendly', id: '' });
        expect(next.name).toBeUndefined();
    });

    test('未知分支值原样写入（校验会拦，不在这里静默改）', () => {
        const next = ruleEdit.rebuildForBranch(desc, { type: 'team', relation: 'friendly', name: 'a' }, 'vehicle');
        expect(next.type).toBe('vehicle');
    });
});

describe('rule_edit 增删与调序', () => {
    test('addRule 追加且不改入参', () => {
        const before = [{ type: 'any', relation: 'hostile' }];
        const after = ruleEdit.addRule(before, desc);
        expect(after.length).toBe(2);
        expect(after[1]).toEqual({ type: 'team', relation: 'friendly', name: '' });
        expect(before.length).toBe(1);
    });

    test('removeRule 越界返回原表拷贝', () => {
        const before = [{ type: 'any', relation: 'hostile' }];
        expect(ruleEdit.removeRule(before, 5).length).toBe(1);
        expect(ruleEdit.removeRule(before, 0)).toEqual([]);
    });

    test('moveRule 上下移与边界', () => {
        const list = [{ type: 'any', relation: 'hostile' }, { type: 'any', relation: 'friendly' }];
        expect(ruleEdit.moveRule(list, 1, -1)).toEqual([
            { type: 'any', relation: 'friendly' }, { type: 'any', relation: 'hostile' },
        ]);
        expect(ruleEdit.moveRule(list, 0, -1)).toEqual(list);
        expect(ruleEdit.moveRule(list, 1, 1)).toEqual(list);
    });

    test('setField 只改指定行', () => {
        const list = [{ type: 'team', relation: 'friendly', name: 'a' }, { type: 'any', relation: 'hostile' }];
        const next = ruleEdit.setField(list, 0, 'name', 'b');
        expect(next[0].name).toBe('b');
        expect(list[0].name).toBe('a');
    });

    test('readRules 容错：非数组当空表', () => {
        expect(ruleEdit.readRules(undefined)).toEqual([]);
        expect(ruleEdit.readRules({ a: 1 })).toEqual([]);
        expect(ruleEdit.readRules([1])).toEqual([1]);
    });
});

describe('rule_edit 容器适配', () => {
    test('未配置与空表要能区分开（语义相反）', () => {
        expect(ruleEdit.isContainerConfigured({}, 'target_relations')).toBe(false);
        expect(ruleEdit.isContainerConfigured(undefined, 'target_relations')).toBe(false);
        expect(ruleEdit.isContainerConfigured({ target_relations: [] }, 'target_relations')).toBe(true);
        // 字段本身就是数组时 key 为 null
        expect(ruleEdit.isContainerConfigured([], null)).toBe(true);
        expect(ruleEdit.isContainerConfigured(null, null)).toBe(false);
    });

    test('读容器里的规则表，形状不对当空表', () => {
        expect(ruleEdit.readContainerRules({ target_relations: [{ type: 'any', relation: 'hostile' }] }, 'target_relations').length).toBe(1);
        expect(ruleEdit.readContainerRules({ target_relations: 'oops' }, 'target_relations')).toEqual([]);
        expect(ruleEdit.readContainerRules([{ type: 'any' }], null).length).toBe(1);
    });

    test('写回时保留容器里的其它键，且不改入参', () => {
        const before = { target_relations: [], extra: { keep: true } };
        const rules = [{ type: 'any', relation: 'hostile' }];
        const next = ruleEdit.writeContainerRules(before, 'target_relations', rules);
        expect(next.target_relations).toEqual(rules);
        expect(next.extra).toEqual({ keep: true });
        expect(before.target_relations).toEqual([]);
        // 写出的数组是拷贝，后续改原数组不会影响结果
        rules.push({ type: 'team' });
        expect(next.target_relations.length).toBe(1);
    });

    test('容器不是对象时新建一个', () => {
        expect(ruleEdit.writeContainerRules(undefined, 'target_relations', [])).toEqual({ target_relations: [] });
        expect(ruleEdit.writeContainerRules('oops', 'target_relations', [])).toEqual({ target_relations: [] });
    });
});

describe('rule_edit 关系着色档位', () => {
    test('四个关系值各自一档，未知值按 unknown 处理', () => {
        expect(ruleEdit.relationLevel('hostile')).toBe('hostile');
        expect(ruleEdit.relationLevel('friendly')).toBe('friendly');
        expect(ruleEdit.relationLevel('neutral')).toBe('neutral');
        expect(ruleEdit.relationLevel('unknown')).toBe('unknown');
        expect(ruleEdit.relationLevel('enemy')).toBe('unknown');
        expect(ruleEdit.relationLevel(undefined)).toBe('unknown');
    });

    test('每个档位都有颜色（下拉选中值与各选项共用）', () => {
        const { RULE_RELATION_COLORS } = require('../../src/core/constants.js');
        for (const level of ['hostile', 'friendly', 'neutral', 'unknown']) {
            expect(typeof RULE_RELATION_COLORS[level]).toBe('string');
            expect(RULE_RELATION_COLORS[level]).toMatch(/^#[0-9a-f]{6}$/i);
        }
    });
});

describe('rule_edit 摘要', () => {
    test('队伍规则读出「谁 → 什么关系」', () => {
        const s = ruleEdit.summarize(desc, { type: 'team', relation: 'friendly', name: 'blue' });
        expect(s.known).toBe(true);
        expect(s.text).toBe('队伍「blue」 → 友方');
    });

    test('any 规则没有参数段', () => {
        expect(ruleEdit.summarize(desc, { type: 'any', relation: 'hostile' }).text).toBe('任何目标 → 敌对');
    });

    test('空队伍名不显示空的参数段', () => {
        expect(ruleEdit.summarize(desc, { type: 'team', relation: 'friendly', name: '' }).text)
            .toBe('队伍 → 友方');
    });

    test('未知 branch 标成无法识别并带上原值', () => {
        const s = ruleEdit.summarize(desc, { type: 'vehicle', relation: 'hostile' });
        expect(s.known).toBe(false);
        expect(s.text).toBe('无法识别（vehicle）');
    });

    test('缺 type 与不是对象都要能显示成一行提示', () => {
        expect(ruleEdit.summarize(desc, { relation: 'hostile' }).text).toBe('无法识别（缺少类型）');
        expect(ruleEdit.summarize(desc, 'oops').known).toBe(false);
    });

    test('isKnownRule 认对象与分支', () => {
        expect(ruleEdit.isKnownRule(desc, { type: 'hostility', relation: 'neutral', value: 'passive' })).toBe(true);
        expect(ruleEdit.isKnownRule(desc, { type: 'vehicle' })).toBe(false);
        expect(ruleEdit.isKnownRule(desc, null)).toBe(false);
    });
});
