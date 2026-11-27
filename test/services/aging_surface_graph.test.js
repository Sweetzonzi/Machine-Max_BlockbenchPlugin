'use strict';

const { describe, expect, test } = require('bun:test');
const graphService = require('../../src/services/aging_surface_graph.js');

function makeFoldedSurface(gap) {
    const width = 3;
    const height = 3;
    const nodeCount = width * height * 2;
    const positions = new Float32Array(nodeCount * 3);
    const nodePatch = new Uint32Array(nodeCount);
    const nodePixelIndex = new Uint32Array(nodeCount);
    const patches = [];
    const sharedX = 1 + (gap || 0);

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
                    : [sharedX, y, x * 0.5];
                positions[nodeId * 3] = point[0];
                positions[nodeId * 3 + 1] = point[1];
                positions[nodeId * 3 + 2] = point[2];
            }
        }
        const corners = patchIndex === 0
            ? [[0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0]]
            : [[sharedX, 0, 0], [sharedX, 0, 1], [sharedX, 2, 1], [sharedX, 2, 0]];
        const sharedEdge = patchIndex === 0
            ? { a: [1, 0, 0], b: [1, 2, 0], nodes: [2, 5, 8] }
            : { a: [sharedX, 0, 0], b: [sharedX, 2, 0], nodes: [9, 12, 15] };
        patches.push({
            nodeStart,
            nodeCount: width * height,
            width,
            height,
            grid,
            center: patchIndex === 0 ? [0.5, 1, 0] : [sharedX, 1, 0.5],
            normal,
            pixelDensity: 1,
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
        bounds: { min: [0, 0, 0], max: [2, 2, 1] },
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

    test('有真实间隙的平行边不会因接近而连通', () => {
        const surface = makeFoldedSurface(0.01);
        const graph = graphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        seeds[4] = 0;
        const arrival = graphService.computeArrivalTimes(surface, graph, seeds, 10);

        expect(graph.matchedEdgePairs).toBe(0);
        expect(graph.seamLinkCount).toBe(0);
        expect(arrival[13]).toBe(Infinity);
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

    test('大量重叠边界在配对预算处明确失败而不继续占用内存', () => {
        const patches = Array.from({ length: 708 }, (_, index) => ({
            nodeStart: index,
            nodeCount: 1,
            width: 1,
            height: 1,
            grid: Int32Array.from([index]),
            center: [0, 0.5, 0],
            normal: [0, 0, 1],
            edges: [{ a: [0, 0, 0], b: [0, 1, 0], nodes: [] }],
        }));
        const surface = {
            nodeCount: patches.length,
            nodePositions: new Float32Array(patches.length * 3),
            nodePatch: Uint32Array.from(patches.map((_, index) => index)),
            patches,
            bounds: { min: [0, 0, 0], max: [0, 1, 0] },
            medianPixelDensity: 1,
        };

        expect(() => graphService.buildSurfaceGraph(surface)).toThrow('候选配对超过首版上限');
    });
});
