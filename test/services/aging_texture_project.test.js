'use strict';

const { afterEach, describe, expect, test } = require('bun:test');
const projectService = require('../../src/services/aging_texture_project.js');

function makeCanvas() {
    const context = {
        pixels: new Uint8ClampedArray(4),
        createImageData(width, height) {
            return { width, height, data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData(image) { this.pixels = image.data.slice(); },
        getImageData(_x, _y, width, height) {
            return { width, height, data: this.pixels.slice() };
        },
    };
    return {
        width: 1,
        height: 1,
        getContext: () => context,
        toDataURL: () => 'data:image/png;base64,AA==',
    };
}

function installEventBus() {
    const listeners = {};
    global.Blockbench = {
        on(name, callback) {
            (listeners[name] || (listeners[name] = [])).push(callback);
            return () => { listeners[name] = (listeners[name] || []).filter((item) => item !== callback); };
        },
        dispatchEvent(name, data) {
            (listeners[name] || []).forEach((callback) => callback(data));
        },
    };
}

afterEach(() => {
    projectService.unregisterUndoHooks();
    delete global.Project;
    delete global.ModelProject;
    delete global.Property;
    delete global.Blockbench;
    delete global.Undo;
    delete global.Texture;
    delete global.TextureLayer;
    delete global.Format;
});

describe('services/aging_texture_project', () => {
    test('已有 Paint 图层不会重绘覆盖合成结果，原手绘层仍可编辑', () => {
        const canvas = makeCanvas();
        const handLayer = { uuid: 'hand', visible: true };
        const texture = { canvas, layers_enabled: true, layers: [handLayer], updateChangesAfterEdit() {
            const visible = this.layers.filter((layer) => layer.visible !== false);
            expect(visible).toHaveLength(1);
            this.ctx.putImageData(visible[0].ctx.getImageData(0, 0, 1, 1));
        } };
        global.TextureLayer = class {
            constructor() {
                this.uuid = 'composed';
                this.offset = [0, 0];
                this.scale = [1, 1];
                this.ctx = makeCanvas().getContext('2d');
            }
            setSize() {}
        };
        const pixels = new Uint8ClampedArray([23, 45, 67, 255]);
        const layerId = projectService._internals.imageDataForCanvas(texture, { data: pixels }, 1, 1);
        expect(layerId).toBe('composed');
        expect(texture.layers).toHaveLength(2);
        expect(texture.layers[0]).toBe(handLayer);
        expect(handLayer.visible).toBe(false);
        expect(texture.ctx.pixels).toEqual(pixels);
        projectService._internals.imageDataForCanvas(texture, { data: new Uint8ClampedArray(4) }, 1, 1, layerId);
        expect(texture.layers).toHaveLength(2);
        expect(texture.ctx.pixels).toEqual(new Uint8ClampedArray(4));
    });
    test('同一目标连续分区叠加只保留 16 张图，透明处保留手绘，重合处后写覆盖', () => {
        global.Project = { textures: [{ uuid: 'source-1', name: 'body.png', folder: 'vehicles' }] };
        global.Texture = makeTextureClass();
        const recipe = { seed: 'same-seed', paintLossEnabled: false, paintLossSourceDensity: 36 };
        function run(pixels) {
            const result = makeResults()[0];
            result.width = pixels.length / 4;
            result.stages.forEach((stage) => { stage.data = new Uint8ClampedArray(pixels); });
            return [result];
        }
        const first = projectService.commitGeneratedTextures(run([100, 50, 0, 255, 0, 0, 0, 0, 50, 50, 50, 255]));
        first.textures[0].ctx.pixels[1] = 200;
        const second = run([0, 0, 0, 0, 20, 40, 60, 255, 90, 91, 92, 255]);
        const input = { uuid: 'source-1', name: 'body.png', folder: 'vehicles', width: 3, height: 1 };
        const analysis = projectService.analyzeTargets([input], 'overlay');
        projectService.composeOverlayInPlace(second, analysis);
        expect([...second[0].stages[0].data]).toEqual([100, 200, 0, 255, 20, 40, 60, 255, 90, 91, 92, 255]);
        expect(second[0].stages[0].coveredPixels).toBe(3);
        const updated = projectService.commitGeneratedTextures(second, {
            writeMode: 'overlay', precomposed: true, expectedAnalysis: analysis, allowOverwriteModified: true, recipe,
        });
        expect(updated.textures.map((texture) => texture.uuid)).toEqual(first.textures.map((texture) => texture.uuid));
        expect(Project.textures).toHaveLength(17);
        expect([...updated.textures[0].ctx.pixels]).toEqual([...second[0].stages[0].data]);
        expect(projectService.getManifest().lastRecipe).toEqual(recipe);
        expect(projectService.analyzeTargets([input]).modified.map((item) => item.stage)).toEqual([1]);

        expect(projectService.analyzeTargets([{ ...input, width: 1 }], 'overlay').conflicts).toHaveLength(16);
        const beforeEdit = projectService.analyzeTargets([input], 'overlay');
        updated.textures[0].ctx.pixels[0]++;
        expect(() => projectService.commitGeneratedTextures(second, {
            writeMode: 'overlay', precomposed: true, expectedAnalysis: beforeEdit, allowOverwriteModified: true,
        })).toThrow('预览期间有变化');
        projectService.commitGeneratedTextures(run([0, 0, 0, 0, 20, 40, 60, 255, 0, 0, 0, 0]), { allowOverwriteModified: true });
        expect([...updated.textures[0].ctx.pixels]).toEqual([0, 0, 0, 0, 20, 40, 60, 255, 0, 0, 0, 0]);
        expect(projectService.analyzeTargets([input]).modified).toHaveLength(0);
    });
    test('多套替换涂装连续批量叠加时各自保留上一轮分区', () => {
        const green = { uuid: 'green', name: 'green.png', folder: 'vehicles', width: 2, height: 1 };
        const desert = { ...green, uuid: 'desert', name: 'desert.png' };
        global.Project = { textures: [green, desert] };
        global.Texture = makeTextureClass();
        const greenColors = [51, 95];
        const desertColors = [119, 153];

        function generateRegion(source, red, pixel) {
            const result = makeResults()[0];
            result.sourceUuid = source.uuid;
            result.sourceName = source.name;
            result.width = source.width;
            result.stages.forEach((stage) => {
                stage.data = new Uint8ClampedArray(8);
                stage.data.set([red, stage.stage, 0, 255], pixel * 4);
                stage.coveredPixels = 1;
            });
            return result;
        }
        const first = projectService.commitGeneratedTextures([
            generateRegion(green, greenColors[0], 0), generateRegion(desert, desertColors[0], 0),
        ], { writeMode: 'overlay' });
        expect(first.created).toBe(32);
        const firstManifest = projectService.getManifest();

        // Choose the other paint as primary in the second round: output lookup must still use UUID.
        const second = [generateRegion(desert, desertColors[1], 1), generateRegion(green, greenColors[1], 1)];
        const analysis = projectService.analyzeTargets([desert, green], 'overlay');
        projectService.composeOverlayInPlace(second, analysis);
        const updated = projectService.commitGeneratedTextures(second, {
            writeMode: 'overlay', precomposed: true, expectedAnalysis: analysis,
        });
        expect(updated.created).toBe(0);
        expect(updated.updated).toBe(32);
        expect(Project.textures).toHaveLength(34);
        const manifest = projectService.getManifest();
        for (const [source, colors] of [[green, greenColors], [desert, desertColors]]) {
            const outputs = manifest.sources[source.uuid].outputs;
            expect(Object.keys(outputs)).toHaveLength(16);
            for (let stage = 1; stage <= 16; stage++) {
                const uuid = outputs[stage].uuid;
                expect(uuid).toBe(firstManifest.sources[source.uuid].outputs[stage].uuid);
                const texture = Project.textures.find((item) => item.uuid === uuid);
                expect([...texture.ctx.pixels]).toEqual([colors[0], stage, 0, 255, colors[1], stage, 0, 255]);
            }
        }
    });

    test('手绘像素变化会被识别，普通同名贴图被当成冲突', () => {
        const pixels = new Uint8ClampedArray([20, 30, 40, 255]);
        const texture = {
            uuid: 'stage-1',
            name: 'body_wear_01',
            canvas: { width: 1, height: 1 },
            ctx: { getImageData: () => ({ width: 1, height: 1, data: pixels }) },
        };
        const baselineHash = projectService.hashPixels(pixels, 1, 1);
        global.Project = {
            textures: [texture],
            [projectService.PROPERTY_NAME]: {
                version: 1,
                sources: {
                    source: {
                        outputs: {
                            '1': { uuid: texture.uuid, width: 1, height: 1, baselineHash },
                        },
                    },
                },
            },
        };
        const source = { uuid: 'source', name: 'body.png', width: 1, height: 1 };

        expect(projectService.analyzeTargets([source]).modified).toHaveLength(0);
        pixels[0]++;
        expect(projectService.analyzeTargets([source]).modified.map((item) => item.stage)).toEqual([1]);

        Project.textures.push({ uuid: 'user-texture', name: 'body_wear_02' });
        expect(projectService.analyzeTargets([source]).conflicts.join('\n')).toContain('未确认其为生成结果: body_wear_02');
    });

    test.each([
        ['单贴图格式', { single_texture: true }, 'layered', false],
        ['默认单贴图格式', { single_texture_default: true }, 'layered', false],
        ['多贴图格式', {}, 'default', true],
    ])('%s中新建阶段图采用正确的渲染默认值，重生成不覆盖已有设置', (_name, format, mode, visible) => {
        global.Format = format;
        const source = { uuid: 'source-1', name: 'body.png', render_mode: 'default', visible: true };
        global.Project = { textures: [source] };
        global.Texture = makeTextureClass();
        const results = makeResults();

        const created = projectService.commitGeneratedTextures(results);
        expect(created.created).toBe(16);
        expect(created.textures.map(texture => [texture.render_mode, texture.visible]))
            .toEqual(Array.from({ length: 16 }, () => [mode, visible]));
        expect(source.render_mode).toBe('default');
        expect(source.visible).toBe(true);

        const edited = created.textures[0];
        edited.render_mode = 'emissive';
        edited.visible = !visible;
        const regenerated = projectService.commitGeneratedTextures(results);
        expect(regenerated.updated).toBe(16);
        expect(regenerated.textures[0]).toBe(edited);
        expect(edited.render_mode).toBe('emissive');
        expect(edited.visible).toBe(!visible);
    });

    test('生成清单随纹理撤销与重做恢复', () => {
        installEventBus();
        global.ModelProject = { properties: {} };
        global.Property = function (_model, _type, name, options) {
            ModelProject.properties[name] = options;
        };
        global.Project = {
            uuid: 'project-1',
            saved: true,
            textures: [],
            [projectService.PROPERTY_NAME]: { version: 1, sources: {} },
        };
        projectService.registerProjectProperty();

        global.Texture = makeTextureClass();

        const undoSaves = [];
        global.Undo = {
            initEdit(aspects) {
                const save = {};
                undoSaves.push(save);
                expect(aspects[projectService.PROPERTY_NAME]).toBe(true);
                Blockbench.dispatchEvent('create_undo_save', { save, aspects });
            },
            finishEdit(_label, aspects) {
                const save = {};
                undoSaves.push(save);
                expect(aspects[projectService.PROPERTY_NAME]).toBe(true);
                Blockbench.dispatchEvent('create_undo_save', { save, aspects });
            },
            cancelEdit() {},
        };

        const recipe = { seed: 'undo-test', corrosionEnabled: false, corrosionSourceDensity: 60 };
        projectService.commitGeneratedTextures(makeResults(), { recipe });

        expect(Project.textures).toHaveLength(16);
        expect(Object.keys(Project[projectService.PROPERTY_NAME].sources)).toEqual(['source-1']);
        expect(undoSaves[0]._machine_max_aging_texture_manifest.manifest.sources).toEqual({});
        expect(undoSaves[1]._machine_max_aging_texture_manifest.manifest.sources['source-1']).toBeDefined();

        Blockbench.dispatchEvent('load_undo_save', { save: undoSaves[0] });
        expect(Project[projectService.PROPERTY_NAME].sources).toEqual({});
        expect(Project[projectService.PROPERTY_NAME].lastRecipe).toBeUndefined();
        Blockbench.dispatchEvent('load_undo_save', { save: undoSaves[1] });
        expect(Project[projectService.PROPERTY_NAME].sources['source-1']).toBeDefined();
        expect(Project[projectService.PROPERTY_NAME].lastRecipe).toEqual(recipe);
    });
});

function makeTextureClass() {
    return class {
        constructor(options) {
            Object.assign(this, options);
            this.uuid = 'created-' + (Project.textures.length + 1);
            this.canvas = makeCanvas();
            this.ctx = this.canvas.getContext('2d');
        }
        updateChangesAfterEdit() {}
        add() { Project.textures.push(this); return this; }
        remove() { Project.textures = Project.textures.filter((item) => item !== this); }
        select() {}
    };
}

function makeResults() {
    return [{
        sourceUuid: 'source-1',
        sourceName: 'body.png',
        sourceFolder: 'vehicles',
        width: 1,
        height: 1,
        stages: Array.from({ length: 16 }, (_, index) => ({
            stage: index + 1,
            data: new Uint8ClampedArray([index, 50, 100, 255]),
        })),
    }];
}
