'use strict';

// 上游 f4dc09a70（带工作树改动）：座位安装级目标获取能力覆盖 seat.targeting。
// 覆盖 schema 快照、Codec 结构 / 语义、field_specs 值校验、collectIssues 跨字段规则、
// ops.setField 写入链路与座位面板编辑器。

const fs = require('fs');
const path = require('path');
const { describe, test, expect } = require('bun:test');
const {
    SubsystemDispatchCodec,
    SubsystemLoadCodec,
    SeatCodec,
    ViewpointTargetingCodec,
} = require('../../src/codec/codecs/subsystem_codec.js');
const ssTypes = require('../../src/core/subsystem_types.js');
const generated = require('../../src/doc/field_specs.generated.js');
const validate = require('../../src/doc/validate.js');
const { collectIssues } = require('../../src/services/validate.js');
const { collectAllIssues } = require('../../src/services/issues.js');
const { CODES } = require('../../src/core/validation_types.js');
const ops = require('../../src/ops/index.js');
const { stripJsonComments } = require('../../src/utils/file_writer.js');
const helpers = require('../helpers.js');

const ROOT = path.join(__dirname, '..', '..');
const SP_KEY = 'sub_part.machine_max.main';
const SS_KEY = 'subsystem.machine_max.gunner_seat';

function readJson(rel) {
    return JSON.parse(stripJsonComments(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
}

function seat(extra) {
    return Object.assign({
        type: 'machine_max:seat',
        definition: 'machine_max:default_seat',
    }, extra || {});
}

function decode(extra) {
    return SubsystemDispatchCodec.decode(seat(extra));
}

function encode(node) {
    return SubsystemDispatchCodec.encode(node);
}

function validateTargeting(targeting, completeness) {
    return validate.validateValues(seat({ targeting: targeting }), {
        kind: 'subsystem',
        typeId: 'machine_max:seat',
        path: ['parts', 'hull', 'variants', 'default', 'sub_parts', SP_KEY, 'subsystems', SS_KEY],
        completeness: completeness !== false,
    });
}

function targetPath(...rest) {
    return ['parts', 'hull', 'variants', 'default', 'sub_parts', SP_KEY, 'subsystems', SS_KEY]
        .concat(rest);
}

function configWithSeat(targeting, type) {
    const cfg = helpers.createConfig();
    cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY] = {
        type: type || 'machine_max:seat',
        definition: 'machine_max:default_seat',
        locator: 'hull',
        targeting: targeting === undefined ? null : targeting,
    };
    return cfg;
}

describe('上游快照：seat.targeting 与视点型号标定值', () => {
    test('中英文动态 seat schema 都提供可选 targeting 覆盖块', () => {
        for (const locale of ['en_us', 'zh_cn']) {
            const schema = readJson('src/builtin/builtin/machine_max/docs/' + locale
                + '/schemas/subsystem/dynamic/seat_dynamic_attr.schema.json');
            const targeting = schema.properties.targeting;
            expect(targeting.type).toBe('object');
            expect(targeting.additionalProperties).toBe(false);
            expect(targeting.required).toEqual(['search_range']);
            expect(Object.keys(targeting.properties).sort()).toEqual([
                'identify_range', 'lock_range', 'night_vision',
                'reference_silhouette_area', 'search_range',
            ]);
            expect(targeting.properties.search_range).toMatchObject({ type: 'number', exclusiveMinimum: 0 });
            expect(targeting.properties.identify_range).toMatchObject({ type: 'number', exclusiveMinimum: 0 });
            expect(targeting.properties.lock_range).toMatchObject({ type: 'number', exclusiveMinimum: 0 });
            expect(targeting.properties.night_vision).toMatchObject({
                type: 'number', minimum: 0, maximum: 1, default: 0,
            });
            expect(targeting.properties.reference_silhouette_area).toMatchObject({
                type: 'number', exclusiveMinimum: 0, default: 2.0,
            });
            expect(schema.required).not.toContain('targeting');
            expect(schema.examples.some((ex) => ex.targeting && ex.targeting.search_range === 64.0)).toBe(true);
        }
    });

    test('相机 / 炮镜 / 座位的静态 schema 与内置标定内容已同步', () => {
        for (const locale of ['en_us', 'zh_cn']) {
            for (const kind of ['camera', 'sight', 'seat']) {
                const schema = readJson('src/builtin/builtin/machine_max/docs/' + locale
                    + '/schemas/subsystem/static/' + kind + '_static_attr.schema.json');
                expect(schema.properties.targeting.type).toBe('object');
                expect(schema.properties.targeting.required).toEqual(['search_range']);
                expect(schema.properties.targeting.properties.reference_silhouette_area.default).toBe(2.0);
            }
        }
        const pod = readJson('src/builtin/builtin/machine_max/subsystems/camera/targeting_pod.json');
        expect(pod.targeting).toEqual({
            search_range: 128.0, identify_range: 64.0, lock_range: 128.0, night_vision: 0.45,
        });
        const gunner = readJson('src/builtin/builtin/machine_max/subsystems/sight/gunner_sight.json');
        expect(gunner.targeting).toEqual({ search_range: 128.0, identify_range: 64.0 });
        expect(gunner.targeting).not.toHaveProperty('lock_range');
        const commander = readJson('src/builtin/builtin/machine_max/subsystems/sight/commander_sight_dual_stb.json');
        expect(commander.targeting).toEqual({ search_range: 128.0, identify_range: 64.0, lock_range: 128.0 });
    });

    test('generated field_specs：可空覆盖对象、必填发现距离、各数值范围与禁止额外字段', () => {
        const field = generated.SPECS.subsystem['machine_max:seat'].fields.targeting;
        expect(field.type).toBe('object');
        expect(field.nullable).toBe(true);
        expect(field.additionalProperties).toBe(false);
        expect(field.properties.search_range).toEqual({
            type: 'number', integer: false, exclusiveMinimum: 0, required: true,
        });
        for (const key of ['identify_range', 'lock_range']) {
            expect(field.properties[key]).toEqual({
                type: 'number', integer: false, exclusiveMinimum: 0, nullable: true,
            });
        }
        expect(field.properties.night_vision).toEqual({
            type: 'number', integer: false, minimum: 0, maximum: 1,
        });
        expect(field.properties.reference_silhouette_area).toEqual({
            type: 'number', integer: false, exclusiveMinimum: 0,
        });
        expect(field).not.toHaveProperty('properties.night_vision.default');
        expect(field).not.toHaveProperty('properties.reference_silhouette_area.default');
        expect(generated.PROVENANCE.source_revision).toContain('f4dc09a70');
        expect(generated.PROVENANCE.source_files).toBe(90);
    });
});

describe('SeatCodec.targeting：结构往返与默认值', () => {
    test('省略 targeting 解码为 null，导出省略该键（沿用型号定义）', () => {
        for (const codec of [SubsystemDispatchCodec, SubsystemLoadCodec]) {
            const decoded = codec.decode(seat());
            expect(decoded.targeting).toBeNull();
            expect(codec.encode(decoded)).not.toHaveProperty('targeting');
        }
        expect(SubsystemDispatchCodec.decode(seat({ targeting: null })).targeting).toBeNull();
        expect(SubsystemDispatchCodec.encode(seat({ targeting: null }))).toEqual(seat());
    });

    test('只写 search_range：识别 / 锁定为 null，夜视 0、参考面积 2.0，导出省略默认值', () => {
        const decoded = decode({ targeting: { search_range: 500 } });
        expect(decoded.targeting).toEqual({
            search_range: 500,
            identify_range: null,
            lock_range: null,
            night_vision: 0,
            reference_silhouette_area: 2.0,
        });
        expect(encode(decoded).targeting).toEqual({ search_range: 500 });
        expect(decode(encode(decoded))).toEqual(decoded);
    });

    test('识别与锁定彼此独立：只赋一种能力、顺序任意、等于上限都合法', () => {
        const identifyOnly = decode({ targeting: { search_range: 500, identify_range: 400 } });
        expect(identifyOnly.targeting.identify_range).toBe(400);
        expect(identifyOnly.targeting.lock_range).toBeNull();
        expect(encode(identifyOnly).targeting).toEqual({ search_range: 500, identify_range: 400 });

        const lockOnly = decode({ targeting: { search_range: 500, lock_range: 450 } });
        expect(lockOnly.targeting.identify_range).toBeNull();
        expect(lockOnly.targeting.lock_range).toBe(450);
        expect(encode(lockOnly).targeting).toEqual({ search_range: 500, lock_range: 450 });

        const identifyFarther = decode({
            targeting: { search_range: 500, identify_range: 450, lock_range: 300 },
        });
        expect(identifyFarther.targeting.identify_range).toBe(450);
        expect(identifyFarther.targeting.lock_range).toBe(300);
        const lockFarther = decode({
            targeting: { search_range: 500, identify_range: 300, lock_range: 450 },
        });
        expect(lockFarther.targeting.identify_range).toBe(300);
        expect(lockFarther.targeting.lock_range).toBe(450);

        const equal = decode({
            targeting: {
                search_range: 500, identify_range: 500, lock_range: 500,
                night_vision: 1, reference_silhouette_area: 0.25,
            },
        });
        expect(encode(equal).targeting).toEqual({
            search_range: 500, identify_range: 500, lock_range: 500,
            night_vision: 1, reference_silhouette_area: 0.25,
        });
        expect(decode(encode(equal))).toEqual(equal);
    });

    test('显式默认值导出一致省略；完整值逐字段往返', () => {
        const zeroNight = decode({
            targeting: { search_range: 10, night_vision: 0, reference_silhouette_area: 2.0 },
        });
        expect(encode(zeroNight).targeting).toEqual({ search_range: 10 });

        const raw = {
            search_range: 800.0, identify_range: 640.0, lock_range: 480.0,
            night_vision: 0.45, reference_silhouette_area: 1.5,
        };
        const decoded = decode({ targeting: raw });
        expect(decoded.targeting).toEqual(raw);
        expect(encode(decoded).targeting).toEqual(raw);
        expect(decode(encode(decoded))).toEqual(decoded);
    });

    test('Codec 结构校验：缺必填、类型不符、非有限数报错', () => {
        for (const bad of [{}, { identify_range: 100 }, { night_vision: 0.5 }]) {
            expect(() => decode({ targeting: bad })).toThrow(/search_range/);
        }
        expect(() => decode({ targeting: 'search_range=100' })).toThrow(/Expected object/);
        expect(() => decode({ targeting: { search_range: '100' } })).toThrow(/Expected number/);
        expect(() => decode({ targeting: { search_range: NaN } })).toThrow(/finite/);
        expect(() => decode({ targeting: { search_range: Infinity } })).toThrow(/finite/);
        expect(() => decode({ targeting: { search_range: 100, identify_range: '50' } }))
            .toThrow(/Expected number/);
        expect(SeatCodec.decode(seat()).targeting).toBeNull();
        expect(ViewpointTargetingCodec.decode({ search_range: 100 })).toEqual({
            search_range: 100, identify_range: null, lock_range: null,
            night_vision: 0, reference_silhouette_area: 2.0,
        });
    });

    test('Codec 语义校验与上游 ViewpointTargeting 一致：正数、上限、夜视 [0,1]、参考面积为正', () => {
        const invalidTargets = [
            [{ search_range: 0 }, 'search_range'],
            [{ search_range: -1 }, 'search_range'],
            [{ search_range: 100, identify_range: 0 }, 'identify_range'],
            [{ search_range: 100, identify_range: -1 }, 'identify_range'],
            [{ search_range: 100, identify_range: 101, lock_range: 50 }, 'identify_range'],
            [{ search_range: 100, identify_range: NaN }, 'identify_range|finite'],
            [{ search_range: 100, identify_range: Infinity }, 'identify_range|finite'],
            [{ search_range: 100, identify_range: 50, lock_range: 0 }, 'lock_range'],
            [{ search_range: 100, identify_range: 50, lock_range: 101 }, 'lock_range'],
            [{ search_range: 100, lock_range: -1 }, 'lock_range'],
            [{ search_range: 100, night_vision: -0.01 }, 'night_vision'],
            [{ search_range: 100, night_vision: 1.01 }, 'night_vision'],
            [{ search_range: 100, night_vision: NaN }, 'finite'],
            [{ search_range: 100, night_vision: Infinity }, 'finite'],
            [{ search_range: 100, reference_silhouette_area: 0 }, 'reference_silhouette_area'],
            [{ search_range: 100, reference_silhouette_area: -2 }, 'reference_silhouette_area'],
            [{ search_range: 100, reference_silhouette_area: Infinity }, 'reference_silhouette_area|finite'],
        ];
        for (const [targeting, field] of invalidTargets) {
            for (const codec of [SubsystemDispatchCodec, SubsystemLoadCodec]) {
                expect(() => codec.decode(seat({ targeting: targeting }))).toThrow(new RegExp(field));
                expect(() => codec.encode(seat({ targeting: targeting }))).toThrow(new RegExp(field));
            }
        }
    });
});

describe('field_specs 值校验：seat.targeting', () => {
    test('null 或合法块通过；缺失 search_range 只在完整性模式报错', () => {
        expect(validateTargeting(null).ok).toBe(true);
        expect(validateTargeting({ search_range: 64 }).ok).toBe(true);
        expect(validateTargeting({
            search_range: 100, identify_range: 50, lock_range: 80,
            night_vision: 0.5, reference_silhouette_area: 1.5,
        }).ok).toBe(true);
        expect(validateTargeting({
            search_range: 100, identify_range: null, lock_range: null,
        }).ok).toBe(true);
        expect(validateTargeting({ search_range: 100, identify_range: null, lock_range: null }, false).ok)
            .toBe(true);
        const relaxed = validateTargeting({ identify_range: 32 }, false);
        expect(relaxed.ok).toBe(true);
        const strict = validateTargeting({ identify_range: 32 }, true);
        expect(strict.ok).toBe(false);
        expect(strict.errors[0]).toMatchObject({
            code: 'missing_required',
            path: ['parts', 'hull', 'variants', 'default', 'sub_parts', SP_KEY,
                'subsystems', SS_KEY, 'targeting', 'search_range'],
        });
    });

    test('单字段类型与范围逐项生效（识别 / 锁定 null 是合法内部占位）', () => {
        const cases = [
            [{ search_range: '64' }, 'search_range', 'type_mismatch'],
            [{ search_range: 0 }, 'search_range', 'out_of_range'],
            [{ search_range: -1 }, 'search_range', 'out_of_range'],
            [{ search_range: 100, identify_range: 0 }, 'identify_range', 'out_of_range'],
            [{ search_range: 100, identify_range: -0.5 }, 'identify_range', 'out_of_range'],
            [{ search_range: 100, identify_range: '10' }, 'identify_range', 'type_mismatch'],
            [{ search_range: 100, lock_range: 0 }, 'lock_range', 'out_of_range'],
            [{ search_range: 100, lock_range: false }, 'lock_range', 'type_mismatch'],
            [{ search_range: 100, night_vision: -0.01 }, 'night_vision', 'out_of_range'],
            [{ search_range: 100, night_vision: 1.01 }, 'night_vision', 'out_of_range'],
            [{ search_range: 100, night_vision: '0.5' }, 'night_vision', 'type_mismatch'],
            [{ search_range: 100, reference_silhouette_area: 0 }, 'reference_silhouette_area', 'out_of_range'],
            [{ search_range: 100, reference_silhouette_area: -2 }, 'reference_silhouette_area', 'out_of_range'],
            [{ search_range: 100, reference_silhouette_area: '2' }, 'reference_silhouette_area', 'type_mismatch'],
        ];
        for (const [targeting, field, code] of cases) {
            const result = validateTargeting(targeting);
            expect(result.ok).toBe(false);
            expect(result.errors.some((e) => e.code === code
                && e.path[e.path.length - 1] === field)).toBe(true);
        }
        const ranged = validateTargeting({ search_range: 100, night_vision: 0 });
        expect(ranged.ok).toBe(true);
        expect(validateTargeting({ search_range: 100, night_vision: 1 }).ok).toBe(true);
        expect(validateTargeting({ search_range: 100, reference_silhouette_area: 0.01 }).ok).toBe(true);
    });

    test('targeting 本身类型不对或含额外字段时报错', () => {
        for (const bad of ['x', 1, [], true]) {
            const result = validateTargeting(bad);
            expect(result.ok).toBe(false);
            expect(result.errors[0].code).toBe('type_mismatch');
        }
        const extra = validateTargeting({ search_range: 100, nightVision: 1 });
        expect(extra.ok).toBe(false);
        expect(extra.errors.some((e) => e.code === 'unknown_field'
            && e.path[e.path.length - 1] === 'nightVision')).toBe(true);
    });
});

describe('collectIssues：seat.targeting 跨字段上限', () => {
    const CODE = CODES.VIEWPOINT_TARGETING_RANGE_INVALID;

    test('合法块、仅发现、识别锁定不超过发现、相等均不报该错误', () => {
        const valid = [
            null,
            { search_range: 64 },
            { search_range: 100, identify_range: 32 },
            { search_range: 100, lock_range: 32 },
            { search_range: 100, identify_range: 100, lock_range: 100 },
            { search_range: 100, identify_range: 50, lock_range: 80 },
            { search_range: 100, identify_range: 80, lock_range: 50 },
        ];
        for (const targeting of valid) {
            const issues = collectIssues(configWithSeat(targeting));
            expect(issues.filter((p) => p.code === CODE)).toEqual([]);
        }
    });

    test('identify_range 或 lock_range 大于 search_range：error，分别定位到子字段', () => {
        const identify = collectIssues(configWithSeat({ search_range: 100, identify_range: 120, lock_range: 50 }));
        const idIssues = identify.filter((p) => p.code === CODE);
        expect(idIssues).toHaveLength(1);
        expect(idIssues[0].severity).toBe('error');
        expect(idIssues[0].path).toMatchObject({
            scope: 'subsystem', partId: 'hull', variantName: 'default',
            subPartKey: SP_KEY, itemKey: SS_KEY, field: 'targeting.identify_range',
        });
        expect(idIssues[0].message).toContain('identify_range=120');
        expect(idIssues[0].message).toContain('search_range=100');
        expect(idIssues[0].message).toContain('ViewpointTargeting');

        const lock = collectIssues(configWithSeat({ search_range: 100, identify_range: 50, lock_range: 101 }));
        const lockIssues = lock.filter((p) => p.code === CODE);
        expect(lockIssues).toHaveLength(1);
        expect(lockIssues[0].path.field).toBe('targeting.lock_range');
        expect(lockIssues[0].message).toContain('lock_range=101');

        const both = collectIssues(configWithSeat({ search_range: 32, identify_range: 64, lock_range: 96 }));
        const bothIssues = both.filter((p) => p.code === CODE);
        expect(bothIssues.map((p) => p.path.field).sort()).toEqual([
            'targeting.identify_range', 'targeting.lock_range',
        ]);
    });

    test('合并问题清单包含该 error 并可被 targeting 字段命中；非座位类型不误报', () => {
        const cfg = configWithSeat({ search_range: 64, identify_range: 96 });
        const all = collectAllIssues(cfg);
        const found = all.filter((p) => p.code === CODE);
        expect(found).toHaveLength(1);
        expect(found[0].path.field).toBe('targeting.identify_range');
        expect(CODES.VIEWPOINT_TARGETING_RANGE_INVALID).toBe('viewpoint_targeting_range_invalid');

        const other = configWithSeat({ search_range: 64, identify_range: 96 }, 'machine_max:camera');
        expect(collectIssues(other).filter((p) => p.code === CODE)).toEqual([]);
        const malformed = configWithSeat('bad');
        expect(collectIssues(malformed).filter((p) => p.code === CODE)).toEqual([]);
    });
});

describe('ops.setField：targeting 写入走字段规格校验', () => {
    test('整块启用、嵌套子字段改写、写回 null 取消覆盖', () => {
        const cfg = configWithSeat(null);
        const enabled = ops.setField(cfg, {
            path: targetPath('targeting'),
            value: {
                search_range: 64, identify_range: 32, lock_range: null,
                night_vision: 0, reference_silhouette_area: 2.0,
            },
        });
        expect(enabled.ok).toBe(true);
        expect(enabled.changed).toBe(true);
        expect(cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY].targeting)
            .toEqual({
                search_range: 64, identify_range: 32, lock_range: null,
                night_vision: 0, reference_silhouette_area: 2.0,
            });

        const nested = ops.setField(cfg, {
            path: targetPath('targeting', 'identify_range'),
            value: 48,
        });
        expect(nested.ok).toBe(true);
        expect(cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY].targeting.identify_range)
            .toBe(48);

        const cleared = ops.setField(cfg, {
            path: targetPath('targeting'),
            value: null,
        });
        expect(cleared.ok).toBe(true);
        expect(cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY].targeting).toBeNull();
    });

    test('单字段类型 / 范围非法时拒绝写入且保持原值', () => {
        const original = { search_range: 64, identify_range: 32, lock_range: null, night_vision: 0, reference_silhouette_area: 2.0 };
        const cfg = configWithSeat(helpers.deepClone(original));
        const before = JSON.stringify(cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY]);
        for (const [rel, value] of [
            [['targeting'], { search_range: 0 }],
            [['targeting', 'search_range'], 0],
            [['targeting', 'night_vision'], 1.5],
            [['targeting', 'reference_silhouette_area'], -1],
            [['targeting', 'bogus'], 1],
        ]) {
            const result = ops.setField(cfg, { path: targetPath(...rel), value: value });
            expect(result.ok).toBe(false);
        }
        expect(JSON.stringify(cfg.parts.hull.variants.default.sub_parts[SP_KEY].subsystems[SS_KEY])).toBe(before);
    });
});

describe('座位面板：目标获取能力覆盖编辑器', () => {
    const meta = ssTypes.getTypeMeta('machine_max:seat');
    const field = meta.dynamicFields.find((f) => f.field === 'targeting');

    test('注册表声明 targeting、默认 null，类型切换时保留该字段', () => {
        expect(field).toEqual({
            field: 'targeting', label: '目标获取能力覆盖',
            editor: 'viewpoint_targeting_editor', required: false, defaultValue: null,
        });
        expect(ssTypes.getTypeDefaults('machine_max:seat').targeting).toBeNull();
        expect(ssTypes.getTypeSpecificFields('machine_max:seat')).toContain('targeting');
        expect(ssTypes.getEditorLabel('viewpoint_targeting_editor')).toBe('视点目标获取能力编辑器');
    });

    test('模板有专用分支，面板方法齐全且不再走通用 JSON 编辑框', () => {
        const template = fs.readFileSync(path.join(ROOT, 'src/ui/panels/subsystem_panel.html'), 'utf8');
        const panel = fs.readFileSync(path.join(ROOT, 'src/ui/SubsystemPanel.vue.js'), 'utf8');
        expect(template).toContain("field.editor === 'viewpoint_targeting_editor'");
        for (const key of ['search_range', 'identify_range', 'lock_range', 'night_vision', 'reference_silhouette_area']) {
            expect(template).toContain("onTargetingNumberChange(field.field, '" + key + "'");
        }
        expect(template).toContain('onTargetingToggle(field.field');
        for (const name of ['getTargeting', 'isTargetingEnabled', 'targetingInputValue',
            'onTargetingToggle', 'onTargetingNumberChange']) {
            expect(panel).toContain(name + ': function');
        }
        expect(field.editor).not.toBe('json_textarea');
    });

    test('交互逻辑：启用最小初值、合法改写、留空语义、越界与跨字段拦截', () => {
        const captured = [];
        const previousVue = global.Vue;
        global.Vue = { component: (name, options) => { if (name === 'mm-subsystem-panel') captured.push(options); } };
        try {
            const modulePath = require.resolve('../../src/ui/SubsystemPanel.vue.js');
            delete require.cache[modulePath];
            require(modulePath);
        } finally {
            if (previousVue === undefined) delete global.Vue;
            else global.Vue = previousVue;
        }
        expect(captured).toHaveLength(1);
        const methods = captured[0].methods;
        const events = [];
        const vm = Object.assign({}, methods, {
            config: { targeting: null },
            onFieldChange: function (fieldName, value) { events.push([fieldName, value]); },
        });
        function emitLast() {
            const last = events[events.length - 1];
            vm.config[last[0]] = last[1];
            return last[1];
        }
        function change(key, text) {
            const target = { value: text };
            const count = events.length;
            methods.onTargetingNumberChange.call(vm, 'targeting', key, { target: target });
            return { emitted: events.length > count, target: target };
        }

        // 未覆盖：null / 非法形状都不算启用
        expect(vm.getTargeting('targeting')).toBeNull();
        expect(vm.isTargetingEnabled('targeting')).toBe(false);
        expect(vm.targetingInputValue('targeting', 'search_range')).toBe('');
        vm.config.targeting = 'broken';
        expect(vm.getTargeting('targeting')).toBeNull();
        vm.config.targeting = [];
        expect(vm.getTargeting('targeting')).toBeNull();

        // 启用：只给发现能力初值，不赋予识别 / 锁定
        vm.config.targeting = null;
        vm.onTargetingToggle('targeting', true);
        expect(emitLast()).toEqual({
            search_range: 64, identify_range: null, lock_range: null,
            night_vision: 0, reference_silhouette_area: 2.0,
        });
        expect(vm.isTargetingEnabled('targeting')).toBe(true);
        expect(vm.targetingInputValue('targeting', 'identify_range')).toBe('');
        expect(vm.targetingInputValue('targeting', 'night_vision')).toBe('0');
        expect(vm.targetingInputValue('targeting', 'reference_silhouette_area')).toBe('2');

        // 合法改写：数字写入为 number，不污染已有字段
        expect(change('search_range', '128').emitted).toBe(true);
        expect(emitLast().search_range).toBe(128);
        expect(change('identify_range', '64').emitted).toBe(true);
        expect(emitLast().identify_range).toBe(64);
        expect(change('lock_range', '128').emitted).toBe(true);
        expect(emitLast().lock_range).toBe(128);
        expect(change('night_vision', '0.45').emitted).toBe(true);
        expect(emitLast().night_vision).toBe(0.45);
        expect(change('reference_silhouette_area', '1.5').emitted).toBe(true);
        expect(emitLast().reference_silhouette_area).toBe(1.5);
        expect(vm.targetingInputValue('targeting', 'identify_range')).toBe('64');

        // 越界 / 非数 / 跨字段超限：不抛事件，输入框还原到原值
        let result = change('search_range', '0');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('search_range', '');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('search_range', 'abc');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('search_range', '32'); // 小于当前 identify 64 / lock 128
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('identify_range', '129');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('64');
        result = change('lock_range', '129');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('identify_range', '0');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('64');
        result = change('lock_range', '-5');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('128');
        result = change('night_vision', '1.01');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('0.45');
        result = change('night_vision', '-0.1');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('0.45');
        result = change('night_vision', 'abc');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('0.45');
        result = change('reference_silhouette_area', '0');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('1.5');
        result = change('reference_silhouette_area', 'abc');
        expect(result.emitted).toBe(false);
        expect(result.target.value).toBe('1.5');

        // 可选能力留空 → null；默认值字段留空 → 恢复缺省
        expect(change('identify_range', '').emitted).toBe(true);
        expect(emitLast().identify_range).toBeNull();
        expect(vm.targetingInputValue('targeting', 'identify_range')).toBe('');
        expect(change('lock_range', '').emitted).toBe(true);
        expect(emitLast().lock_range).toBeNull();
        expect(change('night_vision', '').emitted).toBe(true);
        expect(emitLast().night_vision).toBe(0);
        expect(change('reference_silhouette_area', '').emitted).toBe(true);
        expect(emitLast().reference_silhouette_area).toBe(2.0);

        // 可选能力已清空后可降低发现距离；等于发现距离的边界合法
        expect(change('search_range', '32').emitted).toBe(true);
        expect(emitLast().search_range).toBe(32);
        expect(change('identify_range', '32').emitted).toBe(true);
        expect(emitLast().identify_range).toBe(32);
        expect(change('lock_range', '32').emitted).toBe(true);
        expect(emitLast().lock_range).toBe(32);
        expect(change('night_vision', '1').emitted).toBe(true);
        expect(emitLast().night_vision).toBe(1);

        // 取消覆盖写回 null，不残留旧值
        vm.onTargetingToggle('targeting', false);
        expect(events[events.length - 1]).toEqual(['targeting', null]);
        expect(emitLast()).toBeNull();
        expect(vm.isTargetingEnabled('targeting')).toBe(false);

        // malformed 对象里的已有可选值归一显示；未知键不会因单字段改写被丢弃
        vm.config.targeting = { search_range: 64, night_vision: 2, legacy_note: 'keep' };
        expect(vm.targetingInputValue('targeting', 'night_vision')).toBe('2');
        expect(change('identify_range', '16').emitted).toBe(true);
        expect(emitLast()).toMatchObject({ search_range: 64, identify_range: 16, legacy_note: 'keep' });
    });
});
