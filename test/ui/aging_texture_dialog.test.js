'use strict';

const { describe, expect, spyOn, test } = require('bun:test');
const dialog = require('../../src/ui/dialogs/aging_texture_dialog.js');
const texturePreview = require('../../src/services/aging_texture_preview.js');
const iconGenerator = require('../../src/services/icon_generator.js');
const { STAGE_COUNT } = require('../../src/services/aging_texture_generator.js');

const { resolveSourceTextures, collectSelectedSources, renderVehiclePreviews } = dialog._internals;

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

describe('aging texture screenshot sequence', function () {
    const texture = { uuid: 'base' };
    const project = { textures: [texture, { uuid: 'replacement' }] };
    const surface = { referenceTextureIds: ['base'] };
    const stages = Array.from({ length: STAGE_COUNT }, (_, index) => ({ data: [index + 1] }));
    const results = ['base', 'replacement'].map((sourceUuid) => ({ sourceUuid, stages, width: 1, height: 1 }));

    test('captures one original and one frame per stage, overlaying only bound sources', async function () {
        let stage = 0;
        const renderer = spyOn(iconGenerator, 'renderProjectScreenshot').mockImplementation(() => 'frame-' + stage);
        const overlay = spyOn(texturePreview, 'withOverlayLayers').mockImplementation((overlays, capture) => {
            expect(overlays).toEqual([{ texture, data: [++stage], width: 1, height: 1 }]);
            return capture();
        });
        try {
            const counts = [];
            const frames = await renderVehiclePreviews(results, surface, project, () => false, (done, total) => {
                expect(total).toBe(STAGE_COUNT + 1);
                counts.push(done);
            });
            expect(frames).toEqual(Array.from({ length: 17 }, (_, index) => 'frame-' + index));
            expect(counts).toEqual(Array.from({ length: 17 }, (_, index) => index + 1));
            expect(renderer).toHaveBeenCalledTimes(17);
            expect(overlay).toHaveBeenCalledTimes(16);
        } finally {
            renderer.mockRestore();
            overlay.mockRestore();
        }
    });

    test('gives cancellation a turn between frames and discards partial sequences', async function () {
        const renderer = spyOn(iconGenerator, 'renderProjectScreenshot').mockReturnValue('frame');
        const overlay = spyOn(texturePreview, 'withOverlayLayers').mockImplementation((overlays, capture) => capture());
        try {
            let cancelled = false;
            const frames = await renderVehiclePreviews(results, surface, project, () => cancelled, (done) => {
                if (done === 2) setTimeout(() => { cancelled = true; }, 0);
            });
            expect(frames).toBeNull();
            expect(renderer).toHaveBeenCalledTimes(2);
            expect(overlay).toHaveBeenCalledTimes(1);
        } finally {
            renderer.mockRestore();
            overlay.mockRestore();
        }
    });
});
