'use strict';

const { describe, test, expect } = require('bun:test');
const generator = require('../../src/services/aging_texture_generator.js');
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

function makeNodeSurface(width, height, density = 16) {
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
            paintLossStrength: 0.58,
            corrosionStrength: 0.64,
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
        const finalA = first[0].stages[15].data;
        const finalB = first[1].stages[15].data;
        expect(Array.from(finalA.slice(0, 3))).not.toEqual(Array.from(finalB.slice(0, 3)));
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
            paintLossStrength: 0.5,
            corrosionStrength: 0.5,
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
            paintLossStrength: 0,
            corrosionStrength: 1,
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
        const settings = { weatheringStrength: 0, paintLossStrength: 0, corrosionStrength: 1 };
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
            paintLossStrength: 1,
            corrosionStrength: 1,
        };
        const lowResult = generateAgingStages([lowSource], makeNodeSurface(lowWidth, lowHeight, 16), options)[0];
        const highResult = generateAgingStages([highSource], makeNodeSurface(highWidth, highHeight, 32), options)[0];
        const lowCoverage = covered(lowResult.stages[15]) / (lowWidth * lowHeight);
        const highCoverage = covered(highResult.stages[15]) / (highWidth * highHeight);

        expect(lowCoverage).toBeGreaterThan(0.99);
        expect(highCoverage).toBeGreaterThan(0.99);
        expect(Math.abs(lowCoverage - highCoverage)).toBeLessThan(0.02);
        expect(generator._internals.spreadDistanceFor(1, 'corrosion'))
            .toBeCloseTo(11 / 16, 7);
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

    test('相同随机时钟下高风险边沿比平面更早出现独立锈点', () => {
        const fields = {
            corrosion: new Float32Array([0.5, 0.5]),
            chips: new Float32Array([0.5, 0.5]),
            edge: new Float32Array([0, 1]),
            texelGrain: new Float32Array([0.5, 0.5]),
            corrosionClock: new Float32Array([0.99, 0.99]),
            areaRatio: new Float32Array([1, 1]),
        };
        const noChipArrival = new Float32Array([Infinity, Infinity]);
        const seeds = generator._internals.makeCorrosionSeeds(fields, noChipArrival, 0, 1);

        expect(seeds[0]).toBeGreaterThanOrEqual(0);
        expect(seeds[1]).toBeGreaterThanOrEqual(0);
        expect(seeds[1]).toBeLessThan(seeds[0]);
    });

    test('成核按表面面积归一化，32x 密度降低单 texel 成核概率', () => {
        const lowDensity = makeNodeSurface(16, 16, 16);
        const highDensity = makeNodeSurface(32, 32, 32);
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

    test('同 seed 下更高锈蚀强度不会降低阶段末覆盖', () => {
        const width = 96;
        const height = 96;
        const source = makeSource('source', 'strength response', width, height, [80, 104, 132]);
        const surface = makeNodeSurface(width, height);
        const coverage = [0.5, 0.75, 1].map((corrosionStrength) => {
            const result = generateAgingStages([source], surface, {
                seed: 'strength-response',
                weatheringStrength: 0,
                paintLossStrength: 0,
                corrosionStrength,
            })[0];
            return covered(result.stages[15]);
        });

        expect(coverage[1]).toBeGreaterThanOrEqual(coverage[0]);
        expect(coverage[2]).toBeGreaterThanOrEqual(coverage[1]);
    });

    test('异步表面求解与同步结果逐像素一致', async () => {
        const width = 16;
        const height = 16;
        const surface = makeNodeSurface(width, height);
        const source = makeSource('source', 'node surface', width, height, [80, 104, 132]);
        const options = {
            seed: 'async-geodesic-growth',
            weatheringStrength: 0.2,
            paintLossStrength: 0.7,
            corrosionStrength: 0.6,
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
            paintLossStrength: 0.7,
            corrosionStrength: 0.6,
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
            paintLossStrength: 0,
            corrosionStrength: 0,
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
            paintLossStrength: 0.62,
            corrosionStrength: 0,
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
            paintLossStrength: 0,
            corrosionStrength: 0,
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
