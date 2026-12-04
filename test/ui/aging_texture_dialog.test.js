'use strict';

const { describe, expect, spyOn, test } = require('bun:test');
const dialog = require('../../src/ui/dialogs/aging_texture_dialog.js');
const textureExport = require('../../src/services/aging_texture_export.js');
const textureProject = require('../../src/services/aging_texture_project.js');
const texturePreview = require('../../src/services/aging_texture_preview.js');
const iconGenerator = require('../../src/services/icon_generator.js');
const { STAGE_COUNT } = require('../../src/services/aging_texture_generator.js');

const {
    buildSettingsForm,
    collectFormValues,
    resolveSourceTextures,
    collectSelectedSources,
    renderVehiclePreviews,
    resolveGenerationInput,
    readScopeMask,
} = dialog._internals;

describe('aging texture settings', function () {
    const primary = { uuid: 'base', name: 'base paint' };
    const alternate = { uuid: 'alternate', name: 'alternate paint' };
    const options = {
        primaryTexture: primary,
        candidates: [alternate],
        selectedIsMapped: false,
        inspection: { faceCounts: { base: 3, alternate: 0 }, materialNames: {} },
    };

    test('labels erosion controls as source amount, diffusion speed, and rust maturation speed', function () {
        const formSpec = buildSettingsForm(options);

        expect(formSpec.form.paintLossSourceDensity.label).toBe('掉漆量');
        expect(formSpec.form.paintLossSourceDensity.description).toContain('源点数量');
        expect(formSpec.form.corrosionSourceDensity.label).toBe('锈蚀量');
        expect(formSpec.form.diffusionSpeed).toMatchObject({
            label: '扩散速度', value: 100, min: 25, max: 200,
        });
        expect(formSpec.form.diffusionSpeed.description).toContain('最终覆盖范围');
        expect(formSpec.form.rustMaturationSpeed).toMatchObject({
            label: '锈蚀成熟速度', value: 100, min: 25, max: 200,
        });
        expect(formSpec.form.rustMaturationSpeed.description).toContain('不改变覆盖范围');
    });

    test('normalizes source amount and separate speed settings from the dialog values', function () {
        const formData = {
            seed: 'test-seed',
            weatheringStrength: 20,
            paintLossSourceDensity: 35,
            corrosionSourceDensity: 65,
            diffusionSpeed: 150,
            rustMaturationSpeed: 75,
            source_0: false,
        };
        const input = collectFormValues(formData, primary, [alternate], []);

        expect(input.settings).toEqual({
            seed: 'test-seed',
            weatheringStrength: 0.2,
            paintLossSourceDensity: 0.35,
            corrosionSourceDensity: 0.65,
            diffusionSpeed: 1.5,
            rustMaturationSpeed: 0.75,
        });
    });

    test('uses normal speeds for older form payloads without speed fields', function () {
        const input = collectFormValues({
            weatheringStrength: 10,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 20,
        }, primary, [], []);

        expect(input.settings.diffusionSpeed).toBe(1);
        expect(input.settings.rustMaturationSpeed).toBe(1);
    });

    test('remembers disabled strengths, restores the draft, and migrates legacy recipe values', function () {
        const input = collectFormValues({ seed: 'fixed', weatheringStrength: 25, paintLossEnabled: false,
            paintLossSourceDensity: 67, corrosionEnabled: false, corrosionSourceDensity: 35 }, primary, [], []);
        expect(input.recipe.paintLossSourceDensity).toBe(67);
        expect(input.settings.paintLossSourceDensity).toBe(0);
        const reopened = buildSettingsForm({ ...options, manifest: { sources: {}, lastRecipe: input.recipe } });
        expect(reopened.form.seed.value).toBe('fixed');
        expect(reopened.form.paintLossEnabled.value).toBe(false);
        expect(reopened.form.paintLossSourceDensity.value).toBe(67);
        const draft = buildSettingsForm(options, { scope: 'visible', recipe: {
            paintLossEnabled: false, paintLossSourceDensity: 91,
        } });
        expect(draft.form.scope.value).toBe('visible');
        expect(draft.form.paintLossSourceDensity.value).toBe(91);
        const legacy = buildSettingsForm({ ...options, manifest: {
            sources: { base: { settings: { weatheringStrength: 0, diffusionSpeed: 1.25 } } },
        } });
        expect(legacy.form.weatheringStrength.value).toBe(0);
        expect(legacy.form.diffusionSpeed.value).toBe(125);
    });
});

describe('aging texture dialog drafts', function () {
    const green = { uuid: 'green', name: 'green.png' };
    const desert = { uuid: 'desert', name: 'desert.png' };
    const white = { uuid: 'white', name: 'white.png' };
    const faceCounts = { green: 1 };
    const readValues = (form) => Object.fromEntries(Object.entries(form).map(([key, field]) => [key, field.value]));

    test('restores range, write mode and batch selections after closing without generating', function () {
        const makeProject = () => ({ textures: [green, white, desert], saved: true,
            machine_max_aging_textures: { version: 1, sources: {}, lastRecipe: { seed: 'saved' } },
        });
        const project = makeProject();
        const previous = Object.fromEntries(['Project', 'Cube', 'Texture', 'document', 'Dialog'].map((key) => [
            key, Object.getOwnPropertyDescriptor(globalThis, key),
        ]));
        let window;
        Object.assign(globalThis, {
            Project: project,
            Cube: { all: [{ faces: { up: { getTexture: () => green, material_name: 'glass' } } }] },
            Texture: { selected: green },
            document: { createElement: () => ({ style: {}, setAttribute() {}, append() {} }) },
            Dialog: class {
                constructor(config) { this.config = config; this.values = readValues(config.form); }
                show() { window = this; }
                getFormResult() { return { ...this.values }; }
                setFormValues(values) { Object.assign(this.values, values); }
            },
        });
        try {
            dialog.showAgingTextureDialog();
            window.setFormValues({ outputTexture: 'white', scope: 'visible', writeMode: 'overlay', seed: 'draft',
                batch: true, source_2: true, exclude_material_0: true });
            window.config.onFormChange(window.getFormResult());
            expect(window.getFormResult().sourceTexture).toBe('white');
            window.config.onButton(2);

            project.textures = [desert, green, white];
            dialog.showAgingTextureDialog();
            const restored = window.getFormResult();
            expect(restored).toMatchObject({ outputTexture: 'white', sourceTexture: 'white', scope: 'visible',
                writeMode: 'overlay', seed: 'draft', batch: true, source_0: true, source_2: false,
                exclude_material_0: true });
            expect(project.machine_max_aging_textures.lastRecipe).toEqual({ seed: 'saved' });
            expect(project.machine_max_aging_textures.sources).toEqual({});
            expect(project.saved).toBe(true);
            expect(project.textures).toEqual([desert, green, white]);

            // A reloaded project object has its persisted recipe, but no UI draft.
            globalThis.Project = makeProject();
            dialog.showAgingTextureDialog();
            expect(window.getFormResult()).toMatchObject({ outputTexture: 'green', sourceTexture: 'green',
                scope: 'all', writeMode: 'auto', seed: 'saved', batch: false, exclude_material_0: false });
        } finally {
            for (const [key, property] of Object.entries(previous)) {
                if (property) Object.defineProperty(globalThis, key, property);
                else delete globalThis[key];
            }
        }
    });

    test('remembers an explicit mask but does not activate a stale batch if the source or target disappears', function () {
        const draft = { outputTexture: 'desert', sourceTexture: 'white', scope: 'visible',
            writeMode: 'overlay', batch: true, batchTextureIds: ['green'] };
        function makeForm(textures) {
            const options = resolveSourceTextures(textures, null, {}, faceCounts);
            options.inspection = { faceCounts };
            return buildSettingsForm(options, draft);
        }
        const masked = makeForm([green, desert, white]);
        const maskedValues = readValues(masked.form);
        expect(maskedValues).toMatchObject({ outputTexture: 'desert', sourceTexture: 'white' });
        expect(resolveGenerationInput(maskedValues, masked).sources).toEqual([desert]);
        expect(readValues(makeForm([green, desert]).form)).toMatchObject({ outputTexture: 'desert',
            sourceTexture: 'desert', scope: 'visible', writeMode: 'overlay', batch: false });
        expect(readValues(makeForm([green, white]).form)).toMatchObject({ outputTexture: 'green',
            sourceTexture: 'green', scope: 'visible', writeMode: 'overlay', batch: false });
    });
});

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

    test.each([
        ['visible', 'auto', 'overlay'],
        ['visible', 'overlay', 'overlay'],
        ['visible', 'replace', 'replace'],
        ['all', 'auto', 'replace'],
        ['all', 'overlay', 'overlay'],
    ])('allows batch generation with scope %s and write mode %s', function (scope, writeMode, expectedWriteMode) {
        const unchecked = { uuid: 'unchecked' };
        const faceCounts = { base: 3 };
        const options = resolveSourceTextures([...textures, unchecked], alternate, generatedIds, faceCounts);
        options.inspection = { faceCounts };
        const spec = buildSettingsForm(options);
        const values = { outputTexture: 'alternate', sourceTexture: 'alternate', scope, writeMode,
            batch: true, source_0: true, source_1: true };

        expect(spec.form.batch.condition(values)).toBe(true);
        expect(spec.form.source_0.condition(values)).toBe(true);
        expect(spec.form.source_1.condition(values)).toBe(false);
        const input = resolveGenerationInput(values, spec);
        expect(input.sources).toEqual([alternate, base]);
        expect(input.reference).toBe(base);
        expect(input.visibleOnly).toBe(scope === 'visible');
        expect(input.partial).toBe(scope === 'visible');
        expect(input.writeMode).toBe(expectedWriteMode);
        expect(resolveGenerationInput({ ...values, batch: false }, spec).sources).toEqual([alternate]);
    });

    test('same input and output auto-overlay visible parts; another source only supplies alpha', function () {
        const options = resolveSourceTextures(textures, alternate, generatedIds, { base: 3, alternate: 0 });
        options.inspection = { faceCounts: { base: 3, alternate: 0 }, materialNames: {} };
        const spec = buildSettingsForm(options);
        expect(spec.form.outputTexture.value).toBe('alternate');
        expect(spec.form.sourceTexture.value).toBe('alternate');
        expect(Object.keys(spec.form.sourceTexture.options)).toEqual(['base', 'alternate']);
        const baseForm = { outputTexture: 'base', sourceTexture: 'base', writeMode: 'auto' };
        const partial = resolveGenerationInput({ ...baseForm, scope: 'visible' }, spec);
        expect(partial.writeMode).toBe('overlay');
        expect(partial.sources).toEqual([base]);
        expect(partial.visibleOnly).toBe(true);
        const maskForm = { ...baseForm, sourceTexture: 'alternate', batch: true, source_1: true };
        expect(spec.form.batch.condition(maskForm)).toBe(false);
        expect(spec.form.source_1.condition(maskForm)).toBe(false);
        const masked = resolveGenerationInput(maskForm, spec);
        expect(masked.maskSource).toBe(alternate);
        expect(masked.reference).toBe(base);
        expect(masked.sources).toEqual([base]);
        expect(masked.writeMode).toBe('overlay');
        expect(resolveGenerationInput(baseForm, spec).writeMode).toBe('replace');
        const mask = readScopeMask({ canvas: { width: 2, height: 1 }, ctx: { getImageData: () => ({
            data: [255, 255, 255, 0, 17, 3, 91, 21],
        }) } });
        expect([...mask]).toEqual([0, 1]);
    });
});

describe('aging texture export confirmation', function () {
    test('only links the original project when the checkbox is selected', function () {
        const project = { saved: true };
        const plan = { files: [{}], root: 'textures', overwriteCount: 0 };
        const collect = spyOn(textureProject, 'collectGeneratedSources').mockReturnValue([{}]);
        const preflight = spyOn(textureExport, 'planExport').mockReturnValue(plan);
        const write = spyOn(textureExport, 'writePlan').mockReturnValue(['stage.png']);
        const keys = ['Project', 'Blockbench', 'document', 'Dialog'];
        const previous = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
        let form;
        const notices = [];
        Object.assign(globalThis, {
            Project: project,
            Blockbench: { pickDirectory: () => 'textures', showToastNotification: (notice) => notices.push(notice.text) },
            document: { createElement: () => ({ style: {} }) },
            Dialog: class {
                constructor(config) { form = config; }
                show() {}
            },
        });
        try {
            dialog.showExportAgingTexturesDialog();
            expect(form.form.linkTextures.value).toBe(false);
            expect(write).not.toHaveBeenCalled();
            form.onConfirm({ linkTextures: false });
            expect(write).toHaveBeenLastCalledWith(plan, undefined);
            expect(notices.at(-1)).toBe('已导出 1 张做旧阶段 PNG。');

            project.saved = false;
            form.onConfirm({ linkTextures: true });
            expect(write).toHaveBeenLastCalledWith(plan, { linkProject: project });
            expect(notices.at(-1)).toContain('保存工程以保留关联');
        } finally {
            collect.mockRestore();
            preflight.mockRestore();
            write.mockRestore();
            keys.forEach((key, index) => {
                if (previous[index]) Object.defineProperty(globalThis, key, previous[index]);
                else delete globalThis[key];
            });
        }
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
