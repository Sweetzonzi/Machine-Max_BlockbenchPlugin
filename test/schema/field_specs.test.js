'use strict';

const fs = require('fs');
const path = require('path');
const { describe, test, expect } = require('bun:test');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const generatedPath = path.join(REPO_ROOT, 'src', 'doc', 'field_specs.generated.js');
const { buildManifest, render, DEFAULT_SOURCE, UPSTREAM_REVISION } = require('../../scripts/gen-field-specs.js');
const generated = require(generatedPath);
const ssTypes = require('../../src/core/subsystem_types.js');

describe('field_specs.generated.js', () => {
    test('生成物与当前 schema 逐字节一致', () => {
        const expected = render(buildManifest(DEFAULT_SOURCE));
        const actual = fs.readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n');
        expect(actual).toBe(expected);
    });

    test('覆盖上游 26 种 subsystem 类型', () => {
        expect(Object.keys(generated.SPECS.subsystem).length).toBe(26);
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:reactive_armor');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:track_controller');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:track_drive');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:regen_ammo_rack');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:ammo_rack');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:ammo_loader');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:joint_driver');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:coupler');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:warhead');
        expect(Object.keys(generated.SPECS.subsystem)).toContain('machine_max:basic_ai');
        expect(Object.keys(generated.SPECS.subsystem)).not.toContain('machine_max:regen_loader');
    });

    test('关键字段规格符合 docs/13 §5.2', () => {
        expect(generated.SPECS.sub_part.fields.projected_area).toEqual({
            type: 'tuple',
            tuple: [{ type: 'number' }, { type: 'number' }, { type: 'number' }],
            minItems: 3,
            maxItems: 3,
        });

        const textures = generated.SPECS.variant.fields.textures;
        expect(textures.oneOf).toHaveLength(2);
        expect(textures.oneOf[0].references).toBe('resource');
        expect(textures.oneOf[1].minProperties).toBe(1);
        expect(textures.oneOf[1].additionalProperties.references).toBe('resource');

        expect(generated.SPECS.sub_part.fields.start_bone.references).toBe('bone');
        expect(generated.SPECS.sub_part.fields.end_bones.items.references).toBe('bone');
        expect(generated.SPECS.sub_part.fields.mass_center.references).toBe('locator');
        expect(generated.SPECS.sub_part.fields.collide_in_assembly).toEqual({ type: 'boolean' });
        expect(generated.SPECS.interact_box.fields.bone.references).toBe('bone');
        expect(generated.SPECS.connector.fields.definition.references).toBe('resource');
        expect(generated.SPECS.interact_box.fields.signal_targets
            .additionalProperties.items.references).toBe('signal');
        expect(generated.SPECS.subsystem['machine_max:launcher'].fields.locator.references).toBe('locator');
        expect(generated.SPECS.subsystem['machine_max:engine'].fields.power_output.references).toBe('signal');

        // 上游 4fcd56e6：变体动画集 / 控制器集、变速箱离合反馈、动画关节执行器
        expect(generated.SPECS.variant.fields.animations.references).toBe('resource');
        expect(generated.SPECS.variant.fields.controllers.references).toBe('resource');
        expect(generated.SPECS.subsystem['machine_max:gearbox']
            .fields.clutch_outputs.additionalProperties.items.type).toBe('string');
        const jointDriver = generated.SPECS.subsystem['machine_max:joint_driver'];
        expect(jointDriver.required).toEqual(['type', 'definition', 'connector']);
        expect(jointDriver.fields.connector.references).toBe('connector');

        // 上游锁扣：连接点与可选状态信号表都由 schema 驱动。
        const coupler = generated.SPECS.subsystem['machine_max:coupler'];
        expect(coupler.required).toEqual(['type', 'definition', 'connector']);
        expect(coupler.fields.connector.references).toBe('connector');
        expect(coupler.fields.state_outputs.additionalProperties.items.type).toBe('string');
        expect(coupler.schema).toBe('subsystem/dynamic/coupler_dynamic_attr.schema.json');

        // 上游 warhead / basic_ai（2026-12）：安装级只有型号引用与嵌套结构
        const warhead = generated.SPECS.subsystem['machine_max:warhead'];
        expect(warhead.required).toEqual(['type', 'definition']);
        expect(warhead.fields.definition.references).toBe('resource');
        expect(warhead.schema).toBe('subsystem/dynamic/warhead_dynamic_attr.schema.json');

        const basicAi = generated.SPECS.subsystem['machine_max:basic_ai'];
        expect(basicAi.required).toEqual(['type', 'definition']);
        // 0448efdc：输出接线拍平成一级 aim_outputs（与 control_outputs 同构）
        expect(basicAi.fields.aim_outputs.additionalProperties.items.type).toBe('string');
        expect(basicAi.fields.outputs).toBeUndefined();
        // 64451dcd：目标关系规则压平为 type + relation + 参数，schema 用五支 oneOf 表达；
        // 每支都带 additionalProperties:false，所以「恰好一组参数」由 oneOf 自身保证。
        const rule = basicAi.fields.orient.properties.target_relations.items;
        expect(rule.oneOf).toHaveLength(5);
        const byType = {};
        for (const branch of rule.oneOf) {
            expect(branch.type).toBe('object');
            expect(branch.additionalProperties).toBe(false);
            byType[branch.properties.type.enum[0]] = branch;
        }
        expect(Object.keys(byType)).toEqual(['team', 'entity_type', 'entity_type_tag', 'any', 'hostility']);
        expect(byType.team.properties.relation.enum).toEqual(['friendly', 'neutral', 'hostile', 'unknown']);
        expect(byType.team.properties.name.required).toBe(true);
        expect(byType.team.properties.id).toBeUndefined();
        // 上一版的两处 $ref 笔误已修，entity_type / entity_type_tag 恢复资源位置校验
        expect(byType.entity_type.properties.id.references).toBe('resource');
        expect(byType.entity_type_tag.properties.id.references).toBe('resource');
        expect(byType.any.properties.id).toBeUndefined();
        expect(byType.hostility.properties.value.enum).toEqual(['enemy', 'neutral', 'passive']);
        expect(basicAi.schema).toBe('subsystem/dynamic/basic_ai_dynamic_attr.schema.json');
    });

    test('overwrite 结构与 nullable 按 schema / 上游 Optional', () => {
        expect(Object.keys(generated.SPECS.hit_box.fields.overwrite.properties)).toEqual([
            'physics', 'armor', 'sounds',
        ]);
        expect(Object.keys(generated.SPECS.hit_box.fields.overwrite.properties.armor.properties))
            .toContain('impact_modifiers');
        expect(Object.keys(generated.SPECS.connector.fields.overwrite.properties)).toHaveLength(11);
        expect(generated.SPECS.connector.fields.overwrite.properties)
            .toHaveProperty('impact_absorption_destroyed');
        expect(generated.SPECS.connector.fields.overwrite.properties.impact_absorption.maximum)
            .toBe(1);
        expect(generated.SPECS.hit_box.fields.overwrite.nullable).toBe(true);
        expect(generated.SPECS.connector.fields.overwrite.nullable).toBe(true);
        expect(generated.SPECS.hit_box.fields.overwrite.additionalProperties).toBe(false);
    });

    test('required map / 必填字段进入规格', () => {
        expect(generated.SPECS.interact_box.required).toEqual(['bone', 'signal_targets']);
        expect(generated.SPECS.interact_box.fields.signal_targets.required).toBe(true);
        const rack = generated.SPECS.subsystem['machine_max:regen_ammo_rack'];
        expect(rack.required).toContain('belt_definition');
        expect(rack.fields.belt_definition.properties.pattern.minItems).toBe(1);
        // 交付规格里的 Optional 子块（Java AmmoBelt 的 container_id / recharge）
        expect(rack.fields.belt_definition.properties.container_id.nullable).toBe(true);
        expect(rack.fields.belt_definition.properties.recharge.nullable).toBe(true);
        expect(generated.SPECS.subsystem['machine_max:launcher'].required).toEqual([
            'type', 'definition', 'locator',
        ]);
        // 发射器自己发起供弹发现：查询表是实例字段
        expect(generated.SPECS.subsystem['machine_max:launcher']
            .fields.ammo_discovery_targets.additionalProperties.items.type).toBe('string');
    });

    test('容器与内部字段不进入字段表', () => {
        for (const kind of ['part', 'variant', 'sub_part']) {
            const fields = generated.SPECS[kind].fields;
            for (const container of generated.CONTAINERS[kind] || []) {
                expect(fields[container]).toBeUndefined();
            }
        }
        expect(generated.SPECS.part.fields.element_markers).toBeUndefined();
        expect(generated.SPECS.sub_part.fields.auto_end_bones).toBeUndefined();
        expect(generated.SPECS.subsystem['machine_max:track_controller'].fields.$schema).toBeUndefined();
    });

    test('副作用表覆盖 8 个字段 / 6 条规则', () => {
        expect(Object.keys(generated.SIDE_EFFECTS)).toHaveLength(8);
        expect(new Set(Object.values(generated.SIDE_EFFECTS)).size).toBe(6);
        expect(generated.SPECS.sub_part.fields.start_bone.sideEffect)
            .toBe('migrate_sub_part_marker');
        expect(generated.SPECS.connector.fields.locator.sideEffect)
            .toBe('migrate_connector_marker');
        expect(generated.SPECS.subsystem['machine_max:engine'].fields.type.sideEffect)
            .toBe('rebuild_type_fields');
    });

    test('provenance 记录 88 个 schema 与源 hash', () => {
        expect(generated.PROVENANCE.source_revision).toBe(UPSTREAM_REVISION);
        expect(generated.PROVENANCE.source_files).toBe(88);
        expect(generated.PROVENANCE.source_sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(generated.PROVENANCE.source_root)
            .toBe('src/builtin/builtin/machine_max/docs/en_us/schemas');
    });

    test('注册表与 schema 的类型集合、字段必填性一致', () => {
        const registryTypes = ssTypes.getAllTypes().map((t) => t.id).sort();
        expect(registryTypes).toEqual(Object.keys(generated.SPECS.subsystem).sort());

        for (const type of ssTypes.getAllTypes()) {
            const spec = generated.SPECS.subsystem[type.id];
            const specFields = Object.keys(spec.fields);
            const required = spec.required || [];
            for (const field of type.dynamicFields || []) {
                // 注册表不能凭空造字段：面板写下去的值必须过得了 schema 校验
                expect(specFields).toContain(field.field);
                expect(required.indexOf(field.field) >= 0).toBe(!!field.required);
            }
        }
    });

    test('观瞄重构（8a027167）新增字段仍在规格中', () => {
        // part_definition_schema 的 type=const regular（插件只编辑 regular，省略即默认）
        expect(generated.SPECS.part.fields.type).toEqual({
            type: 'string',
            enum: ['regular'],
        });

        const seat = generated.SPECS.subsystem['machine_max:seat'].fields;
        expect(seat.first_hud_layout.references).toBe('resource');
        expect(seat.third_hud_layout.references).toBe('resource');
        // Optional 无默认值的安装级覆盖：Codec 用 .nullable() 表达三态
        expect(seat.allow_use_items).toEqual({ type: 'boolean', nullable: true });
    });
});
