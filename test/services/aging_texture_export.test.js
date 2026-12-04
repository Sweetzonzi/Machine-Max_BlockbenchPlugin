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
            folder: 'painted',
            path: '',
            saved: false,
            internal: true,
            source: 'data:image/png;base64,SGVsbG8=',
            render_mode: 'layered',
            visible: false,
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
        saved: true,
        textures: [{ uuid: 'source-uuid', name: 'body.png', folder: 'painted' }].concat(textures),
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
    test('导出当前纹理画布，使用阶段图自身的目录生成完整 16 阶段集', () => {
        const stages = installProject();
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
            expect(stages.every((stage) => !stage.saved && stage.path === '')).toBe(true);
            expect(Project.saved).toBe(true);

            const overwritePlan = textureExport.planExport(directory, sources);
            expect(overwritePlan.overwriteCount).toBe(16);
            textureExport.writePlan(overwritePlan);
            expect(fs.readFileSync(written[15], 'utf8')).toBe('Hello');
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test('整批写盘后将阶段图关联到 PNG，保留贴图对象、图层及生成清单', () => {
        const stages = installProject();
        const stage = stages[0];
        const paint = { uuid: 'hand-painted' };
        const layers = [paint];
        stage.layers_enabled = true;
        stage.layers = layers;
        stage.selected_layer = paint;
        stage.path = 'old/path.png';
        const canvas = stage.canvas;
        const source = Project.textures[0];
        const manifest = Project[projectService.PROPERTY_NAME];
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-aging-link-'));
        try {
            const plan = textureExport.planExport(directory, projectService.collectGeneratedSources());
            const written = textureExport.writePlan(plan, { linkProject: Project });
            stages.forEach((texture, i) => {
                expect(texture).toMatchObject({ path: written[i], saved: true, mode: 'link', file_format: 'png' });
                expect(fs.readFileSync(written[i]).toString('base64')).toBe(texture.source.split(',')[1]);
            });
            expect(Project.saved).toBe(false);
            expect(Project.textures[0]).toBe(source);
            expect(source.path).toBeUndefined();
            expect(Project[projectService.PROPERTY_NAME]).toBe(manifest);
            expect(Project.textures[1]).toBe(stage);
            expect(stage).toMatchObject({ uuid: 'stage-1', name: 'body_wear_01', folder: 'painted',
                internal: true, render_mode: 'layered', visible: false, layers_enabled: true });
            expect(stage.canvas).toBe(canvas);
            expect(stage.layers).toBe(layers);
            expect(stage.selected_layer).toBe(paint);

            Project.saved = true;
            const overwrite = textureExport.planExport(directory, projectService.collectGeneratedSources());
            textureExport.writePlan(overwrite, { linkProject: Project });
            expect(Project.saved).toBe(true);
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test('未完成整批写盘时不关联任何阶段图', () => {
        const stages = installProject();
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-aging-link-failure-'));
        try {
            const plan = textureExport.planExport(directory, projectService.collectGeneratedSources());
            const competingPath = plan.files[2].target;
            fs.mkdirSync(path.dirname(competingPath), { recursive: true });
            fs.writeFileSync(competingPath, 'do not overwrite');
            expect(() => textureExport.writePlan(plan, { linkProject: Project })).toThrow('导出期间出现同名文件');
            expect(stages.every((stage) => !stage.saved && stage.path === '')).toBe(true);
            expect(Project.saved).toBe(true);
            expect(fs.readdirSync(path.dirname(competingPath))).toEqual([path.basename(competingPath)]);
            expect(fs.readFileSync(competingPath, 'utf8')).toBe('do not overwrite');
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test('不将预检后改动、删除的阶段图或其他工程关联到旧快照', () => {
        const stages = installProject();
        const project = Project;
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-aging-link-stale-'));
        try {
            const plan = textureExport.planExport(directory, projectService.collectGeneratedSources());
            const link = () => textureExport.writePlan(plan, { linkProject: project });
            global.Project = { textures: project.textures.slice() };
            expect(link).toThrow('当前工程已切换');
            global.Project = project;
            const removed = project.textures.pop();
            expect(link).toThrow('阶段贴图在导出确认前已变更');
            project.textures.push(removed);
            const edited = stages[2];
            edited.name += '.png';
            expect(link).toThrow('阶段贴图在导出确认前已变更');
            edited.name = plan.files[2].name;
            edited.canvas.toDataURL = () => 'data:image/png;base64,RWRpdGVk';
            expect(link).toThrow('阶段贴图在导出确认前已变更');
            expect(fs.readdirSync(directory)).toEqual([]);
            expect(stages.every((stage) => !stage.saved && stage.path === '')).toBe(true);
            expect(project.saved).toBe(true);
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

    test('导出使用阶段图当前的名称和目录，不跟随原涂装改名或移除', () => {
        const stages = installProject();
        const source = Project.textures[0];
        source.name = 'new_paint.png';
        source.folder = 'updated';
        expect(textureExport.planExport(os.tmpdir(), projectService.collectGeneratedSources()).files[0].target)
            .toBe(path.join(os.tmpdir(), 'painted', 'body_wear_01.png'));
        Project.textures.shift();
        stages[0].name = 'edited_wear_01.png';
        stages[0].folder = 'vehicles/edited';
        stages[1].folder = '';
        const plan = textureExport.planExport(os.tmpdir(), projectService.collectGeneratedSources());
        expect(plan.files).toHaveLength(16);
        expect(plan.files[0].target).toBe(path.join(os.tmpdir(), 'vehicles', 'edited', 'edited_wear_01.png'));
        expect(plan.files[1].target).toBe(path.join(os.tmpdir(), 'body_wear_02.png'));
    });

    test('跳过所有阶段都已删除的旧记录，不改清单且不阻断有效套组', () => {
        installProject();
        const manifest = Project[projectService.PROPERTY_NAME];
        const stale = { sourceName: 'ae86.png', outputs: Object.fromEntries(
            Array.from({ length: 16 }, (_, i) => [i + 1, { uuid: 'old-' + (i + 1) }]),
        ) };
        manifest.sources = { 'stale-uuid': stale, ...manifest.sources };
        const sources = projectService.collectGeneratedSources();
        expect(sources.map((source) => source.sourceUuid)).toEqual(['source-uuid']);
        expect(textureExport.planExport(os.tmpdir(), sources).files).toHaveLength(16);
        Project.textures = [Project.textures[0]];
        expect(projectService.collectGeneratedSources()).toEqual([]);
        expect(manifest.sources['stale-uuid']).toBe(stale);
        expect(Object.keys(manifest.sources)).toHaveLength(2);
    });

    test('仍有阶段图的残缺套组报错，不从未登记的同名图补位', () => {
        const stages = installProject();
        Project.textures = stages.slice(1).concat({ ...stages[0], uuid: 'same-name-but-not-registered' });
        expect(() => textureExport.planExport(os.tmpdir(), projectService.collectGeneratedSources()))
            .toThrow('阶段 1 的生成纹理缺失: body.png');
    });

    test('按阶段图实际导出路径校验冲突、目录和文件名', () => {
        const stages = installProject();
        const plan = () => textureExport.planExport(os.tmpdir(), projectService.collectGeneratedSources());
        stages[1].name = stages[0].name + '.png';
        expect(plan).toThrow('多个阶段贴图会写入同一路径');
        stages[1].folder = '../outside';
        expect(plan).toThrow('纹理文件夹 含有不安全的路径段');
        stages[1].folder = 'safe';
        for (const invalidName of ['../outside.png', 'nested/name.png', 'con.stage.png']) {
            stages[1].name = invalidName;
            expect(plan).toThrow('阶段贴图名称不符合资源路径规则');
        }
    });
});
