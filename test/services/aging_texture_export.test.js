'use strict';

const { describe, test, expect, afterEach } = require('bun:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const projectService = require('../../src/services/aging_texture_project.js');
const textureExport = require('../../src/services/aging_texture_export.js');

function installProject(nonBinaryStage) {
    const textures = [];
    const outputs = {};
    for (let stage = 1; stage <= 16; stage++) {
        const uuid = 'stage-' + stage;
        const pixels = new Uint8ClampedArray(2 * 2 * 4);
        for (let pixel = 0; pixel < 4; pixel++) pixels[pixel * 4 + 3] = pixel === 0 ? 0 : 255;
        if (stage === nonBinaryStage) pixels[7] = 127;
        const texture = {
            uuid,
            name: 'body_wear_' + String(stage).padStart(2, '0'),
            canvas: {
                width: 2,
                height: 2,
                toDataURL: function () { return 'data:image/png;base64,SGVsbG8='; },
            },
            ctx: {
                getImageData: function () { return { width: 2, height: 2, data: pixels }; },
            },
        };
        textures.push(texture);
        outputs[String(stage)] = {
            uuid,
            name: texture.name,
            width: 2,
            height: 2,
        };
    }
    global.Project = {
        textures,
        [projectService.PROPERTY_NAME]: {
            version: 1,
            sources: {
                'source-uuid': {
                    sourceName: 'body.png',
                    sourceFolder: 'painted',
                    outputs,
                },
            },
        },
    };
    return textures;
}

afterEach(() => {
    delete global.Project;
});

describe('services/aging_texture_export', () => {
    test('导出当前纹理画布，按源纹理文件夹生成完整 16 阶段集', () => {
        installProject();
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-aging-export-'));
        try {
            const sources = projectService.collectGeneratedSources();
            const plan = textureExport.planExport(directory, sources);
            expect(plan.files).toHaveLength(16);
            expect(plan.overwriteCount).toBe(0);
            expect(plan.files[0].target).toBe(path.join(directory, 'painted', 'body_wear_01.png'));
            const written = textureExport.writePlan(plan);
            expect(written).toHaveLength(16);
            expect(fs.readFileSync(written[0], 'utf8')).toBe('Hello');

            const overwritePlan = textureExport.planExport(directory, sources);
            expect(overwritePlan.overwriteCount).toBe(16);
            textureExport.writePlan(overwritePlan);
            expect(fs.readFileSync(written[15], 'utf8')).toBe('Hello');
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test('拒绝非二值 alpha，避免产出不符合运行时 cutout 契约的 PNG', () => {
        installProject(3);
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-aging-alpha-'));
        try {
            const sources = projectService.collectGeneratedSources();
            expect(() => textureExport.planExport(directory, sources)).toThrow('必须使用二值 alpha');
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test('拒绝路径穿越片段', () => {
        expect(() => textureExport._internals.safeSegments('../outside', '纹理文件夹')).toThrow('不安全的路径段');
        expect(() => textureExport._internals.safeSegments('safe/../../outside', '纹理文件夹')).toThrow('不安全的路径段');
    });
});
