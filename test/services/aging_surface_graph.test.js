'use strict';

const { describe, expect, test } = require('bun:test');
const graphService = require('../../src/services/aging_surface_graph.js');

function makeFoldedSurface(gap = 0, alongOffset = 0) {
    const width = 3;
    const height = 3;
    const nodeCount = width * height * 2;
    const positions = new Float32Array(nodeCount * 3);
    const nodePatch = new Uint32Array(nodeCount);
    const nodePixelIndex = new Uint32Array(nodeCount);
    const patches = [];
    const sharedX = 1 + gap;

    for (let patchIndex = 0; patchIndex < 2; patchIndex++) {
        const nodeStart = patchIndex * width * height;
        const grid = new Int32Array(width * height);
        const normal = patchIndex === 0 ? [0, 0, -1] : [1, 0, 0];
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const nodeId = nodeStart + y * width + x;
                grid[y * width + x] = nodeId;
                nodePatch[nodeId] = patchIndex;
                nodePixelIndex[nodeId] = nodeId;
                const point = patchIndex === 0
                    ? [x * 0.5, y, 0]
                    : [sharedX, y + alongOffset, x * 0.5];
                positions[nodeId * 3] = point[0];
                positions[nodeId * 3 + 1] = point[1];
                positions[nodeId * 3 + 2] = point[2];
            }
        }
        const corners = patchIndex === 0
            ? [[0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0]]
            : [[sharedX, alongOffset, 0], [sharedX, alongOffset, 1], [sharedX, 2 + alongOffset, 1], [sharedX, 2 + alongOffset, 0]];
        const sharedEdge = patchIndex === 0
            ? { a: [1, 0, 0], b: [1, 2, 0], nodes: [2, 5, 8] }
            : { a: [sharedX, alongOffset, 0], b: [sharedX, 2 + alongOffset, 0], nodes: [9, 12, 15] };
        patches.push({
            cubeIndex: patchIndex,
            nodeStart,
            nodeCount: width * height,
            width,
            height,
            grid,
            center: patchIndex === 0 ? [0.5, 1, 0] : [sharedX, 1 + alongOffset, 0.5],
            normal,
            pixelDensity: 1,
            stepU: patchIndex === 0 ? [0.5, 0, 0] : [0, 0, 0.5],
            stepV: [0, 1, 0],
            corners,
            edges: [sharedEdge],
        });
    }

    return {
        nodeCount,
        nodePositions: positions,
        nodePatch,
        nodePixelIndex,
        patches,
        bounds: { min: [0, Math.min(0, alongOffset), 0], max: [sharedX, 2 + Math.max(0, alongOffset), 1] },
        medianPixelDensity: 1,
    };
}

function makeTJunctionSurface() {
    const nodePositions = new Float32Array([
        0, 0, 0, 0, 1, 0, 0, 2, 0,
        0, 0, 0, 0, 1, 0,
        0, 1, 0, 0, 2, 0,
    ]);
    const nodePatch = new Uint32Array([0, 0, 0, 1, 1, 2, 2]);
    const patches = [
        { nodeStart: 0, nodeCount: 3, width: 1, height: 3, grid: Int32Array.from([0, 1, 2]), center: [1, 1, 0], normal: [0, 0, 1], pixelDensity: 1, edges: [{ a: [0, 0, 0], b: [0, 2, 0], nodes: [0, 1, 2] }] },
        { nodeStart: 3, nodeCount: 2, width: 1, height: 2, grid: Int32Array.from([3, 4]), center: [-1, 0.5, 0], normal: [0, 0, 1], pixelDensity: 1, edges: [{ a: [0, 0, 0], b: [0, 1, 0], nodes: [3, 4] }] },
        { nodeStart: 5, nodeCount: 2, width: 1, height: 2, grid: Int32Array.from([5, 6]), center: [-1, 1.5, 0], normal: [0, 0, 1], pixelDensity: 1, edges: [{ a: [0, 1, 0], b: [0, 2, 0], nodes: [5, 6] }] },
    ];
    return {
        nodeCount: 7,
        nodePositions,
        nodePatch,
        nodePixelIndex: Uint32Array.from([0, 1, 2, 3, 4, 5, 6]),
        patches,
        bounds: { min: [-1, 0, 0], max: [1, 2, 0] },
        medianPixelDensity: 1,
    };
}

function makeSeparatedCubes(size) {
    const faceKeys = [['west', 'east'], ['down', 'up'], ['north', 'south']];
    const patches = [];
    for (let cube = 0; cube < size ** 3; cube++) {
        const origin = [cube % size, Math.floor(cube / size) % size, Math.floor(cube / size ** 2)].map(x => x * 2);
        for (let axis = 0; axis < 3; axis++) {
            for (const side of [0, 1]) {
                const u = (axis + 1) % 3;
                const v = (axis + 2) % 3;
                const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
                    const point = origin.slice();
                    point[axis] += side;
                    point[u] += x;
                    point[v] += y;
                    return point;
                });
                const id = patches.length;
                const center = origin.map((x, i) => x + (i === axis ? side : 0.5));
                const normal = [0, 0, 0];
                normal[axis] = side ? 1 : -1;
                patches.push({
                    cubeIndex: cube, faceKey: faceKeys[axis][side],
                    nodeStart: id, width: 1, height: 1, grid: Int32Array.of(id),
                    center, normal, origin: center, stepU: [0, 0, 0], stepV: [0, 0, 0],
                    edges: corners.map((a, i) => {
                        const b = corners[(i + 1) % 4];
                        const neighborAxis = a[u] === b[u] ? u : v;
                        return { a, b, nodes: [id], neighborFace: faceKeys[neighborAxis][a[neighborAxis] - origin[neighborAxis]] };
                    }),
                });
            }
        }
    }
    return {
        patches, nodeCount: patches.length,
        nodePatch: Uint32Array.from(patches, (_, i) => i),
        bounds: { min: [0, 0, 0], max: [2 * size - 1, 2 * size - 1, 2 * size - 1] },
        medianPixelDensity: 1,
    };
}

describe('services/aging_surface_graph', () => {
    test('几何共边连接折角两侧，测地到达时间可跨到相邻面', () => {
        const surface = makeFoldedSurface();
        const graph = graphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[4] = 0;
        const arrival = graphService.computeArrivalTimes(surface, graph, seeds, 10);

        expect(graph.matchedEdgePairs).toBe(1);
        expect(graph.seamLinkCount).toBeGreaterThan(0);
        expect(Number.isFinite(arrival[13])).toBe(true);
        expect(arrival[13]).toBeLessThan(0.2);
    });

    test('单个掉漆源沿凸棱更快，同距离向面内、跨棱及普通锈蚀传播保持原速', async () => {
        const surface = makeFoldedSurface();
        const [north, east] = surface.patches;
        Object.assign(north, { faceKey: 'north' });
        Object.assign(east, { cubeIndex: north.cubeIndex, faceKey: 'east' });
        north.edges[0].neighborFace = 'east';
        east.edges[0].neighborFace = 'north';
        const graph = graphService.buildSurfaceGraph(surface, 1);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[5] = 0;
        const baseline = graphService.computeArrivalTimes(surface, graph, seeds, 10);
        const paint = graphService.computeArrivalTimes(surface, graph, seeds, 10, null, 1, true);

        expect(baseline[2]).toBeCloseTo(0.1); // one unit along the ridge
        expect(baseline[3]).toBeCloseTo(0.1); // one unit into the face
        expect(paint[2]).toBeCloseTo(0.1 / 3);
        expect(paint[8]).toBe(paint[2]); // same bonus in both directions
        expect(paint[3]).toBe(baseline[3]);
        expect(paint[13]).toBe(baseline[13]); // straight across the fold
        // One row inward has half the boost; the outer edge of the band has none.
        for (const [node, speed] of [[4, 2], [3, 1]]) {
            const localSeeds = new Float32Array(surface.nodeCount).fill(-1);
            localSeeds[node] = 0;
            const arrival = graphService.computeArrivalTimes(surface, graph, localSeeds, 10, null, 1, true);
            expect(arrival[node - 3]).toBeCloseTo(0.1 / speed);
        }
        expect(await graphService.computeArrivalTimesAsync(surface, graph, seeds, 10, null, null, 1, null, true))
            .toEqual(paint);
        const noPaintGraph = graphService.buildSurfaceGraph(surface);
        expect(noPaintGraph.ridgeCostReduction).toBeNull();
        expect(graphService.computeArrivalTimes(surface, noPaintGraph, seeds, 10)).toEqual(baseline);
    });

    test('凹棱和单纯共面拼缝没有掉漆加速', () => {
        const concave = makeFoldedSurface();
        const second = concave.patches[1];
        second.center[2] *= -1;
        second.normal[0] *= -1;
        second.stepU[2] *= -1;
        for (let node = 9; node < 18; node++) concave.nodePositions[node * 3 + 2] *= -1;
        expect(graphService.buildSurfaceGraph(concave, 1).ridgeCostReduction).toBeNull();
        expect(graphService.buildSurfaceGraph(makeTJunctionSurface(), 1).ridgeCostReduction).toBeNull();
    });

    test('共面接片只取消它覆盖的那一段凸棱加速，两侧都不产生假掉漆带', () => {
        const surface = makeFoldedSurface();
        surface.patches.push({
            cubeIndex: 2, center: [1.5, 0.5, 0], normal: [0, 0, -1], eligible: false,
            edges: [{ a: [1, 1.25, 0], b: [1, 0, 0], nodes: [] }],
        });
        const graph = graphService.buildSurfaceGraph(surface, 1);
        expect(graph.matchedEdgePairs).toBe(3);
        for (const node of [2, 5, 9, 12]) expect(graph.ridgeCostReduction[node * 4 + 1]).toBe(0);
        for (const node of [8, 15]) expect(graph.ridgeCostReduction[node * 4 + 1]).toBeGreaterThan(0);
    });

    test('跨 Cube 边线错位在 0.01 模型单位内可传播，超出则不连接', () => {
        for (const [gap, connected] of [[0.009, true], [0.01, true], [0.011, false]]) {
            const surface = makeFoldedSurface(gap);
            const graph = graphService.buildSurfaceGraph(surface);
            const seeds = new Float32Array(surface.nodeCount).fill(-1);
            seeds[4] = 0;
            const arrival = graphService.computeArrivalTimes(surface, graph, seeds, 10);

            expect(graph.matchedEdgePairs).toBe(connected ? 1 : 0);
            expect(graph.seamLinkCount).toBe(connected ? 3 : 0);
            expect(Number.isFinite(arrival[13])).toBe(connected);
        }
    });

    test('横向容差不吞掉短重叠，也不把端点相碰或沿边缝隙当作共边', () => {
        for (const [alongOffset, linkCount] of [[1.995, 1], [2, 0], [2.005, 0]]) {
            const graph = graphService.buildSurfaceGraph(makeFoldedSurface(0, alongOffset));
            expect(graph.matchedEdgePairs).toBe(linkCount);
            expect(graph.seamLinkCount).toBe(linkCount);
        }
    });

    test('旋转后的共边可连接，只有 AABB 重叠的平行边不连接', () => {
        const rotate = ([x, y, z]) => [(x - y) / Math.SQRT2, (x + y) / Math.SQRT2, z];
        for (const [gap, linkCount] of [[0, 3], [0.01, 3], [0.011, 0]]) {
            const surface = makeFoldedSurface(gap);
            for (const patch of surface.patches) {
                patch.center = rotate(patch.center);
                patch.normal = rotate(patch.normal);
                const edge = patch.edges[0];
                edge.a = rotate(edge.a);
                edge.b = rotate(edge.b);
            }
            for (let i = 0; i < surface.nodePositions.length; i += 3) {
                surface.nodePositions.set(rotate(surface.nodePositions.subarray(i, i + 3)), i);
            }
            surface.bounds = { min: [-2, 0, 0], max: [2, 3, 1] };
            const graph = graphService.buildSurfaceGraph(surface);
            expect(graph.candidatePairCount).toBe(1);
            expect(graph.seamLinkCount).toBe(linkCount);
        }
    });

    test('长边与两段短边的 T 形接缝只连接实际重叠区间', () => {
        const surface = makeTJunctionSurface();
        const graph = graphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[0] = 0;
        const arrival = graphService.computeArrivalTimes(surface, graph, seeds, 10);

        expect(graph.matchedEdgePairs).toBe(2);
        expect(arrival[4]).toBeLessThan(0.2);
        expect(arrival[6]).toBeLessThan(0.3);
    });

    test('多源到达时间确定且透明像素作为传播屏障', () => {
        const surface = makeFoldedSurface();
        const graph = graphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[4] = 0.1;
        const traversable = new Uint8Array(surface.nodeCount).fill(1);
        traversable[13] = 0;
        const first = graphService.computeArrivalTimes(surface, graph, seeds, 10, traversable);
        const second = graphService.computeArrivalTimes(surface, graph, seeds, 10, traversable);

        expect(Array.from(first)).toEqual(Array.from(second));
        expect(first[13]).toBe(Infinity);
    });

    test('相邻未选涂装面抑制接缝边缘风险但不成为传播节点', () => {
        const surface = makeFoldedSurface();
        surface.patches[1].eligible = false;
        surface.patches[1].grid = null;
        const graph = graphService.buildSurfaceGraph(surface);

        expect(graph.matchedEdgePairs).toBe(1);
        expect(graph.seamLinkCount).toBe(0);
        expect(graph.edgeRisk[5]).toBeLessThan(0.2);
    });

    test('重叠共边允许同 Cube 和跨 Cube 同时扩散，不被第三面挡住', () => {
        const surface = makeFoldedSurface();
        const [north, east] = surface.patches;
        Object.assign(north, { cubeIndex: 0, faceKey: 'north' });
        Object.assign(east, { cubeIndex: 0, faceKey: 'east' });
        north.edges[0].neighborFace = 'east';
        east.edges[0].neighborFace = 'north';

        // Another cube has a face exactly overlaid on the east face, including its center.
        surface.patches.push({
            ...east, cubeIndex: 1, nodeStart: 18, grid: east.grid.map(id => id + 9),
            edges: [{ ...east.edges[0], nodes: east.edges[0].nodes.map(id => id + 9) }],
        });
        surface.nodePositions = Float32Array.from([...surface.nodePositions, ...surface.nodePositions.subarray(27)]);
        surface.nodePatch = Uint32Array.from([...surface.nodePatch, ...new Uint32Array(9).fill(2)]);
        surface.nodeCount = 27;

        const graph = graphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[5] = 0;
        const arrival = graphService.computeArrivalTimes(surface, graph, seeds, 10);
        expect(graph.candidatePairCount).toBe(2);
        expect(graph.matchedEdgePairs).toBe(3);
        expect(graph.seamLinkCount).toBe(9);
        expect(arrival[13]).toBeCloseTo(0.05);
        expect(arrival[22]).toBeCloseTo(0.05);

        surface.patches[2].eligible = false;
        const excluded = graphService.buildSurfaceGraph(surface);
        expect(excluded.seamLinkCount).toBe(3);
        expect(graphService.computeArrivalTimes(surface, excluded, seeds, 10)[13]).toBeCloseTo(0.05);
        expect(graphService.computeArrivalTimes(surface, excluded, seeds, 10)[22]).toBe(Infinity);
    });

    test('同一个 Cube 直接连 12 条棱，对面不直连，不做空间配对', () => {
        const surface = makeSeparatedCubes(1);
        const graph = graphService.buildSurfaceGraph(surface);
        expect(graph.matchedEdgePairs).toBe(12);
        expect(graph.seamLinkCount).toBe(12);
        expect(graph.candidatePairCount).toBe(0);
        expect(graph.pairCheckCount).toBe(0);
        expect(Array.from(graph.adjacency.neighbors.slice(0, graph.adjacency.offsets[1])).sort()).toEqual([2, 3, 4, 5]);
    });

    test('4913 个分离 Cube 保留各自 12 条接缝，不产生跨 Cube 候选', () => {
        const surface = makeSeparatedCubes(17);
        const graph = graphService.buildSurfaceGraph(surface, 3);
        expect(graph.matchedEdgePairs).toBe(4913 * 12);
        expect(graph.seamLinkCount).toBe(graph.matchedEdgePairs);
        expect(graph.candidatePairCount).toBe(0);
        expect(graph.pairCheckCount).toBeLessThan(4913 * 800);
    });

    test('空间重叠的平行线和真实共边分别受候选、接缝预算约束', () => {
        for (const collinear of [false, true]) {
            const patches = Array.from({ length: collinear ? 549 : 708 }, (_, index) => {
                const offset = collinear ? 0 : index * 0.0001;
                return {
                    center: [0.5, 0.5 + offset, 0], normal: [0, 0, 1],
                    edges: [{ a: [0, offset, 0], b: [1, 1 + offset, 0], nodes: [] }],
                };
            });
            const surface = { nodeCount: 0, patches, bounds: { min: [0, 0, 0], max: [1, 1.1, 0] } };
            expect(() => graphService.buildSurfaceGraph(surface)).toThrow(collinear ? '几何接缝超过上限' : '平行候选配对超过上限');
        }
    });
});
