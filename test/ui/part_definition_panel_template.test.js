'use strict';

// 零件面板的「重力系数」是手写的数字输入：直接绑定 currentPart.gravity_factor，
// 通过 updatePartField（ops.setField）提交。字段允许任意有限数，不能加 min/max 或
// `|| 0` 兜底（清空输入应被写入校验拒绝，而不是静默变成 0 失重）。

const fs = require('fs');
const path = require('path');
const { describe, test, expect } = require('bun:test');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATE = path.join(REPO_ROOT, 'src', 'ui', 'panels', 'part_definition_panel.html');
const { SPECS } = require('../../src/doc/field_specs.generated.js');

function gravityInput(html) {
    return html.match(/<input[^>]*currentPart\.gravity_factor[^>]*>/);
}

describe('part_definition_panel.html 重力系数', () => {
    test('重力系数输入绑定 currentPart.gravity_factor 并走 updatePartField', () => {
        const html = fs.readFileSync(TEMPLATE, 'utf8');
        const input = gravityInput(html);
        expect(input).not.toBeNull();
        const tag = input[0];
        expect(tag).toContain(':value="currentPart.gravity_factor"');
        expect(tag).toContain(
            "@change=\"updatePartField('gravity_factor', parseFloat($event.target.value))\"");
        expect(tag).toContain('type="number"');
        expect(tag).toContain('step="any"');
        // 不钳制到 0~1：负值、0、大于 1 都必须是可提交的合法输入
        expect(tag).not.toMatch(/\smin=/);
        expect(tag).not.toMatch(/\smax=/);
        expect(tag).not.toContain('|| 0');
        expect(html).toContain('>重力系数</label>');
        expect(SPECS.part.fields.gravity_factor).toEqual({ type: 'number', integer: false });
    });
});
