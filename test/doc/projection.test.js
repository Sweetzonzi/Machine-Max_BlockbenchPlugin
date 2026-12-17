'use strict';

const { describe, test, expect, beforeEach } = require('bun:test');
const projection = require('../../src/doc/projection.js');
const helpers = require('../helpers.js');
const mock = require('../mocks/blockbench.js');

const BONES = [
    { uuid: '11111111-1111-1111-1111-111111111111', name: 'hull' },
    { uuid: '22222222-2222-2222-2222-222222222222', name: 'hatch' },
    { uuid: '33333333-3333-3333-3333-333333333333', name: '底盘骨骼' },
    { uuid: '77777777-7777-7777-7777-777777777777', name: 'con' },
];

function definitionOnly(node, kind) {
    return projection.projectOut(node, { kind: kind || 'part' }, { for: 'read' })
        .definition;
}

beforeEach(() => {
    mock.installBones(BONES);
});

describe('doc/projection.in', () => {
    test('单变体简写按 model 字段判定，变体名 model 不被吞掉', () => {
        const single = {
            namespace: 'machine_max',
            variants: {
                model: 'machine_max:model/hull',
                textures: { default: 'machine_max:textures/hull' },
                tags: [],
                sub_parts: {},
            },
        };
        const wrapped = projection.normalizeShorthand('part', single, {
            namespace: 'machine_max',
        });
        expect(Object.keys(wrapped.variants)).toEqual(['default']);

        const namedModel = {
            namespace: 'machine_max',
            variants: {
                model: {
                    model: 'machine_max:model/hull',
                    textures: { default: 'machine_max:textures/hull' },
                    tags: [],
                    sub_parts: {},
                },
            },
        };
        const map = projection.normalizeShorthand('part', namedModel, {
            namespace: 'machine_max',
        });
        expect(Object.keys(map.variants)).toEqual(['model']);
    });

    test('单子零件简写落到 sub_part.machine_max.main（模组简写 codec 硬编码该键）', () => {
        const definition = {
            model: 'machine_max:model/hull',
            textures: { default: 'machine_max:textures/hull' },
            tags: [],
            sub_parts: {
                mass: 12,
                start_bone: 'hull',
            },
        };
        for (const namespace of ['machine_max', 'k17']) {
            const normalized = projection.normalizeShorthand('variant', definition, {
                namespace: namespace,
            });
            expect(Object.keys(normalized.sub_parts)).toEqual(['sub_part.machine_max.main']);
        }
    });

    test('非规范 key {chassis:{...}} 返回 invalid_format，不被吞成 default', () => {
        const definition = {
            model: 'machine_max:model/hull',
            textures: { default: 'machine_max:textures/hull' },
            tags: [],
            sub_parts: {
                chassis: { mass: 1 },
            },
        };
        const result = projection.projectIn(definition, {
            kind: 'variant',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            mode: 'create',
            parentPath: ['parts', 'hull', 'variants', 'default'],
        });
        expect(result.ok).toBe(false);
        expect(result.errors[0].code).toBe('invalid_format');
    });

    test('textures 字符串归一化为 map', () => {
        const definition = {
            model: 'machine_max:model/hull',
            textures: 'machine_max:textures/hull',
            tags: [],
            sub_parts: {},
        };
        const result = projection.projectIn(definition, {
            kind: 'variant',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            mode: 'create',
        });
        expect(result.ok).toBe(true);
        expect(result.node.textures).toEqual({ default: 'machine_max:textures/hull' });
    });

    test('required 占位 / null / "null" 归一化', () => {
        const definition = {
            type: 'machine_max:engine',
            definition: null,
            power_output: 'null',
            speed_outputs: {},
        };
        const result = projection.projectIn(definition, {
            kind: 'subsystem',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            mode: 'create',
        });
        expect(result.ok).toBe(true);
        expect(result.node.definition).toBe('');
        expect(result.node.power_output).toBe('');
    });

    test('required map 的 null 归一化；可选 map 缺失补空表', () => {
        const definition = {
            type: 'machine_max:transmission',
            definition: 'machine_max:simple_transmission',
            power_outputs: null,
        };
        const result = projection.projectIn(definition, {
            kind: 'subsystem',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            mode: 'create',
        });
        expect(result.ok).toBe(true);
        expect(result.node.power_outputs).toEqual({});

        // 可选 map（装弹机的上游查询表）缺失时由 Codec 默认补 {}，
        // decode 出来的对象因此总是带键，避免下游按 undefined 分支
        const loader = projection.projectIn({
            type: 'machine_max:ammo_loader',
            definition: 'machine_max:30mm_2a90_ammo_loader',
        }, {
            kind: 'subsystem',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            mode: 'create',
        });
        expect(loader.ok).toBe(true);
        expect(loader.node.ammo_discovery_targets).toEqual({});
        expect(loader.node.ammo_discovery_inputs).toEqual([]);
    });

    test('hit_boxes 骨骼名 → UUID；未解析保留并进 unresolved', () => {
        const definition = helpers.createConfig().parts.hull;
        const sp = definition.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.hit_boxes = {
            hull: sp.hit_boxes['11111111-1111-1111-1111-111111111111'],
            '不存在骨骼': { id: 'part', type: 'box' },
        };
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(true);
        const outSp = result.node.variants.default.sub_parts['sub_part.machine_max.main'];
        expect(outSp.hit_boxes['11111111-1111-1111-1111-111111111111']).toBeDefined();
        expect(outSp.hit_boxes['不存在骨骼']).toBeDefined();
        expect(result.unresolved.bones.some((b) => b.field === 'hit_box_key')).toBe(true);
    });

    test('invalid_enum 在 decode 之后被 validateValues 拒绝', () => {
        const definition = helpers.createConfig().parts.hull;
        const sp = definition.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.hit_boxes['11111111-1111-1111-1111-111111111111'].type = 'banana';
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(false);
        expect(result.errors.some((e) => e.code === 'invalid_enum')).toBe(true);
    });

    test('配置引用断裂返回 unresolved_config_ref', () => {
        const definition = helpers.createConfig().parts.hull;
        const sp = definition.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.subsystems['subsystem.machine_max.engine'].power_output = 'connector.machine_max.missing';
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(false);
        expect(result.errors.some((e) => e.code === 'unresolved_config_ref')).toBe(true);
    });

    test('信号目标跨子零件命中：整件投影按整个变体解析', () => {
        const definition = helpers.createConfig().parts.hull;
        const variant = definition.variants.default;
        variant.sub_parts['sub_part.machine_max.gun'] = helpers.createSubPart({
            start_bone: 'hatch',
            hit_boxes: {},
            interact_boxes: {},
            connectors: {},
            subsystems: {
                'subsystem.machine_max.aux_engine': {
                    type: 'machine_max:engine',
                    definition: 'machine_max:engine',
                    power_output: '',
                    speed_outputs: {},
                },
            },
        });
        const sp = variant.sub_parts['sub_part.machine_max.main'];
        sp.subsystems['subsystem.machine_max.engine'].speed_outputs = {
            engine_speed: ['subsystem.machine_max.aux_engine'],
        };
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.errors).toEqual([]);
        expect(result.ok).toBe(true);
    });

    test('单子零件投影：siblingSubParts 提供兄弟子零件时跨子零件目标命中', () => {
        const variant = helpers.createVariant();
        const gun = helpers.createSubPart({
            start_bone: 'hatch',
            hit_boxes: {},
            interact_boxes: {},
            connectors: {},
            subsystems: {
                'subsystem.machine_max.aux_engine': {
                    type: 'machine_max:engine',
                    definition: 'machine_max:engine',
                    power_output: '',
                    speed_outputs: {},
                },
            },
        });
        const definition = variant.sub_parts['sub_part.machine_max.main'];
        definition.subsystems['subsystem.machine_max.engine'].speed_outputs = {
            engine_speed: ['subsystem.machine_max.aux_engine'],
        };
        const ctx = {
            kind: 'sub_part',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            mode: 'create',
            parentPath: ['parts', 'hull', 'variants', 'default',
                'sub_parts', 'sub_part.machine_max.main'],
        };
        // 不传兄弟子零件 → 退回「只有本次节点」，跨子零件目标判成断裂
        const alone = projection.projectIn(definition, Object.assign({}, ctx));
        expect(alone.ok).toBe(false);
        expect(alone.errors.some((e) => e.code === 'unresolved_config_ref')).toBe(true);

        const withSiblings = projection.projectIn(definition, Object.assign({}, ctx, {
            siblingSubParts: { 'sub_part.machine_max.gun': gun },
        }));
        expect(withSiblings.errors).toEqual([]);
        expect(withSiblings.ok).toBe(true);
    });

    test('碰撞箱子系统关联跨子零件命中：整件投影按整个变体解析', () => {
        const definition = helpers.createConfig().parts.hull;
        const variant = definition.variants.default;
        variant.sub_parts['sub_part.machine_max.gun'] = helpers.createSubPart({
            start_bone: 'hatch',
            hit_boxes: {},
            interact_boxes: {},
            connectors: {},
            subsystems: {
                'subsystem.machine_max.aux_engine': {
                    type: 'machine_max:engine',
                    definition: 'machine_max:engine',
                    power_output: '',
                    speed_outputs: {},
                },
            },
        });
        const sp = variant.sub_parts['sub_part.machine_max.main'];
        sp.hit_boxes['11111111-1111-1111-1111-111111111111'].subsystem
            = 'subsystem.machine_max.aux_engine';
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.errors).toEqual([]);
        expect(result.ok).toBe(true);
    });

    test('碰撞箱子系统仍拒绝其它变体的同名子系统', () => {
        const definition = helpers.createConfig().parts.hull;
        const variant = definition.variants.default;
        variant.sub_parts['sub_part.machine_max.gun'] = helpers.createSubPart({
            start_bone: 'hatch',
            hit_boxes: {},
            interact_boxes: {},
            connectors: {},
            subsystems: {
                'subsystem.machine_max.aux_engine': {
                    type: 'machine_max:engine',
                    definition: 'machine_max:engine',
                    power_output: '',
                    speed_outputs: {},
                },
            },
        });
        variant.sub_parts['sub_part.machine_max.main'].hit_boxes['11111111-1111-1111-1111-111111111111'].subsystem
            = 'subsystem.machine_max.aux_engine';
        const alt = helpers.deepClone(variant);
        // 从 default 移除安装并只保留 alt：default 的碰撞箱不能借用 alt 的同名实例
        delete variant.sub_parts['sub_part.machine_max.gun'].subsystems['subsystem.machine_max.aux_engine'];
        definition.variants.alt = alt;
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(false);
        expect(result.errors.some((e) => e.code === 'unresolved_config_ref'
            && e.got === 'subsystem.machine_max.aux_engine'
            && e.path[3] === 'default')).toBe(true);
    });

    test('单子零件投影：siblingSubParts 提供兄弟子零件时跨子零件碰撞箱关联命中', () => {
        const variant = helpers.createVariant();
        const gun = helpers.createSubPart({
            start_bone: 'hatch',
            hit_boxes: {},
            interact_boxes: {},
            connectors: {},
            subsystems: {
                'subsystem.machine_max.aux_engine': {
                    type: 'machine_max:engine',
                    definition: 'machine_max:engine',
                    power_output: '',
                    speed_outputs: {},
                },
            },
        });
        const definition = variant.sub_parts['sub_part.machine_max.main'];
        definition.hit_boxes['11111111-1111-1111-1111-111111111111'].subsystem
            = 'subsystem.machine_max.aux_engine';
        const ctx = {
            kind: 'sub_part',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            mode: 'create',
            parentPath: ['parts', 'hull', 'variants', 'default',
                'sub_parts', 'sub_part.machine_max.main'],
        };
        const alone = projection.projectIn(definition, Object.assign({}, ctx));
        expect(alone.ok).toBe(false);
        expect(alone.errors.some((e) => e.code === 'unresolved_config_ref')).toBe(true);

        const withSiblings = projection.projectIn(definition, Object.assign({}, ctx, {
            siblingSubParts: { 'sub_part.machine_max.gun': gun },
        }));
        expect(withSiblings.errors).toEqual([]);
        expect(withSiblings.ok).toBe(true);
    });

    test('reset_fields 只算顶层，不递归', () => {
        const existing = helpers.createPart();
        const definition = helpers.createPart();
        delete definition.icon;
        delete definition.variants.default.tags;
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'replace',
            parentPath: ['parts', 'hull'],
            existing: existing,
        });
        expect(result.ok).toBe(true);
        expect(result.reset_fields).toEqual(['icon']);
    });

    test('reset_fields 把显式 null 视为已提供（即使归一化删除）', () => {
        const existing = helpers.createVariant({ animations: 'machine_max:run' });
        const definition = {
            model: 'machine_max:model/hull',
            textures: null,
            tags: [],
            sub_parts: {},
        };
        const result = projection.projectIn(definition, {
            kind: 'variant',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            mode: 'replace',
            existing: existing,
            parentPath: ['parts', 'hull', 'variants', 'default'],
        });
        expect(result.ok).toBe(true);
        expect(result.reset_fields).toEqual(['animations', 'controllers']);
    });

    test('markerPlan 覆盖 4 类标记并按优先级去重', () => {
        const definition = helpers.createPart();
        const sp = definition.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.hit_boxes = {
            '底盘骨骼': { id: 'part', type: 'box', overwrite: null },
        };
        sp.interact_boxes['interact.machine_max.door'].bone = 'hatch';
        sp.connectors['connector.machine_max.hatch'].locator = 'con';
        const result = projection.projectIn(definition, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            mode: 'create',
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(true);
        const types = result.markerPlan.map((m) => m.type).sort();
        expect(types).toContain('sub_part');
        expect(types).toContain('hit_box');
        expect(types).toContain('interact_box');
        expect(types).toContain('connector');
        expect(result.markerPlan.every((m) => m.partId === 'hull')).toBe(true);
    });

    test('markerCleanup 的 sub_part 级包含旧 config_refs / uuids', () => {
        const existing = helpers.createSubPart();
        const result = projection.projectIn(helpers.createSubPart(), {
            kind: 'sub_part',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            subPartKey: 'sub_part.machine_max.main',
            oldKey: 'sub_part.machine_max.old',
            mode: 'rename',
            existing: existing,
        });
        expect(result.ok).toBe(true);
        expect(result.markerCleanup.scope).toBe('sub_part');
        expect(result.markerCleanup.config_refs).toContain('sub_part.machine_max.old');
        expect(result.markerCleanup.config_refs).toContain('connector.machine_max.hatch');
        expect(result.markerCleanup.uuids).toContain('11111111-1111-1111-1111-111111111111');
        expect(result.markerCleanup.uuids).toContain('22222222-2222-2222-2222-222222222222');
    });
});

describe('doc/projection.out / round-trip', () => {
    test('read 模式剥内部字段、hit_boxes UUID→骨骼名、保持 map', () => {
        const config = helpers.createConfig();
        const part = config.parts.hull;
        const out = projection.projectOut(part, { kind: 'part' }, { for: 'read' });
        expect(out.definition.element_markers).toBeUndefined();
        expect(out.definition._uiState).toBeUndefined();
        const sp = out.definition.variants.default.sub_parts['sub_part.machine_max.main'];
        expect(sp.hit_boxes.hull).toBeDefined();
        expect(sp.interact_boxes['interact.machine_max.door']._uuid).toBeUndefined();
        expect(sp.connectors['connector.machine_max.hatch']._marker_uuid).toBeUndefined();
        expect(Object.keys(out.definition.variants)).toEqual(['default']);
    });

    test('round-trip：in(out(node)) 结构等价且 reset_fields 为空', () => {
        const config = helpers.createConfig();
        const part = config.parts.hull;
        const sp = part.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.hydrodynamics = {};
        sp.subsystems['subsystem.machine_max.engine'].definition = '';
        sp.subsystems['subsystem.machine_max.engine'].speed_outputs = {};
        sp.interact_boxes['interact.machine_max.door'].signal_targets = {};
        const first = definitionOnly(part);
        const result = projection.projectIn(first, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            mode: 'replace',
            existing: part,
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(true);
        expect(result.reset_fields).toEqual([]);
        const second = definitionOnly(result.node);
        expect(second).toEqual(first);
    });

    test('export 模式折叠单变体 / textures，但 sub_parts 永不折叠', () => {
        const config = helpers.createConfig();
        const menu = config.parts.hull.variants.default.textures;
        expect(menu).toEqual({ default: 'machine_max:textures/hull' });
        const out = projection.projectOut(config.parts.hull, { kind: 'part' }, { for: 'export' });
        expect(Array.isArray(out.definition.variants)).toBe(false);
        expect(out.definition.variants.model).toBe('machine_max:model/hull');
        expect(out.definition.variants.textures).toBe('machine_max:textures/hull');
        expect(Object.keys(out.definition.variants.sub_parts))
            .toEqual(['sub_part.machine_max.main']);
    });

    test('read 模式保留 required 空字符串与空 map', () => {
        const config = helpers.createConfig();
        const sp = config.parts.hull.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.subsystems = {
            'subsystem.machine_max.transmission': {
                type: 'machine_max:transmission',
                definition: '',
                power_outputs: {},
            },
        };
        const out = projection.projectOut(config.parts.hull, { kind: 'part' }, { for: 'read' });
        const sub = out.definition.variants.default.sub_parts['sub_part.machine_max.main']
            .subsystems['subsystem.machine_max.transmission'];
        expect(sub.definition).toBe('');
        expect(sub.power_outputs).toEqual({});
    });

    test('round-trip 覆盖 definition:"" / 空 required map / 未解析骨骼', () => {
        const config = helpers.createConfig();
        const part = config.parts.hull;
        part.variants.default.model = 'machine_max:model/hull';
        const sp = part.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.hydrodynamics = {};
        sp.hit_boxes['11111111-1111-1111-1111-111111111111'].subsystem = '';
        sp.interact_boxes['interact.machine_max.door'].signal_targets = {};
        sp.connectors['connector.machine_max.hatch'].definition = '';
        sp.connectors['connector.machine_max.hatch'].signal_targets = {};
        sp.subsystems = {
            'subsystem.machine_max.engine': {
                type: 'machine_max:engine',
                definition: '',
                power_output: '',
                speed_outputs: {},
            },
            'subsystem.machine_max.transmission': {
                type: 'machine_max:transmission',
                definition: '',
                power_outputs: {},
            },
            'subsystem.machine_max.rack': {
                type: 'machine_max:regen_ammo_rack',
                definition: '',
                // 导入按 minItems 校验配弹：空 pattern 会被判非法，这里给一条；
                // 其余键按 decode 后的形状写全（Optional 子块是 null）
                belt_definition: {
                    container_id: null,
                    label: '',
                    pattern: [{ ammo: 'machine_max:30mm_3ubr6_ap', count: 1 }],
                    length: 150,
                    recharge: null,
                },
                ammo_discovery_inputs: [],
            },
            'subsystem.machine_max.launcher': {
                type: 'machine_max:launcher',
                definition: '',
                locator: '',
                fire_animation: 'fire',
                ammo_outputs: {},
                ammo_discovery_targets: {},
                loader_discovery_targets: {},
                loader_time_multipliers: {},
            },
        };

        const first = definitionOnly(part);
        const result = projection.projectIn(first, {
            kind: 'part',
            namespace: 'machine_max',
            partId: 'hull',
            variantName: 'default',
            mode: 'replace',
            existing: part,
            parentPath: ['parts', 'hull'],
        });
        expect(result.ok).toBe(true);
        expect(result.reset_fields).toEqual([]);
        expect(result.unresolved.bones).toEqual([]);
        expect(definitionOnly(result.node)).toEqual(first);
    });

    test('export 保留 required 空字符串与 required 空 map', () => {
        const config = helpers.createConfig();
        const part = config.parts.hull;
        const sp = part.variants.default.sub_parts['sub_part.machine_max.main'];
        sp.interact_boxes['interact.machine_max.door'].signal_targets = {};
        sp.subsystems = {
            'subsystem.machine_max.basic': {
                type: 'machine_max:basic',
                definition: '',
            },
            'subsystem.machine_max.transmission': {
                type: 'machine_max:transmission',
                definition: '',
                power_outputs: {},
            },
            'subsystem.machine_max.car_controller': {
                type: 'machine_max:car_controller',
                definition: '',
                control_outputs: {},
            },
            'subsystem.machine_max.rack': {
                type: 'machine_max:regen_ammo_rack',
                definition: '',
                belt_definition: { pattern: [], length: 1 },
            },
        };

        const out = projection.projectOut(part, { kind: 'part' }, { for: 'export' });
        expect(out.errors).toBeUndefined();
        const spOut = out.definition.variants.sub_parts['sub_part.machine_max.main'];
        const subsystems = spOut.subsystems;

        expect(spOut.interact_boxes['interact.machine_max.door'].signal_targets).toEqual({});
        expect(subsystems['subsystem.machine_max.basic'].definition).toBe('');
        expect(subsystems['subsystem.machine_max.transmission'].power_outputs).toEqual({});
        expect(subsystems['subsystem.machine_max.car_controller'].control_outputs).toEqual({});
        expect(subsystems['subsystem.machine_max.rack'].belt_definition)
            .toEqual({ pattern: [], length: 1 });
    });

    test('out 不修改内部树', () => {
        const config = helpers.createConfig();
        const before = helpers.deepClone(config.parts.hull);
        projection.projectOut(config.parts.hull, { kind: 'part' }, { for: 'read' });
        expect(config.parts.hull).toEqual(before);
    });
});
