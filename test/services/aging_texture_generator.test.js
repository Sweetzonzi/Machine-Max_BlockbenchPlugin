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
