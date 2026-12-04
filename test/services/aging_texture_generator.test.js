'use strict';

const { describe, test, expect } = require('bun:test');
const generator = require('../../src/services/aging_texture_generator.js');
const surfaceGraphService = require('../../src/services/aging_surface_graph.js');
const { generateAgingStages } = generator;

function makeSurface(width, height, normalY) {
    const count = width * height;
    const mask = new Uint8Array(count).fill(1);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const edgeDistance = new Float32Array(count);
    const pixelDensity = new Float32Array(count).fill(1);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            positions[index * 3] = x;
            positions[index * 3 + 1] = y;
            positions[index * 3 + 2] = 0;
            normals[index * 3 + 1] = normalY === undefined ? 1 : normalY;
            edgeDistance[index] = Math.min(x, y, width - 1 - x, height - 1 - y);
        }
    }
    return {
        width,
        height,
        mask,
        positions,
        normals,
        edgeDistance,
        pixelDensity,
        medianPixelDensity: 1,
        bounds: { min: [0, 0, 0], max: [width - 1, height - 1, 1] },
    };
}

function makeNodeSurface(width, height, density = 1) {
    const count = width * height;
    const pixelStep = 1 / density;
    const grid = new Int32Array(count);
    const nodePositions = new Float32Array(count * 3);
    const nodePixelIndex = new Uint32Array(count);
    const nodePatch = new Uint32Array(count);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const edgeDistance = new Float32Array(count);
    const pixelDensity = new Float32Array(count).fill(density);
    const mask = new Uint8Array(count).fill(1);
    const edges = [[], [], [], []];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const node = y * width + x;
            grid[node] = node;
            nodePixelIndex[node] = node;
            nodePositions[node * 3] = x * pixelStep;
            nodePositions[node * 3 + 1] = y * pixelStep;
            positions[node * 3] = x * pixelStep;
            positions[node * 3 + 1] = y * pixelStep;
            normals[node * 3 + 2] = -1;
            if (x === 0) edges[0].push(node);
            if (x === width - 1) edges[1].push(node);
            if (y === 0) edges[2].push(node);
            if (y === height - 1) edges[3].push(node);
        }
    }
    const corners = [[0, 0, 0], [(width - 1) * pixelStep, 0, 0],
        [(width - 1) * pixelStep, (height - 1) * pixelStep, 0], [0, (height - 1) * pixelStep, 0]];
    const patch = {
        nodeStart: 0,
        nodeCount: count,
        width,
        height,
        grid,
        center: [(width - 1) * pixelStep / 2, (height - 1) * pixelStep / 2, 0],
        normal: [0, 0, -1],
        pixelDensity: density,
        stepU: [pixelStep, 0, 0],
        stepV: [0, pixelStep, 0],
        corners,
        edges: [
            { a: corners[0], b: corners[3], nodes: edges[0] },
            { a: corners[1], b: corners[2], nodes: edges[1] },
            { a: corners[0], b: corners[1], nodes: edges[2] },
            { a: corners[3], b: corners[2], nodes: edges[3] },
        ],
    };
    return {
        width,
        height,
        nodeCount: count,
        nodePositions,
        nodePixelIndex,
        nodePatch,
        outputWinnerNode: Int32Array.from({ length: count }, (_, i) => i),
        patches: [patch],
        mask,
        positions,
        normals,
        edgeDistance,
        pixelDensity,
        medianPixelDensity: density,
        blockSize: 16,
        bounds: { min: [0, 0, 0], max: [Math.max((width - 1) * pixelStep, 1),
            Math.max((height - 1) * pixelStep, 1), 1] },
    };
}

function makeSource(uuid, name, width, height, color) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        data[i * 4] = color[0];
        data[i * 4 + 1] = color[1];
        data[i * 4 + 2] = color[2];
        data[i * 4 + 3] = 255;
    }
    return { uuid, name, width, height, data };
}

function covered(stage) {
    let count = 0;
    for (let i = 3; i < stage.data.length; i += 4) {
        if (stage.data[i] === 255) count++;
    }
    return count;
}

describe('services/aging_texture_generator', () => {
    test('源图 Alpha 范围不修改底色，同步与异步逐像素一致', async () => {
        const surface = makeNodeSurface(4, 2);
        const source = makeSource('green', 'green.png', 4, 2, [42, 121, 66]);
        const scopeMask = new Uint8Array([1, 0, 0, 1, 0, 0, 0, 0]);
        const settings = { seed: 'mask', weatheringStrength: 1, scopeMask };
        const plain = generator.generateAgingStages([source], surface, { ...settings, scopeMask: null });
        const masked = generator.generateAgingStages([source], surface, settings);
        const asyncMasked = await generator.generateAgingStagesAsync([source], surface, settings);
        expect(masked).toEqual(asyncMasked);
        for (let index = 0; index < 8; index++) {
            const offset = index * 4;
            const pixel = masked[0].stages[15].data.slice(offset, offset + 4);
            expect(pixel).toEqual(scopeMask[index] ? plain[0].stages[15].data.slice(offset, offset + 4) : new Uint8ClampedArray(4));
        }
        expect(() => generator.generateAgingStages([source], surface, { ...settings, scopeMask: new Uint8Array(8) })).toThrow('没有可做旧的像素');
        expect(() => generator.generateAgingStages([{ ...source, width: 2, height: 4 }], surface, settings)).toThrow('尺寸不一致');
    });
    test('相同 seed 逐像素确定，多涂装共享 alpha 损伤位置但保留各自颜色', () => {
        const width = 32;
        const height = 24;
        const sourceA = makeSource('a', 'red', width, height, [42, 93, 154]);
        const sourceB = makeSource('b', 'yellow', width, height, [211, 128, 38]);
        const beforeA = sourceA.data.slice();
        const surface = makeSurface(width, height);
        const options = {
            seed: 'aligned-liveries',
            weatheringStrength: 0.72,
            paintLossSourceDensity: 0.58,
            corrosionSourceDensity: 0.64,
        };

        const first = generateAgingStages([sourceA, sourceB], surface, options);
        const second = generateAgingStages([sourceA, sourceB], surface, options);
        expect(first[0].stages).toHaveLength(16);
        expect(Array.from(first[0].stages[15].data)).toEqual(Array.from(second[0].stages[15].data));
        expect(Array.from(sourceA.data)).toEqual(Array.from(beforeA));

        for (let stageIndex = 0; stageIndex < 16; stageIndex++) {
            const alphaA = [];
            const alphaB = [];
            for (let offset = 3; offset < first[0].stages[stageIndex].data.length; offset += 4) {
                const a = first[0].stages[stageIndex].data[offset];
                const b = first[1].stages[stageIndex].data[offset];
                expect(a === 0 || a === 255).toBe(true);
                expect(b === 0 || b === 255).toBe(true);
                alphaA.push(a);
                alphaB.push(b);
            }
            expect(alphaA).toEqual(alphaB);
        }
        const hasSourceColorDifference = first[0].stages.some((stageA, stageIndex) => {
            const stageB = first[1].stages[stageIndex].data;
            for (let offset = 0; offset < stageA.data.length; offset += 4) {
                if (stageA.data[offset + 3] !== 255) continue;
                if (stageA.data[offset] !== stageB[offset]
                    || stageA.data[offset + 1] !== stageB[offset + 1]
                    || stageA.data[offset + 2] !== stageB[offset + 2]) return true;
            }
            return false;
        });
        expect(hasSourceColorDifference).toBe(true);
    });

    test('累计阶段覆盖只增不减，透明源像素与非表面像素始终透明', () => {
        const width = 24;
        const height = 16;
        const source = makeSource('source', 'body', width, height, [45, 90, 140]);
        source.data[3] = 0;
        const surface = makeSurface(width, height);
        surface.mask[5] = 0;
        const result = generateAgingStages([source], surface, {
            seed: 'monotonic',
            weatheringStrength: 0.5,
            paintLossSourceDensity: 0.5,
            corrosionSourceDensity: 0.5,
        })[0];

        let previousCoverage = 0;
        result.stages.forEach((stage) => {
            const currentCoverage = covered(stage);
            expect(currentCoverage).toBeGreaterThanOrEqual(previousCoverage);
            expect(stage.data[3]).toBe(0);
            expect(stage.data[5 * 4 + 3]).toBe(0);
            previousCoverage = currentCoverage;
        });
        expect(previousCoverage).toBeGreaterThan(0);
    });

    test('锈蚀会随阶段新增独立锈点并沿表面扩张', () => {
        const width = 96;
        const height = 96;
        const source = makeSource('source', 'node surface', width, height, [80, 104, 132]);
        const result = generateAgingStages([source], makeNodeSurface(width, height), {
            seed: 'geodesic-growth',
            weatheringStrength: 0,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 1,
        })[0];
        const coverage = result.stages.map(covered);

        expect(coverage[15]).toBeGreaterThan(coverage[7]);
        expect(coverage[15]).toBeGreaterThan(0);
        for (let stage = 1; stage < coverage.length; stage++) {
            expect(coverage[stage]).toBeGreaterThanOrEqual(coverage[stage - 1]);
        }
    });

    test('锈点按自身出现时间成熟，晚到的邻近锈点保持浅色', () => {
        const source = makeSource('source', 'rust color progression', 2, 1, [200, 200, 200]);
        const surface = makeSurface(2, 1);
        const fields = {
            weather: new Float32Array(2),
            chips: new Float32Array(2).fill(0.5),
            corrosion: new Float32Array(2).fill(0.5),
            detail: new Float32Array(2).fill(0.5),
            texelGrain: new Float32Array(2).fill(0.5),
            edge: new Float32Array(2),
            up: new Float32Array(2),
        };
        const settings = {
            weatheringStrength: 0,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 1,
            rustMaturationSpeed: 1,
        };
        const damage = {
            paintLossArrival: new Float32Array([Infinity, Infinity]),
            corrosionArrival: new Float32Array([0, 0.2]),
        };
        const stage1 = generator._internals.generateStage(source.data, surface, fields, settings, 1, damage).data;
        const stage4 = generator._internals.generateStage(source.data, surface, fields, settings, 4, damage).data;
        const stage8 = generator._internals.generateStage(source.data, surface, fields, settings, 8, damage).data;
        const stage1EarlyLuminance = stage1[0] * 0.2126 + stage1[1] * 0.7152 + stage1[2] * 0.0722;
        const stage4EarlyLuminance = stage4[0] * 0.2126 + stage4[1] * 0.7152 + stage4[2] * 0.0722;
        const stage4LateLuminance = stage4[4] * 0.2126 + stage4[5] * 0.7152 + stage4[6] * 0.0722;

        expect(stage1[3]).toBe(255);
        expect(stage1[7]).toBe(0);
        expect(stage4[3]).toBe(255);
        expect(stage4[7]).toBe(255);
        expect(stage1EarlyLuminance).toBeGreaterThan(stage4EarlyLuminance);
        expect(stage4LateLuminance).toBeGreaterThan(stage4EarlyLuminance);
        expect(Array.from(stage8.slice(0, 3))).toEqual(Array.from(stage4.slice(0, 3)));
        expect(generator._internals.rustAppearance(1, 0.5, 1).amount)
            .toBeGreaterThan(generator._internals.rustAppearance(0, 0.5, 1).amount);
    });

    test('三项拉满时最严重阶段覆盖连续表面，16x 与 32x 密度保持相近', () => {
        const lowWidth = 48;
        const lowHeight = 48;
        const highWidth = 96;
        const highHeight = 96;
        const lowSource = makeSource('low', '16x', lowWidth, lowHeight, [80, 104, 132]);
        const highSource = makeSource('high', '32x', highWidth, highHeight, [80, 104, 132]);
        const options = {
            seed: 'maximum-severity-coverage',
            weatheringStrength: 1,
            paintLossSourceDensity: 1,
            corrosionSourceDensity: 1,
        };
        const lowResult = generateAgingStages([lowSource], makeNodeSurface(lowWidth, lowHeight, 1), options)[0];
        const highResult = generateAgingStages([highSource], makeNodeSurface(highWidth, highHeight, 2), options)[0];
        const lowCoverage = covered(lowResult.stages[15]) / (lowWidth * lowHeight);
        const highCoverage = covered(highResult.stages[15]) / (highWidth * highHeight);

        expect(lowCoverage).toBeGreaterThan(0.99);
        expect(highCoverage).toBeGreaterThan(0.99);
        expect(Math.abs(lowCoverage - highCoverage)).toBeLessThan(0.02);
        expect(generator._internals.spreadRateFor('corrosion'))
            .toBeCloseTo(11, 7);
        expect(generator._internals.spreadRateFor('paintLoss'))
            .toBeCloseTo(13, 7);
        expect(generator._internals.spreadRateFor('corrosion', 2))
            .toBeCloseTo(22, 7);
    });

    test('锈蚀允许在开启掉漆时独立成核，且成核时刻有先后', () => {
        const count = 5;
        const fields = {
            corrosion: new Float32Array(count).fill(0.5),
            chips: new Float32Array(count).fill(0.5),
            edge: new Float32Array(count),
            texelGrain: new Float32Array(count).fill(0.5),
            corrosionClock: Float32Array.from([0.99999, 0.9999, 0.9998, 0.9997, 0.9996]),
            areaRatio: new Float32Array(count).fill(1),
        };
        const noChipArrival = new Float32Array(count).fill(Infinity);
        const seeds = generator._internals.makeCorrosionSeeds(fields, noChipArrival, 1, 1);
        const finiteSeeds = Array.from(seeds).filter((time) => time >= 0);

        expect(finiteSeeds.length).toBeGreaterThan(1);
        expect(new Set(finiteSeeds).size).toBeGreaterThan(1);
        expect(finiteSeeds.every((time) => time >= 0 && time <= 1)).toBe(true);
    });

    test('相同随机选择值下高风险边沿更容易入选独立锈点', () => {
        const fields = {
            corrosion: new Float32Array([0.5, 0.5]),
            chips: new Float32Array([0.5, 0.5]),
            edge: new Float32Array([0, 1]),
            texelGrain: new Float32Array([0.5, 0.5]),
            corrosionClock: new Float32Array([0.99, 0.99]),
            corrosionSource: new Float32Array([0.25, 0.25]),
            areaRatio: new Float32Array([1, 1]),
        };
        const noChipArrival = new Float32Array([Infinity, Infinity]);
        const seeds = generator._internals.makeCorrosionSeeds(fields, noChipArrival, 0, 1);

        expect(seeds[0]).toBe(-1);
        expect(seeds[1]).toBeGreaterThanOrEqual(0);
    });

    test('成核按表面面积归一化，32x 密度降低单 texel 成核概率', () => {
        const lowDensity = makeNodeSurface(16, 16, 1);
        const highDensity = makeNodeSurface(32, 32, 2);
        const lowFields = generator._internals.buildFields(lowDensity, 'area-normalized');
        const highFields = generator._internals.buildFields(highDensity, 'area-normalized');
        const commonFields = {
            corrosion: new Float32Array([0.5]),
            chips: new Float32Array([0.5]),
            edge: new Float32Array([0]),
            texelGrain: new Float32Array([0.5]),
            corrosionClock: new Float32Array([lowFields.corrosionClock[17]]),
        };
        const lowSeeds = generator._internals.makeCorrosionSeeds(
            { ...commonFields, areaRatio: new Float32Array([lowFields.areaRatio[17]]) },
            new Float32Array([Infinity]), 0, 1,
        );
        const highSeeds = generator._internals.makeCorrosionSeeds(
            { ...commonFields, areaRatio: new Float32Array([highFields.areaRatio[66]]) },
            new Float32Array([Infinity]), 0, 1,
        );

        expect(lowFields.areaRatio[0]).toBeCloseTo(1, 5);
        expect(highFields.areaRatio[0]).toBeCloseTo(0.25, 5);
        expect(lowFields.corrosionClock[17]).toBe(highFields.corrosionClock[66]);
        const lowTime = lowSeeds[0] < 0 ? Infinity : lowSeeds[0];
        const highTime = highSeeds[0] < 0 ? Infinity : highSeeds[0];
        expect(highTime).toBeGreaterThanOrEqual(lowTime);
    });

    test('同 seed 下提高锈蚀源点密度只会增加阶段末覆盖', () => {
        const width = 96;
        const height = 96;
        const source = makeSource('source', 'strength response', width, height, [80, 104, 132]);
        const surface = makeNodeSurface(width, height);
        const coverage = [0.5, 0.75, 1].map((corrosionSourceDensity) => {
            const result = generateAgingStages([source], surface, {
                seed: 'strength-response',
                weatheringStrength: 0,
                paintLossSourceDensity: 0,
                corrosionSourceDensity,
            })[0];
            return covered(result.stages[15]);
        });

        expect(coverage[1]).toBeGreaterThanOrEqual(coverage[0]);
        expect(coverage[2]).toBeGreaterThanOrEqual(coverage[1]);
    });

    test('源点密度只嵌套增加源点，不改变已有源点的出现时刻', () => {
        const count = 1000;
        const fields = {
            chips: new Float32Array(count).fill(0.5),
            texelGrain: new Float32Array(count).fill(0.5),
            edge: new Float32Array(count),
            chipClock: Float32Array.from({ length: count }, (_, index) => (index + 1) / (count + 1)),
            chipSource: Float32Array.from({ length: count }, (_, index) => (index + 0.5) / count),
            areaRatio: new Float32Array(count).fill(1),
        };
        const lowDensity = generator._internals.makePaintLossSeeds(fields, 0.4);
        const highDensity = generator._internals.makePaintLossSeeds(fields, 0.8);
        const lowSeeds = Array.from(lowDensity).filter((time) => time >= 0);
        const highSeeds = Array.from(highDensity).filter((time) => time >= 0);
        const corrosionFields = {
            corrosion: new Float32Array(count).fill(0.5),
            chips: new Float32Array(count).fill(0.5),
            edge: new Float32Array(count),
            texelGrain: new Float32Array(count).fill(0.5),
            corrosionClock: Float32Array.from({ length: count }, (_, index) => (index + 1) / (count + 1)),
            corrosionSource: Float32Array.from({ length: count }, (_, index) => (index + 0.5) / count),
            areaRatio: new Float32Array(count).fill(1),
        };
        const noChips = new Float32Array(count).fill(Infinity);
        const lowRustDensity = generator._internals.makeCorrosionSeeds(corrosionFields, noChips, false, 0.4);
        const highRustDensity = generator._internals.makeCorrosionSeeds(corrosionFields, noChips, false, 0.8);
        const lowRustSeeds = Array.from(lowRustDensity).filter((time) => time >= 0);
        const highRustSeeds = Array.from(highRustDensity).filter((time) => time >= 0);

        expect(lowSeeds.length).toBeGreaterThan(0);
        expect(highSeeds.length).toBeGreaterThan(lowSeeds.length);
        expect(lowRustSeeds.length).toBeGreaterThan(0);
        expect(highRustSeeds.length).toBeGreaterThan(lowRustSeeds.length);
        lowDensity.forEach((time, index) => {
            if (time >= 0) expect(highDensity[index]).toBe(time);
        });
        lowRustDensity.forEach((time, index) => {
            if (time >= 0) expect(highRustDensity[index]).toBe(time);
        });
    });

    test('扩散速度直接改变前沿覆盖范围，锈蚀成熟速度不改变覆盖范围', () => {
        const width = 64;
        const height = 64;
        const source = makeSource('source', 'development speed', width, height, [80, 104, 132]);
        const surface = makeNodeSurface(width, height);
        const run = (diffusionSpeed) => generateAgingStages([source], surface, {
            seed: 'development-speed',
            weatheringStrength: 0,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 1,
            diffusionSpeed,
            rustMaturationSpeed: 1,
        })[0];
        const slow = run(0.25);
        const normal = run(1);
        const fast = run(2);

        expect(covered(fast.stages[7])).toBeGreaterThan(covered(normal.stages[7]));
        expect(covered(normal.stages[7])).toBeGreaterThan(covered(slow.stages[7]));

        const weatherOnly = (diffusionSpeed, rustMaturationSpeed) => generateAgingStages([source], surface, {
            seed: 'speed-does-not-change-weathering',
            weatheringStrength: 0.6,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 0,
            diffusionSpeed,
            rustMaturationSpeed,
        })[0];
        expect(weatherOnly(0.25, 0.25).stages[7].data)
            .toEqual(weatherOnly(2, 2).stages[7].data);

        const graphSurface = makeNodeSurface(64, 64);
        const graph = surfaceGraphService.buildSurfaceGraph(graphSurface);
        const seeds = new Float32Array(graphSurface.nodeCount).fill(-1);
        seeds[32 * 64 + 32] = 0;
        const traversable = new Uint8Array(graphSurface.nodeCount).fill(1);
        const slowArrival = surfaceGraphService.computeArrivalTimes(graphSurface, graph, seeds,
            generator._internals.spreadRateFor('corrosion', 0.25), traversable, 1);
        const fastArrival = surfaceGraphService.computeArrivalTimes(graphSurface, graph, seeds,
            generator._internals.spreadRateFor('corrosion', 2), traversable, 1);
        expect(Array.from(fastArrival).filter(Number.isFinite).length)
            .toBeGreaterThan(Array.from(slowArrival).filter(Number.isFinite).length);
    });

    test('16x 基准贴图下最早锈点满速可沿表面扩散 22 texel', () => {
        const surface = makeNodeSurface(64, 64, 1);
        const graph = surfaceGraphService.buildSurfaceGraph(surface);
        const seeds = new Float32Array(surface.nodeCount).fill(-1);
        const centerX = 32;
        const centerY = 32;
        seeds[centerY * 64 + centerX] = 0;
        const traversable = new Uint8Array(surface.nodeCount).fill(1);
        const arrivals = surfaceGraphService.computeArrivalTimes(surface, graph, seeds,
            generator._internals.spreadRateFor('corrosion', 2, surface), traversable, 1);

        expect(arrivals[centerY * 64 + centerX + 21]).toBeCloseTo(21 / 22, 5);
        expect(arrivals[centerY * 64 + centerX + 22]).toBeCloseTo(1, 5);
        expect(arrivals[centerY * 64 + centerX + 23]).toBe(Infinity);
    });

    test('锈蚀成熟速度只改变已到达锈点的颜色，不改变其覆盖判定', () => {
        const source = makeSource('source', 'maturation speed', 1, 1, [80, 104, 132]);
        const surface = makeSurface(1, 1);
        const fields = {
            weather: new Float32Array([0]),
            chips: new Float32Array([0.5]),
            corrosion: new Float32Array([0.5]),
            detail: new Float32Array([0.5]),
            texelGrain: new Float32Array([0.5]),
            edge: new Float32Array([0]),
            up: new Float32Array([0]),
        };
        const damage = {
            paintLossArrival: new Float32Array([Infinity]),
            corrosionArrival: new Float32Array([0]),
        };
        const makeSettings = (rustMaturationSpeed) => ({
            weatheringStrength: 0,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 1,
            diffusionSpeed: 1,
            rustMaturationSpeed,
        });
        const slow = generator._internals.generateStage(source.data, surface, fields,
            makeSettings(0.25), 2, damage).data;
        const fast = generator._internals.generateStage(source.data, surface, fields,
            makeSettings(2), 2, damage).data;

        expect(slow[3]).toBe(255);
        expect(fast[3]).toBe(255);
        expect(fast[0]).toBeLessThan(slow[0]);
        expect(fast[1]).toBeLessThan(slow[1]);
        expect(fast[2]).toBeLessThan(slow[2]);
    });

    test('已出现的掉漆与锈斑外观不随源点密度重新调色', () => {
        const source = makeSource('source', 'fixed appearance', 1, 1, [60, 80, 100]);
        const surface = makeSurface(1, 1);
        const fields = {
            weather: new Float32Array([0]),
            chips: new Float32Array([0.5]),
            corrosion: new Float32Array([0.5]),
            detail: new Float32Array([0.5]),
            texelGrain: new Float32Array([0.5]),
            edge: new Float32Array([0]),
            up: new Float32Array([0]),
        };
        const damage = {
            paintLossArrival: new Float32Array([0]),
            corrosionArrival: new Float32Array([0]),
        };
        const makeSettings = (density) => ({
            weatheringStrength: 0,
            paintLossSourceDensity: density,
            corrosionSourceDensity: density,
            diffusionSpeed: 1,
            rustMaturationSpeed: 1,
        });
        const sparse = generator._internals.generateStage(source.data, surface, fields,
            makeSettings(0.2), 8, damage).data;
        const dense = generator._internals.generateStage(source.data, surface, fields,
            makeSettings(1), 8, damage).data;

        expect(dense).toEqual(sparse);
    });

    test('异步表面求解与同步结果逐像素一致', async () => {
        const width = 16;
        const height = 16;
        const surface = makeNodeSurface(width, height);
        const source = makeSource('source', 'node surface', width, height, [80, 104, 132]);
        const options = {
            seed: 'async-geodesic-growth',
            weatheringStrength: 0.2,
            paintLossSourceDensity: 0.7,
            corrosionSourceDensity: 0.6,
            diffusionSpeed: 0.75,
            rustMaturationSpeed: 1.25,
        };
        const sync = generateAgingStages([source], surface, options)[0];
        const asyncResults = await generator.generateAgingStagesAsync([source], surface, options);

        expect(asyncResults[0].stages[15].data).toEqual(sync.stages[15].data);
        expect(asyncResults[0].stages[7].data).toEqual(sync.stages[7].data);
    });

    test('替换涂装 alpha 差异会计数告警并始终尊重各自透明像素', () => {
        const width = 16;
        const height = 16;
        const surface = makeNodeSurface(width, height);
        const reference = makeSource('reference', 'reference', width, height, [80, 104, 132]);
        const replacement = makeSource('replacement', 'replacement', width, height, [180, 90, 30]);
        reference.data[3] = 0;
        replacement.data[7] = 0;
        const result = generateAgingStages([reference, replacement], surface, {
            seed: 'alpha-variant-warning',
            weatheringStrength: 0,
            paintLossSourceDensity: 0.7,
            corrosionSourceDensity: 0.6,
        });

        expect(result[1].alphaMismatchPixels).toBe(2);
        expect(result[1].stages[15].data[3]).toBe(0);
        expect(result[1].stages[15].data[7]).toBe(0);
    });

    test('weather-only 模式不构建图扩散，且异步大批次支持取消', async () => {
        const width = 8;
        const height = 8;
        const surface = makeNodeSurface(width, height);
        surface.patches[0].edges = null;
        const source = makeSource('source', 'body', width, height, [80, 104, 132]);
        const weatherOnly = await generator.generateAgingStagesAsync([source], surface, {
            seed: 'weather-only',
            weatheringStrength: 0.5,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 0,
        });
        expect(weatherOnly[0].stages).toHaveLength(16);
        await expect(generator.generateAgingStagesAsync([source], surface, {
            seed: 'cancelled',
            weatheringStrength: 0.5,
            shouldCancel: () => true,
        })).rejects.toThrow('已取消');
    });

    test('单个平面内部按贴图 texel 生成不同损伤，不退化为整面开关', () => {
        const width = 32;
        const height = 32;
        const source = makeSource('source', 'single-face', width, height, [54, 82, 119]);
        const result = generateAgingStages([source], makeSurface(width, height), {
            seed: 'texel-grain',
            weatheringStrength: 0,
            paintLossSourceDensity: 0.8,
            corrosionSourceDensity: 0,
        })[0].stages[15];

        let coveredPixels = 0;
        let horizontalTransitions = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const index = y * width + x;
                const covered = result.data[index * 4 + 3] === 255;
                if (covered) coveredPixels++;
                if (x > 0 && covered !== (result.data[(index - 1) * 4 + 3] === 255)) {
                    horizontalTransitions++;
                }
            }
        }

        expect(coveredPixels).toBeGreaterThan(0);
        expect(coveredPixels).toBeLessThan(width * height);
        expect(horizontalTransitions).toBeGreaterThan(width * 2);
    });

    test('噪声尺度随代表像素密度调整，棱边宽度按本面密度换算', () => {
        const surface = makeSurface(32, 32);
        surface.edgeDistance[1] = 1;
        const lowDensity = generator._internals.buildFields(surface, 'density-scale');

        surface.medianPixelDensity = 2;
        surface.pixelDensity.fill(2);
        const highDensity = generator._internals.buildFields(surface, 'density-scale');

        expect(Array.from(highDensity.chips)).not.toEqual(Array.from(lowDensity.chips));
        expect(highDensity.edge[1]).toBeLessThan(lowDensity.edge[1]);
        expect(generator._internals.pixelWavelengthFrequencies(160, [80, 32, 12]))
            .toEqual([2, 5, 160 / 12]);
    });

    test('所有强度为零时拒绝生成，且拒绝尺寸不匹配', () => {
        const source = makeSource('source', 'body', 4, 4, [20, 30, 40]);
        expect(() => generateAgingStages([source], makeSurface(4, 4), {
            weatheringStrength: 0,
            paintLossSourceDensity: 0,
            corrosionSourceDensity: 0,
        })).toThrow('至少将一项做旧强度设为大于 0');
        expect(() => generateAgingStages([source], makeSurface(2, 2), {
            weatheringStrength: 1,
        })).toThrow('尺寸与表面采样尺寸不一致');
    });

    test('拒绝半透明源像素，避免损伤后被错误烘焙成不透明像素', () => {
        const source = makeSource('source', 'glass', 2, 2, [20, 30, 40]);
        source.data[3] = 128;
        expect(() => generateAgingStages([source], makeSurface(2, 2), {
            seed: 'alpha',
            weatheringStrength: 0.5,
        })).toThrow('只支持二值 alpha');
    });
});
