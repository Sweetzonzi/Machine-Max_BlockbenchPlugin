'use strict';

// ops.setProjectScale：写入 config.scale、拒绝非法值、一条撤销记录、可撤销 / 可重做。
//
// Undo 桩沿用 test/ops/part_icons.test.js 的形态，但记录真实快照：createSnapshot /
// onCreateUndoSave 由 core/undo 提供，撤销与重做直接调 onLoadUndoSave 回放，
// 覆盖「改一次 → Ctrl+Z → Ctrl+Y」的完整链路。

const { describe, test, expect, beforeEach, afterEach } = require('bun:test');
const helpers = require('../helpers.js');
const ops = require('../../src/ops/index.js');
const undo = require('../../src/core/undo.js');

function installUndo(config) {
    global.Project = { uuid: 'scale-project', saved: true, machine_max_plugin: config };
    global.Blockbench = {
        dispatchEvent: function () {},
        on: function () { return function () {}; },
    };
    global.Undo = {
        history: [],
        index: 0,
        current_save: null,
        initEdit: function () {
            var before = {};
            undo._internals.onCreateUndoSave({ aspects: { machine_max: true }, save: before });
            this.current_save = { before: before };
        },
        finishEdit: function (label) {
            var post = {};
            undo._internals.onCreateUndoSave({ aspects: { machine_max: true }, save: post });
            this.history.push({
                type: 'edit',
                action: label,
                time: Date.now(),
                before: this.current_save.before,
                post: post,
            });
            this.index = this.history.length;
            this.current_save = null;
        },
        cancelEdit: function () {
            this.current_save = null;
        },
    };
}

function newConfig() {
    var config = helpers.createConfig();
    config.scale = 1.0;
    installUndo(config);
    return config;
}

beforeEach(function () {
    delete global.Project;
    delete global.Undo;
    delete global.Blockbench;
});

afterEach(function () {
    delete global.Project;
    delete global.Undo;
    delete global.Blockbench;
});

describe('ops.setProjectScale', () => {
    test('写入 config.scale，返回前后值，只产生一条撤销记录', () => {
        var config = newConfig();

        var result = ops.setProjectScale(config, { scale: 1.5 });

        expect(result.ok).toBe(true);
        expect(result.changed).toBe(true);
        expect(result.before).toBe(1);
        expect(result.after).toBe(1.5);
        expect(result.path).toEqual(['scale']);
        expect(config.scale).toBe(1.5);
        expect(global.Undo.history.length).toBe(1);
        expect(global.Undo.history[0].action).toBe('修改工程缩放');
    });

    test('接受数字字符串（Dialog 的 number 字段可能给字符串）', () => {
        var config = newConfig();
        var result = ops.setProjectScale(config, { scale: '2.5' });
        expect(result.ok).toBe(true);
        expect(config.scale).toBe(2.5);
    });

    test('值未变化 → changed:false，不产生撤销记录', () => {
        var config = newConfig();
        var result = ops.setProjectScale(config, { scale: 1 });
        expect(result.ok).toBe(true);
        expect(result.changed).toBe(false);
        expect(global.Undo.history.length).toBe(0);
    });

    test('非法值整批拒绝：不写配置、不产生撤销记录', () => {
        var config = newConfig();
        var bad = [0, -1, NaN, Infinity, 1e-46, 1e39, 'abc', '', null];
        for (var i = 0; i < bad.length; i++) {
            var result = ops.setProjectScale(config, { scale: bad[i] });
            expect(result.ok).toBe(false);
            expect(result.errors.length).toBe(1);
        }
        expect(config.scale).toBe(1);
        expect(global.Undo.history.length).toBe(0);
    });

    test('已有的非法工程值可以被一次正常写入修好', () => {
        var config = newConfig();
        config.scale = 0;   // 手改坏的工程文件
        var result = ops.setProjectScale(config, { scale: 1 });
        expect(result.ok).toBe(true);
        expect(result.changed).toBe(true);
        expect(config.scale).toBe(1);
        expect(global.Undo.history.length).toBe(1);
    });

    test('撤销 / 重做：Ctrl+Z 回到旧值，Ctrl+Y 回到新值', () => {
        var config = newConfig();
        ops.setProjectScale(config, { scale: 2 });

        var entry = global.Undo.history[0];
        undo._internals.onLoadUndoSave({ save: entry.before, mode: 'undo' });
        expect(global.Project.machine_max_plugin.scale).toBe(1);

        undo._internals.onLoadUndoSave({ save: entry.post, mode: 'redo' });
        expect(global.Project.machine_max_plugin.scale).toBe(2);
    });
});

describe('ops.setField 写根本字段 scale', () => {
    test('合法值可写入', () => {
        var config = newConfig();
        var result = ops.setField(config, { path: ['scale'], value: 1.25 });
        expect(result.ok).toBe(true);
        expect(config.scale).toBe(1.25);
        expect(global.Undo.history.length).toBe(1);
    });

    test('非法值被写入校验拦下（out_of_range）', () => {
        var config = newConfig();
        for (const value of [0, -2, 1e-46, 1e39]) {
            var result = ops.setField(config, { path: ['scale'], value: value });
            expect(result.ok).toBe(false);
            expect(result.errors[0].code).toBe('out_of_range');
        }
        expect(config.scale).toBe(1);
        expect(global.Undo.history.length).toBe(0);
    });
});
