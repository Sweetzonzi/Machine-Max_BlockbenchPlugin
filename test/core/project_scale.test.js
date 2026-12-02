'use strict';

// config.scale（工程级缩放）的默认值与合法性判据。
//
// 契约来自模组侧 VariantAttr.scale：转成 float 后必须有限且严格大于零。
// 因此 JS double 侧的 1e-45（float 下溢成 0）与 1e39（float 上溢成 Infinity）
// 都必须在这里被拒绝，不能等到模组解码才炸。

const { describe, test, expect } = require('bun:test');
const projectScale = require('../../src/core/project_scale.js');
const { createBlankConfig, migrateIfNeeded } = require('../../src/core/config.js');

describe('core/project_scale 默认值', () => {
    test('空白工程带 scale: 1.0', () => {
        const config = createBlankConfig();
        expect(config.scale).toBe(1);
        expect(config.scale).toBe(projectScale.DEFAULT_SCALE);
    });

    test('旧工程（没有 scale）加载后补 1.0', () => {
        const old = {
            $schema_version: 4,
            parts: {},
        };
        expect(migrateIfNeeded(old).scale).toBe(1);
    });

    test('已有值不会被默认值覆盖', () => {
        const config = {
            $schema_version: 4,
            parts: {},
            scale: 2.5,
        };
        expect(migrateIfNeeded(config).scale).toBe(2.5);
    });

    test('保存 → 关闭 → 重开（JSON 往返 + 加载迁移）后仍在', () => {
        const saved = createBlankConfig();
        saved.scale = 0.75;
        // .bbmodel 的 Property 是纯 JSON；重开时走同一套 migrateIfNeeded
        const reopened = migrateIfNeeded(JSON.parse(JSON.stringify(saved)));
        expect(reopened.scale).toBe(0.75);
    });

    test('showScale 展示用值：缺省 / 非法回退 1.0', () => {
        expect(projectScale.displayScaleOf({ scale: 2 })).toBe(2);
        expect(projectScale.displayScaleOf({})).toBe(1);
        expect(projectScale.displayScaleOf({ scale: 0 })).toBe(1);
        expect(projectScale.displayScaleOf({ scale: '1.5' })).toBe(1);
    });
});

describe('core/project_scale 合法性', () => {
    test('合法：有限且 float32 下严格大于零', () => {
        for (const value of [0.001, 0.5, 1, 1.5, 2, 100, 1e-38, 3.4e38]) {
            expect(projectScale.isValidScale(value)).toBe(true);
        }
    });

    test('非法：非数 / 零 / 负值 / 无穷', () => {
        for (const value of [undefined, null, NaN, Infinity, -Infinity, 0, -0, -1, '1.5', true]) {
            expect(projectScale.isValidScale(value)).toBe(false);
        }
    });

    test('非法：float32 溢出与下溢到零', () => {
        // 1e39 在 double 里仍是有限正数，写成 float 是 Infinity
        expect(projectScale.isValidScale(1e39)).toBe(false);
        expect(projectScale.scaleInvalidReason(1e39)).toBe('float_overflow');
        // 1e-46 在 double 里仍是正数，写成 float 下溢成 0
        expect(projectScale.isValidScale(1e-46)).toBe(false);
        expect(projectScale.scaleInvalidReason(1e-46)).toBe('float_underflow');
    });

    test('parseScaleInput：数字与可解析字符串，其余为 null', () => {
        expect(projectScale.parseScaleInput(1.5)).toBe(1.5);
        expect(projectScale.parseScaleInput(' 1.5 ')).toBe(1.5);
        expect(projectScale.parseScaleInput('')).toBe(null);
        expect(projectScale.parseScaleInput('abc')).toBe(null);
        expect(projectScale.parseScaleInput(undefined)).toBe(null);
        expect(projectScale.parseScaleInput(null)).toBe(null);
    });

    test('resolveScale：缺省取 1.0，非法抛 invalid_project_scale', () => {
        expect(projectScale.resolveScale({})).toBe(1);
        expect(projectScale.resolveScale({ scale: 2.25 })).toBe(2.25);
        expect(() => projectScale.resolveScale({ scale: 0 })).toThrow(/工程缩放/);
        try {
            projectScale.resolveScale({ scale: 0 });
        } catch (e) {
            expect(e.code).toBe('invalid_project_scale');
            expect(e.reason).toBe('not_positive');
        }
    });

    test('isSameScale 在容差内视为相同', () => {
        expect(projectScale.isSameScale(1, 1)).toBe(true);
        expect(projectScale.isSameScale(1, 1.0000001)).toBe(true);
        expect(projectScale.isSameScale(1, 1.5)).toBe(false);
        expect(projectScale.isSameScale(0, 0)).toBe(false);   // 非法值不参与比较
    });
});
