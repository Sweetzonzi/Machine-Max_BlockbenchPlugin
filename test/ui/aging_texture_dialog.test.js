'use strict';

const { describe, expect, test } = require('bun:test');
const dialog = require('../../src/ui/dialogs/aging_texture_dialog.js');

const { resolveSourceTextures, collectSelectedSources } = dialog._internals;

describe('aging texture source selection', function () {
    const base = { uuid: 'base', name: 'base paint' };
    const alternate = { uuid: 'alternate', name: 'alternate paint' };
    const generated = { uuid: 'stage-16', name: 'generated stage' };
    const textures = [base, alternate, generated];
    const generatedIds = { 'stage-16': true };

    test('automatically uses the first Cube-bound source when no texture is selected', function () {
        const result = resolveSourceTextures(textures, null, generatedIds, { base: 3, alternate: 0 });

        expect(result.primaryTexture).toBe(base);
        expect(result.candidates).toEqual([alternate]);
        expect(result.selectedIsMapped).toBe(false);
        expect(result.error).toBe('');
    });

    test('prefers the selected texture only when it is actually bound to Cube faces', function () {
        const selectedMapped = resolveSourceTextures(textures, alternate, generatedIds, { base: 3, alternate: 2 });
        const selectedUnmapped = resolveSourceTextures(textures, alternate, generatedIds, { base: 3, alternate: 0 });

        expect(selectedMapped.primaryTexture).toBe(alternate);
        expect(selectedMapped.selectedIsMapped).toBe(true);
        expect(selectedUnmapped.primaryTexture).toBe(base);
        expect(selectedUnmapped.selectedIsMapped).toBe(false);
    });

    test('uses an existing generated texture if Cube faces currently use it', function () {
        const result = resolveSourceTextures(textures, generated, generatedIds, { 'stage-16': 6, base: 3 });

        expect(result.primaryTexture).toBe(generated);
        expect(result.candidates).toEqual([base, alternate]);
        expect(result.selectedIsMapped).toBe(true);
    });

    test('reports missing Cube bindings only when no project texture is mapped', function () {
        const result = resolveSourceTextures(textures, null, generatedIds, { base: 0, alternate: 0 });

        expect(result.primaryTexture).toBeNull();
        expect(result.error).toContain('没有绑定到 Cube 面');
    });

    test('keeps the required source first and appends only checked replacement paints', function () {
        expect(collectSelectedSources(base, [alternate], { source_0: true })).toEqual([base, alternate]);
        expect(collectSelectedSources(base, [alternate], { source_0: false })).toEqual([base]);
        expect(() => collectSelectedSources(null, [alternate], { source_0: true })).toThrow('没有绑定到 Cube 面');
    });
});
