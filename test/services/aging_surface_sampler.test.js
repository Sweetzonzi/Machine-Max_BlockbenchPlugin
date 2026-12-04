'use strict';

const { afterEach, describe, expect, test } = require('bun:test');
const sampler = require('../../src/services/aging_surface_sampler.js');
const { buildSurfaceGraph } = require('../../src/services/aging_surface_graph.js');

class Vector3 {
    constructor(x, y, z) {
        this.x = x || 0;
        this.y = y || 0;
        this.z = z || 0;
    }
    fromArray(values) {
        this.x = values[0];
        this.y = values[1];
        this.z = values[2];
        return this;
    }
    sub(vector) {
        this.x -= vector.x;
        this.y -= vector.y;
        this.z -= vector.z;
        return this;
    }
    applyMatrix4(matrix) {
        matrix.transform(this);
        return this;
    }
    applyNormalMatrix() { return this; }
    normalize() { return this; }
}

afterEach(() => {
    delete global.Project;
    delete global.Cube;
    delete global.Outliner;
    delete global.Format;
    delete global.THREE;
});

describe('services/aging_surface_sampler', () => {
    test('显隐分区只有可见 Cube 生成节点，共 UV 时不由后采样的隐藏面覆盖', () => {
        global.THREE = { Vector3, Matrix3: class { getNormalMatrix() { return {}; } } };
        const texture = { uuid: 'green', width: 4, height: 2, getUVWidth: () => 4, getUVHeight: () => 2 };
        const makeCube = (name, start, end, worldOffset, visibility, parent) => ({
            type: 'cube', name, visibility,
            mesh: { visible: visibility, parent, matrixWorld: { transform(point) { point.x += worldOffset; } } },
            faces: { north: {
                direction: 'north', uv: [start, 0, end, 2], getTexture: () => texture,
                UVToLocal: ([u, v]) => new Vector3(u, v, 0),
            } },
        });
        const shown = makeCube('body', 0, 2, 0, true);
        const hidden = makeCube('tires', 1, 4, 20, false);
        const inherited = makeCube('lamp', 3, 4, 40, true, { visible: true, parent: { visible: false } });
        global.Project = { textures: [texture], texture_width: 4, texture_height: 2 };
        global.Cube = { all: [shown, hidden, inherited] };
        global.Outliner = { elements: Cube.all };

        const snapshot = sampler.captureVisibleCubes();
        expect([...snapshot]).toEqual([shown]);
        hidden.visibility = true;
        hidden.mesh.visible = true;
        expect([...sampler.captureVisibleCubes()]).toEqual([shown, hidden]);

        const all = sampler.buildSurfaceMap([texture]);
        const visible = sampler.buildSurfaceMap([texture], [], snapshot);
        expect(visible.bounds).toEqual(all.bounds);
        expect(visible.medianPixelDensity).toBe(all.medianPixelDensity);
        expect(visible.nodeCount).toBe(4);
        expect(visible.visibilityOverlapTexels).toBe(2);
        expect(visible.positions[3]).toBe(1.5);
        expect(visible.mask[2]).toBe(0);
        expect(visible.patches.slice(1).every((patch) => patch.grid === null)).toBe(true);
        expect(() => sampler.buildSurfaceMap([texture], [], new Set())).toThrow('没有可见');
    });
    test('UVToLocal 返回相对 Cube 原点的网格坐标，只经世界矩阵变换一次', () => {
        global.THREE = {
            Vector3,
            Matrix3: class { getNormalMatrix() { return {}; } },
        };
        const texture = {
            uuid: 'source-texture',
            getUVWidth: () => 16,
            getUVHeight: () => 16,
        };
        const origin = [8, 8, 8];
        let worldMatrixUpdates = 0;
        const face = {
            enabled: true,
            direction: 'north',
            uv: [0, 0, 16, 16],
            material_name: '',
            getTexture: () => texture,
            UVToLocal: ([u, v]) => new Vector3(u - origin[0], v - origin[1], -origin[2]),
        };
        const cube = {
            type: 'cube',
            name: 'body',
            origin,
            faces: { north: face },
            mesh: {
                matrixWorld: {
                    transform(point) {
                        point.x += origin[0];
                        point.y += origin[1];
                        point.z += origin[2];
                    },
                },
                updateWorldMatrix() { worldMatrixUpdates++; },
            },
        };
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [cube] };
        global.Outliner = { elements: [cube] };

        const surface = sampler.buildSurfaceMap([{ uuid: texture.uuid, width: 16, height: 16 }]);

        expect(surface.mappedTexels).toBe(256);
        expect(surface.bounds.min).toEqual([0.5, 0.5, 0]);
        expect(surface.bounds.max).toEqual([15.5, 15.5, 0]);
        expect(surface.medianPixelDensity).toBe(1);
        expect(surface.patches[0].pixelDensity).toBe(1);
        expect(surface.textureResolutionScale).toBe(16);
        expect(surface.patches[0].origin).toEqual([0.5, 0.5, 0]);
        expect(surface.patches[0].normal).toEqual([0, 0, -1]);
        expect(worldMatrixUpdates).toBe(1);
    });

    test('按位图 texel 数与 Cube 面尺寸计算真实像素密度', () => {
        global.THREE = {
            Vector3,
            Matrix3: class { getNormalMatrix() { return {}; } },
        };
        const texture = {
            uuid: 'double-density',
            getUVWidth: () => 16,
            getUVHeight: () => 16,
        };
        const face = {
            enabled: true,
            direction: 'north',
            uv: [0, 0, 16, 16],
            material_name: '',
            getTexture: () => texture,
            UVToLocal: ([u, v]) => new Vector3(u, v, 0),
        };
        const cube = {
            type: 'cube',
            name: 'double-density face',
            origin: [0, 0, 0],
            faces: { north: face },
            mesh: { matrixWorld: { transform() {} }, updateWorldMatrix() {} },
        };
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [cube] };
        global.Outliner = { elements: [cube] };

        const surface = sampler.buildSurfaceMap([{ uuid: texture.uuid, width: 32, height: 32 }]);

        expect(surface.mappedTexels).toBe(1024);
        expect(surface.medianPixelDensity).toBe(2);
        expect(surface.patches[0].pixelDensity).toBe(2);
        expect(surface.textureResolutionScale).toBe(32);
    });

    test('UV 越界裁切后节点网格与仿射像素寻址保持一致', () => {
        global.THREE = {
            Vector3,
            Matrix3: class { getNormalMatrix() { return {}; } },
        };
        const texture = {
            uuid: 'clipped-uv',
            getUVWidth: () => 16,
            getUVHeight: () => 16,
        };
        const face = {
            enabled: true,
            direction: 'north',
            uv: [-4, 0, 4, 16],
            material_name: '',
            getTexture: () => texture,
            UVToLocal: ([u, v]) => new Vector3((u + 4) * 2, v, 0),
        };
        const cube = {
            type: 'cube',
            name: 'clipped face',
            faces: { north: face },
            mesh: { matrixWorld: { transform() {} }, updateWorldMatrix() {} },
        };
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [cube] };
        global.Outliner = { elements: [cube] };

        const surface = sampler.buildSurfaceMap([{ uuid: texture.uuid, width: 16, height: 16 }]);

        expect(surface.nodeCount).toBe(64);
        expect(surface.patches[0].width).toBe(4);
        expect(surface.patches[0].height).toBe(16);
        expect(surface.positions[0]).toBe(9);
        expect(surface.nodePatch[surface.outputWinnerNode[0]]).toBe(0);
    });

    test('在偏移、镜像且旋转的图集 UV 上，面边界和像素使用同一组模型坐标', () => {
        global.THREE = { Vector3, Matrix3: class { getNormalMatrix() { return {}; } } };
        const texture = { uuid: 'rotated-uv', getUVWidth: () => 16, getUVHeight: () => 16 };
        const face = {
            enabled: true,
            direction: 'north',
            uv: [12, 4, 4, 8],
            getTexture: () => texture,
            UVToLocal: ([u, v]) => new Vector3(8 - v, 12 - u, 0),
        };
        const cube = {
            type: 'cube', faces: { north: face },
            mesh: { matrixWorld: { transform() {} }, updateWorldMatrix() {} },
        };
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [cube] };
        global.Outliner = { elements: [cube] };

        const surface = sampler.buildSurfaceMap([{ uuid: texture.uuid, width: 16, height: 16 }]);
        const patch = surface.patches[0];
        expect(patch.corners).toEqual([[4, 0, 0], [4, 8, 0], [0, 8, 0], [0, 0, 0]]);
        expect(patch.origin).toEqual([3.5, 7.5, 0]);
        expect(Array.from(surface.positions.subarray((4 * 16 + 5) * 3, (4 * 16 + 5) * 3 + 3))).toEqual([3.5, 6.5, 0]);
        expect(Array.from(surface.positions.subarray((5 * 16 + 4) * 3, (5 * 16 + 4) * 3 + 3))).toEqual([2.5, 7.5, 0]);
        expect(patch.edges[0].nodes[0]).toBe(7);
    });

    test('Cube 六面在各档 UV 旋转和镜像下仍映射到正确的物理棱', () => {
        global.THREE = { Vector3, Matrix3: class { getNormalMatrix() { return {}; } } };
        const texture = { uuid: 'rotated-box', width: 4, height: 4 };
        // CubeFace.UVToLocal's unrotated mappings, on a unit Cube for this fixture.
        const positions = {
            north: (u, v) => [1 - u, 1 - v, 0], south: (u, v) => [u, 1 - v, 1],
            east: (u, v) => [1, 1 - v, 1 - u], west: (u, v) => [0, 1 - v, u],
            up: (u, v) => [u, 1, v], down: (u, v) => [u, 0, 1 - v],
        };
        const faces = Object.fromEntries(Object.entries(positions).map(([direction, point]) => [direction, {
            direction, rotation: 0, uv: [0, 0, 4, 4], getTexture: () => texture,
            UVToLocal([x, y]) {
                let u = (x - this.uv[0]) / (this.uv[2] - this.uv[0]);
                let v = (y - this.uv[1]) / (this.uv[3] - this.uv[1]);
                for (let i = 0; i < this.rotation; i += 90) [u, v] = [1 - v, u];
                return new Vector3(...point(u, v));
            },
        }]));
        const cube = { type: 'cube', faces, mesh: { matrixWorld: { transform() {} } } };
        global.Project = { textures: [texture], texture_width: 4, texture_height: 4 };
        global.Cube = { all: [cube] };
        global.Outliner = { elements: [cube] };

        for (const rotation of [0, 90, 180, 270]) {
            Object.values(faces).forEach((face, i) => {
                face.rotation = (rotation + i * 90) % 360;
                face.uv = [i % 2 ? 4 : 0, i % 3 ? 0 : 4, i % 2 ? 0 : 4, i % 3 ? 4 : 0];
            });
            const surface = sampler.buildSurfaceMap([texture]);
            const graph = buildSurfaceGraph(surface);
            expect(graph.pairCheckCount).toBe(0);
            expect(graph.matchedEdgePairs).toBe(12);
            expect(graph.seamLinkCount).toBe(12 * 4);
            expect(Array.from(graph.adjacency.costs)).toEqual(new Array(12 * 4 * 2).fill(0.25));
        }
    });

    test('共享 UV 可生成，后采样 Cube 覆盖该像素的模型空间数据并报告重叠', () => {
        global.THREE = {
            Vector3,
            Matrix3: class { getNormalMatrix() { return {}; } },
        };
        const texture = {
            uuid: 'shared-source',
            getUVWidth: () => 16,
            getUVHeight: () => 16,
        };
        const createCube = (name, offsetX) => {
            const face = {
                enabled: true,
                direction: 'north',
                uv: [0, 0, 16, 16],
                material_name: '',
                getTexture: () => texture,
                UVToLocal: ([u, v]) => new Vector3(u, v, 0),
            };
            return {
                type: 'cube',
                name,
                origin: [0, 0, 0],
                faces: { north: face },
                mesh: {
                    matrixWorld: {
                        transform(point) { point.x += offsetX; },
                    },
                    updateWorldMatrix() {},
                },
            };
        };
        const first = createCube('first tire', 0);
        const last = createCube('mirrored tire', 32);
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [first, last] };
        global.Outliner = { elements: [first, last] };

        const surface = sampler.buildSurfaceMap([{ uuid: texture.uuid, width: 16, height: 16 }]);

        expect(surface.mappedTexels).toBe(256);
        expect(surface.overlapTexels).toBe(256);
        expect(surface.bounds.min[0]).toBe(0.5);
        expect(surface.bounds.max[0]).toBe(47.5);
        expect(surface.nodeCount).toBe(512);
        expect(surface.patches[0].origin[0]).toBe(0.5);
        expect(surface.patches[1].origin[0]).toBe(32.5);
        expect(surface.nodePatch[surface.outputWinnerNode[0]]).toBe(1);
    });

    test('被排除材质参与 UV 共用警告但不覆盖采样数据', () => {
        global.THREE = {
            Vector3,
            Matrix3: class { getNormalMatrix() { return {}; } },
        };
        const texture = {
            uuid: 'shared-source',
            getUVWidth: () => 16,
            getUVHeight: () => 16,
        };
        const createCube = (name, offsetX, materialName) => {
            const face = {
                enabled: true,
                direction: 'north',
                uv: [0, 0, 16, 16],
                material_name: materialName,
                getTexture: () => texture,
                UVToLocal: ([u, v]) => new Vector3(u, v, 0),
            };
            return {
                type: 'cube',
                name,
                origin: [0, 0, 0],
                faces: { north: face },
                mesh: {
                    matrixWorld: {
                        transform(point) { point.x += offsetX; },
                    },
                    updateWorldMatrix() {},
                },
            };
        };
        const painted = createCube('painted', 0, 'paint');
        const rubber = createCube('rubber', 32, 'rubber');
        global.Project = { textures: [texture], texture_width: 16, texture_height: 16 };
        global.Cube = { all: [painted, rubber] };
        global.Outliner = { elements: [painted, rubber] };

        const surface = sampler.buildSurfaceMap(
            [{ uuid: texture.uuid, width: 16, height: 16 }],
            ['rubber'],
        );

        expect(surface.faceCount).toBe(1);
        expect(surface.overlapTexels).toBe(256);
        expect(surface.patches[0].origin[0]).toBe(0.5);
    });
});
