'use strict';

// 内置包运行时提供器：构建注入的五个定义类型都必须在 getBuiltinPack() 里出现。
// 测试用 globalThis 模拟 esbuild define 常量，加载后清理模块缓存与全局，避免污染其它用例。

const { describe, test, expect, beforeEach, afterEach } = require('bun:test');

const MODULE_PATH = require.resolve('../../src/core/builtin_pack.js');

const DEFINE_NAMES = [
    '__BUILTIN_PACK_META__',
    '__BUILTIN_MATERIALS__',
    '__BUILTIN_CONNECTORS__',
    '__BUILTIN_SUBSYSTEMS__',
    '__BUILTIN_CONTROL_GROUPS__',
    '__BUILTIN_PROJECTILES__',
    '__BUILTIN_LANG__',
];

function loadWithDefines(defines) {
    const saved = {};
    for (const name of DEFINE_NAMES) {
        saved[name] = globalThis[name];
        if (name in defines) globalThis[name] = defines[name];
    }
    delete require.cache[MODULE_PATH];
    try {
        return require(MODULE_PATH);
    } finally {
        delete require.cache[MODULE_PATH];
        for (const name of DEFINE_NAMES) {
            if (typeof saved[name] === 'undefined') delete globalThis[name];
            else globalThis[name] = saved[name];
        }
    }
}

describe('core/builtin_pack', () => {
    beforeEach(() => {
        delete require.cache[MODULE_PATH];
    });

    afterEach(() => {
        delete require.cache[MODULE_PATH];
        for (const name of DEFINE_NAMES) delete globalThis[name];
    });

    test('未注入构建常量时优雅降级为空表', () => {
        const pack = loadWithDefines({}).getBuiltinPack();
        expect(pack.namespace).toBe('machine_max');
        expect(pack.materials).toEqual({});
        expect(pack.projectiles).toEqual({});
    });

    test('getBuiltinPack 暴露 projectiles（内置产片弹种可被合并视图选中）', () => {
        const pack = loadWithDefines({
            '__BUILTIN_PACK_META__': { id: 'machine_max:builtin', version: '1.0' },
            '__BUILTIN_PROJECTILES__': {
                'steel_spall': { type: 'ballistic', terminal: { base_penetration: 3 } },
                'machine_spall': { type: 'ballistic', terminal: { base_penetration: 1 } },
            },
        }).getBuiltinPack();

        expect(pack.namespace).toBe('machine_max');
        expect(Object.keys(pack.projectiles)).toEqual(['steel_spall', 'machine_spall']);
        expect(pack.projectiles.steel_spall.terminal.base_penetration).toBe(3);
    });
});
