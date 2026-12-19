'use strict';

// 上游 095df2095：部件类型新增 gravity_factor（刚体世界重力倍率）。
// 约束只有「有限 number」：缺省 1.0、0 失重、大于 1 放大、负值也不钳制。
// 这里把 schema 生成的 field_specs、PartCodec / shapes、写入校验与导入导出往返钉在一起。

const { describe, test, expect } = require('bun:test');
const { Codec } = require('../../src/codec/Codec.js');
const { PartCodec, PartLoadCodec } = require('../../src/codec/codecs/part_codec.js');
const shapes = require('../../src/doc/shapes.js');
const generated = require('../../src/doc/field_specs.generated.js');
const validate = require('../../src/doc/validate.js');
const ops = require('../../src/ops/index.js');
const helpers = require('../helpers.js');
const { UPSTREAM_REVISION } = require('../../scripts/gen-field-specs.js');

const FINITE_FACTORS = [0, 0.25, 1, 2, 3.25, 100, -0.5];
const NON_DEFAULT_FACTORS = [0, 0.25, 2, 3.25, 100, -0.5];
const NON_FINITE = [NaN, Infinity, -Infinity];

describe('part.gravity_factor（上游 095df2095）', () => {
    test('field_specs 是不带上下限的 number', () => {
        const spec = generated.SPECS.part.fields.gravity_factor;
        expect(spec).toEqual({ type: 'number', integer: false });
        expect(spec).not.toHaveProperty('minimum');
        expect(spec).not.toHaveProperty('maximum');
        expect(spec).not.toHaveProperty('exclusiveMinimum');
        expect(spec).not.toHaveProperty('exclusiveMaximum');
        // 缺省值不进字段规格；PartCodec / shapes 用 1.0。
        expect(generated.PROVENANCE.source_revision).toBe(UPSTREAM_REVISION);
    });

    test('PartCodec / PartLoadCodec：缺省 1.0，有限值原样往返，等于默认值时导出省略', () => {
        for (const codec of [PartCodec, PartLoadCodec]) {
            const defaults = codec.decode({});
            expect(defaults.gravity_factor).toBe(1.0);
            expect(codec.encode(defaults) || {}).not.toHaveProperty('gravity_factor');

            const explicitDefault = codec.decode({ gravity_factor: 1.0 });
            expect(explicitDefault.gravity_factor).toBe(1.0);
            expect(codec.encode(explicitDefault) || {}).not.toHaveProperty('gravity_factor');

            for (const value of NON_DEFAULT_FACTORS) {
                const decoded = codec.decode({ gravity_factor: value });
                expect(decoded.gravity_factor).toBe(value);
                const encoded = codec.encode(decoded);
                expect(encoded.gravity_factor).toBe(value);
                expect(codec.decode(JSON.parse(JSON.stringify(encoded))).gravity_factor)
                    .toBe(value);
            }
        }
    });

    test('PartCodec 拒绝非有限数与类型不符的值', () => {
        for (const value of NON_FINITE) {
            expect(() => PartCodec.decode({ gravity_factor: value })).toThrow(/finite/);
            const part = PartCodec.decode({});
            part.gravity_factor = value;
            expect(() => PartCodec.encode(part)).toThrow(/finite/);
        }
        for (const value of ['2', true, {}]) {
            expect(() => PartCodec.decode({ gravity_factor: value })).toThrow(/Expected number/);
        }
        // 可选字段的 null 与缺省同义（既有 Codec 约定），按默认值 1.0 处理。
        expect(PartCodec.decode({ gravity_factor: null }).gravity_factor).toBe(1.0);
    });

    test('Codec.FLOAT 只接受有限 number，0 与负值仍是合法值', () => {
        for (const value of FINITE_FACTORS) {
            expect(Codec.FLOAT.decode(value)).toBe(value);
            expect(Codec.FLOAT.encode(value)).toBe(value);
        }
        for (const value of NON_FINITE) {
            expect(() => Codec.FLOAT.decode(value)).toThrow(/Expected finite number/);
            expect(() => Codec.FLOAT.encode(value)).toThrow(/Expected finite number/);
        }
        expect(() => Codec.FLOAT.decode('1')).toThrow(/Expected number/);
    });

    test('doc/shapes 的读入与导出形状同步该字段', () => {
        expect(shapes.PartShape.decode({}).gravity_factor).toBe(1.0);
        const loaded = shapes.decodeStrict('part', { gravity_factor: 0 });
        expect(loaded.ok).toBe(true);
        expect(loaded.node.gravity_factor).toBe(0);
        expect(loaded.node.icon).toBe('');

        for (const value of [0, 3.25, -0.5, 100]) {
            const decoded = shapes.PartShape.decode({ gravity_factor: value });
            expect(decoded.gravity_factor).toBe(value);
            const exported = shapes.encode('part', decoded);
            expect(exported.gravity_factor).toBe(value);
        }
        const defaults = shapes.PartShape.decode({});
        expect(shapes.encode('part', defaults)).not.toHaveProperty('gravity_factor');
    });

    test('validateValues 只校验有限性，不钳制取值范围', () => {
        for (const value of FINITE_FACTORS) {
            const result = validate.validateValues({ gravity_factor: value }, {
                kind: 'part', path: ['parts', 'hull'], completeness: true,
            });
            expect(result.ok).toBe(true);
        }
        for (const value of NON_FINITE.concat(['1', null, true])) {
            const result = validate.validateValues({ gravity_factor: value }, {
                kind: 'part', path: ['parts', 'hull'], completeness: false,
            });
            expect(result.ok).toBe(false);
            expect(result.errors[0].path).toEqual(['parts', 'hull', 'gravity_factor']);
        }
    });

    test('ops.setField 写入 0 / 负值 / 大于 1 均成功，非有限值与空输入被拒绝', () => {
        for (const value of [0, 3.25, -0.5, 100]) {
            const cfg = helpers.createConfig();
            expect(cfg.parts.hull.gravity_factor).toBe(1);
            const result = ops.setField(cfg, {
                path: ['parts', 'hull', 'gravity_factor'],
                value: value,
            });
            expect(result.ok).toBe(true);
            expect(result.before).toBe(1);
            expect(result.after).toBe(value);
            expect(cfg.parts.hull.gravity_factor).toBe(value);
        }

        const cfg = helpers.createConfig();
        for (const value of NON_FINITE.concat([NaN, '2', null])) {
            const result = ops.setField(cfg, {
                path: ['parts', 'hull', 'gravity_factor'],
                value: value,
            });
            expect(result.ok).toBe(false);
            expect(cfg.parts.hull.gravity_factor).toBe(1);
        }
    });
});
