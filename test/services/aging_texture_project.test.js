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
    delete global.Format;
});

describe('services/aging_texture_project', () => {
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

        projectService.commitGeneratedTextures(makeResults(), { settings: { seed: 'undo-test' } });

        expect(Project.textures).toHaveLength(16);
        expect(Object.keys(Project[projectService.PROPERTY_NAME].sources)).toEqual(['source-1']);
        expect(undoSaves[0]._machine_max_aging_texture_manifest.manifest.sources).toEqual({});
        expect(undoSaves[1]._machine_max_aging_texture_manifest.manifest.sources['source-1']).toBeDefined();

        Blockbench.dispatchEvent('load_undo_save', { save: undoSaves[0] });
        expect(Project[projectService.PROPERTY_NAME].sources).toEqual({});
        Blockbench.dispatchEvent('load_undo_save', { save: undoSaves[1] });
        expect(Project[projectService.PROPERTY_NAME].sources['source-1']).toBeDefined();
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
