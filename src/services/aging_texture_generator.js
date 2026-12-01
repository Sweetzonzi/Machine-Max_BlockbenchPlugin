'use strict';

var surfaceGraphService = require('./aging_surface_graph.js');
var STAGE_COUNT = 16;
var REFERENCE_TEXELS_PER_BLOCK = 16;
var REFERENCE_HASH_SUBDIVISIONS_PER_MODEL_UNIT = 16;
var DEFAULT_BLOCK_SIZE = 16;
var RUST_ONSET = 0;
var RUST_MATURATION_DURATION = 3 / STAGE_COUNT;
var PAINT_NUCLEATION_HAZARD = 0.3;
var CORROSION_NUCLEATION_HAZARD = 0.28;
var CORROSION_EDGE_SCORE_WEIGHT = 0.18;
var CORROSION_EDGE_SUSCEPTIBILITY_WEIGHT = 0.35;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, value) {
    var t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

function hashSeed(seed) {
    var text = String(seed == null ? '0' : seed);
    var hash = 2166136261;
    for (var i = 0; i < text.length; i++) {
        hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    }
    return hash >>> 0;
}

function latticeValue(seed, x, y, z, salt) {
    var value = seed ^ Math.imul(x | 0, 374761393)
        ^ Math.imul(y | 0, 668265263)
        ^ Math.imul(z | 0, 2147483647)
        ^ Math.imul(salt | 0, 1274126177);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    value = Math.imul(value ^ (value >>> 16), 2246822519);
    return (value >>> 0) / 4294967295;
}

function valueNoise3(x, y, z, seed, salt) {
    var x0 = Math.floor(x);
    var y0 = Math.floor(y);
    var z0 = Math.floor(z);
    var tx = x - x0;
    var ty = y - y0;
    var tz = z - z0;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    tz = tz * tz * (3 - 2 * tz);

    var c000 = latticeValue(seed, x0, y0, z0, salt);
    var c100 = latticeValue(seed, x0 + 1, y0, z0, salt);
    var c010 = latticeValue(seed, x0, y0 + 1, z0, salt);
    var c110 = latticeValue(seed, x0 + 1, y0 + 1, z0, salt);
    var c001 = latticeValue(seed, x0, y0, z0 + 1, salt);
    var c101 = latticeValue(seed, x0 + 1, y0, z0 + 1, salt);
    var c011 = latticeValue(seed, x0, y0 + 1, z0 + 1, salt);
    var c111 = latticeValue(seed, x0 + 1, y0 + 1, z0 + 1, salt);

    var x00 = c000 + (c100 - c000) * tx;
    var x10 = c010 + (c110 - c010) * tx;
    var x01 = c001 + (c101 - c001) * tx;
    var x11 = c011 + (c111 - c011) * tx;
    var y0Value = x00 + (x10 - x00) * ty;
    var y1Value = x01 + (x11 - x01) * ty;
    return y0Value + (y1Value - y0Value) * tz;
}

function fractalNoise(x, y, z, seed, salt, frequencies) {
    var total = 0;
    var weight = 0;
    for (var i = 0; i < frequencies.length; i++) {
        var amplitude = 1 / (i + 1);
        var frequency = frequencies[i];
        total += valueNoise3(x * frequency, y * frequency, z * frequency, seed, salt + i) * amplitude;
        weight += amplitude;
    }
    return total / weight;
}

function pixelWavelengthFrequencies(modelPixelScale, wavelengths) {
    return wavelengths.map(function (wavelength) { return modelPixelScale / wavelength; });
}

function normalizedStrength(value) {
    var number = Number(value);
    if (!isFinite(number)) return 0;
    return clamp(number, 0, 1);
}

function normalizedSpeed(value) {
    var number = Number(value);
    if (!isFinite(number)) return 1;
    return clamp(number, 0.25, 2);
}

function referenceTexelModelSize(surface) {
    var blockSize = Number(surface && surface.blockSize);
    if (!isFinite(blockSize) || blockSize <= 0) blockSize = DEFAULT_BLOCK_SIZE;
    return blockSize / REFERENCE_TEXELS_PER_BLOCK;
}

function createFieldState(surface, seed) {
    var hasNodes = !!(surface.nodeCount && surface.nodePixelIndex && surface.patches);
    var count = hasNodes ? surface.nodeCount : surface.mask.length;
    var fields = {
        weather: new Float32Array(count),
        chips: new Float32Array(count),
        corrosion: new Float32Array(count),
        detail: new Float32Array(count),
        texelGrain: new Float32Array(count),
        edge: new Float32Array(count),
        up: new Float32Array(count),
        areaRatio: new Float32Array(count),
        chipClock: new Float32Array(count),
        chipSource: new Float32Array(count),
        corrosionClock: new Float32Array(count),
        corrosionSource: new Float32Array(count),
    };
    var seedValue = hashSeed(seed);
    var min = surface.bounds.min;
    var max = surface.bounds.max;
    var size = [
        Math.max(max[0] - min[0], 1),
        Math.max(max[1] - min[1], 1),
        Math.max(max[2] - min[2], 1),
    ];
    var modelScale = Math.max(size[0], size[1], size[2], 1);
    var medianPixelDensity = Number(surface.medianPixelDensity);
    if (!isFinite(medianPixelDensity) || medianPixelDensity <= 0) medianPixelDensity = 1;
    var modelPixelScale = modelScale * medianPixelDensity;
    var textureWidth = Number(surface.width) || count;
    return {
        hasNodes: hasNodes,
        count: count,
        fields: fields,
        seedValue: seedValue,
        min: min,
        modelScale: modelScale,
        medianPixelDensity: medianPixelDensity,
        textureWidth: textureWidth,
        weatherFrequencies: pixelWavelengthFrequencies(modelPixelScale, [80, 32, 12]),
        chipFrequencies: pixelWavelengthFrequencies(modelPixelScale, [32, 12, 5]),
        corrosionFrequencies: pixelWavelengthFrequencies(modelPixelScale, [96, 32, 12]),
    };
}

function fillFieldAt(surface, state, graph, index) {
    var fields = state.fields;
    var samplePixel = state.hasNodes ? surface.nodePixelIndex[index] : index;
    if (!surface.mask[samplePixel]) return;
    var offset = index * 3;
    var samplePatch = state.hasNodes ? surface.patches[surface.nodePatch[index]] : null;
    var samplePosition = state.hasNodes ? surfaceGraphService.nodePosition(surface, index) : [
        surface.positions[offset], surface.positions[offset + 1], surface.positions[offset + 2],
    ];
    var x = (samplePosition[0] - state.min[0]) / state.modelScale;
    var y = (samplePosition[1] - state.min[1]) / state.modelScale;
    var z = (samplePosition[2] - state.min[2]) / state.modelScale;
    var seed = state.seedValue;

    fields.weather[index] = fractalNoise(x, y, z, seed, 11, state.weatherFrequencies);
    fields.chips[index] = fractalNoise(x, y, z, seed, 31, state.chipFrequencies);
    fields.corrosion[index] = fractalNoise(x, y, z, seed, 53, state.corrosionFrequencies);
    var texelX = samplePixel % state.textureWidth;
    var texelY = Math.floor(samplePixel / state.textureWidth);
    fields.texelGrain[index] = latticeValue(seed, texelX, texelY, 0, 89);
    fields.detail[index] = valueNoise3(x * 47, y * 47, z * 47, seed, 71) * 0.7
        + fields.texelGrain[index] * 0.3;
    var localPixelDensity = state.hasNodes
        ? Number(samplePatch.pixelDensity)
        : (surface.pixelDensity ? Number(surface.pixelDensity[samplePixel]) : state.medianPixelDensity);
    if (!isFinite(localPixelDensity) || localPixelDensity <= 0) localPixelDensity = state.medianPixelDensity;
    var nodeArea = 1 / (localPixelDensity * localPixelDensity);
    if (samplePatch && samplePatch.stepU && samplePatch.stepV) {
        var stepU = samplePatch.stepU;
        var stepV = samplePatch.stepV;
        var crossX = stepU[1] * stepV[2] - stepU[2] * stepV[1];
        var crossY = stepU[2] * stepV[0] - stepU[0] * stepV[2];
        var crossZ = stepU[0] * stepV[1] - stepU[1] * stepV[0];
        var geometricArea = Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
        if (isFinite(geometricArea) && geometricArea > 0) nodeArea = geometricArea;
    }
    var referenceTexelSize = referenceTexelModelSize(surface);
    fields.areaRatio[index] = nodeArea / (referenceTexelSize * referenceTexelSize);
    var nodeNormal = samplePatch ? samplePatch.normal : [
        surface.normals[offset], surface.normals[offset + 1], surface.normals[offset + 2],
    ];
    var normalKey = Math.round((nodeNormal[0] + 1) * 2) * 25
        + Math.round((nodeNormal[1] + 1) * 2) * 5
        + Math.round((nodeNormal[2] + 1) * 2);
    var clockX = Math.round(samplePosition[0] * REFERENCE_HASH_SUBDIVISIONS_PER_MODEL_UNIT);
    var clockY = Math.round(samplePosition[1] * REFERENCE_HASH_SUBDIVISIONS_PER_MODEL_UNIT);
    var clockZ = Math.round(samplePosition[2] * REFERENCE_HASH_SUBDIVISIONS_PER_MODEL_UNIT);
    fields.chipClock[index] = clamp(latticeValue(seed, clockX, clockY, clockZ, 101 + normalKey), 1e-7, 1 - 1e-7);
    fields.chipSource[index] = latticeValue(seed, clockX, clockY, clockZ, 151 + normalKey);
    fields.corrosionClock[index] = clamp(latticeValue(seed, clockX, clockY, clockZ, 211 + normalKey), 1e-7, 1 - 1e-7);
    fields.corrosionSource[index] = latticeValue(seed, clockX, clockY, clockZ, 251 + normalKey);
    fields.edge[index] = state.hasNodes
        ? (graph ? graph.edgeRisk[index] : 0)
        : clamp(1 - surface.edgeDistance[samplePixel] * localPixelDensity / 3.5, 0, 1);
    fields.up[index] = state.hasNodes
        ? clamp(samplePatch.normal[1], -1, 1)
        : clamp(surface.normals[offset + 1], -1, 1);
}

function buildFields(surface, seed, graph) {
    var state = createFieldState(surface, seed);
    for (var index = 0; index < state.count; index++) fillFieldAt(surface, state, graph, index);
    return state.fields;
}

async function buildFieldsAsync(surface, seed, graph, shouldCancel, onProgress) {
    var state = createFieldState(surface, seed);
    var batchSize = 4096;
    for (var start = 0; start < state.count; start += batchSize) {
        if (shouldCancel && shouldCancel()) throw new Error('做旧贴图生成已取消');
        var end = Math.min(state.count, start + batchSize);
        for (var index = start; index < end; index++) fillFieldAt(surface, state, graph, index);
        if (typeof onProgress === 'function') onProgress(end / Math.max(state.count, 1), '采样表面噪声');
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
    return state.fields;
}

function spreadRateFor(effect, diffusionSpeed, surface) {
    var referencePixels = effect === 'paintLoss' ? 13 : 11;
    return referencePixels * referenceTexelModelSize(surface) * normalizedSpeed(diffusionSpeed);
}

function ridgeBandWidthFor(surface, settings) {
    return settings.paintLossSourceDensity > 0 ? 3 * referenceTexelModelSize(surface) : 0;
}

function makeTraversable(surface, referencePixels) {
    var hasNodes = !!(surface.nodeCount && surface.nodePixelIndex && surface.patches);
    var count = hasNodes ? surface.nodeCount : surface.mask.length;
    var traversable = new Uint8Array(count);
    for (var node = 0; node < count; node++) {
        var pixelIndex = hasNodes ? surface.nodePixelIndex[node] : node;
        var pixelOffset = pixelIndex * 4;
        traversable[node] = surface.mask[pixelIndex] && referencePixels[pixelOffset + 3] !== 0 ? 1 : 0;
    }
    return traversable;
}

function sourceSeedTime(selection, clock, hazard) {
    if (!(hazard > 0) || !(selection < 1 - Math.exp(-hazard))) return -1;
    return 1 - clamp(Number(clock), 1e-7, 1 - 1e-7);
}

function makePaintLossSeeds(fields, sourceDensity, traversable) {
    var seeds = new Float32Array(fields.chips.length);
    seeds.fill(-1);
    if (!(sourceDensity > 0)) return seeds;
    for (var node = 0; node < seeds.length; node++) {
        if (traversable && !traversable[node]) continue;
        var score = fields.chips[node] + (fields.texelGrain[node] - 0.5) * 0.1 + fields.edge[node] * 0.26;
        var susceptibility = clamp(0.25 + score * 0.95 + fields.edge[node] * 0.2, 0.1, 1.8);
        var hazard = PAINT_NUCLEATION_HAZARD * Math.pow(sourceDensity, 3) * susceptibility
            * (fields.areaRatio ? fields.areaRatio[node] : 1);
        var selection = fields.chipSource ? fields.chipSource[node] : 0;
        var clock = fields.chipClock ? fields.chipClock[node] : fields.texelGrain[node];
        seeds[node] = sourceSeedTime(selection, clock, hazard);
    }
    return seeds;
}

function makeCorrosionSeeds(fields, paintLossArrival, paintLossEnabled, sourceDensity, traversable) {
    var seeds = new Float32Array(fields.corrosion.length);
    seeds.fill(-1);
    if (!(sourceDensity > 0)) return seeds;
    for (var node = 0; node < seeds.length; node++) {
        if (traversable && !traversable[node]) continue;
        var score = fields.corrosion[node] * 0.65 + fields.chips[node] * 0.25
            + fields.edge[node] * CORROSION_EDGE_SCORE_WEIGHT + (fields.texelGrain[node] - 0.5) * 0.06;
        var susceptibility = clamp(0.3 + score * 1.1
            + fields.edge[node] * CORROSION_EDGE_SUSCEPTIBILITY_WEIGHT, 0.1, 1.8);
        var hazard = CORROSION_NUCLEATION_HAZARD * Math.pow(sourceDensity, 3.2) * susceptibility
            * (fields.areaRatio ? fields.areaRatio[node] : 1);
        var selection = fields.corrosionSource ? fields.corrosionSource[node] : 0;
        var clock = fields.corrosionClock ? fields.corrosionClock[node] : fields.texelGrain[node];
        var independentTime = sourceSeedTime(selection, clock, hazard);
        if (independentTime >= 0) {
            seeds[node] = RUST_ONSET + independentTime * (1 - RUST_ONSET);
        }
        if (paintLossEnabled) {
            if (isFinite(paintLossArrival[node]) && paintLossArrival[node] >= 0 && paintLossArrival[node] <= 1) {
                var chipRustTime = Math.min(1, Math.max(RUST_ONSET, paintLossArrival[node]) + 0.035);
                if (seeds[node] < 0 || chipRustTime < seeds[node]) seeds[node] = chipRustTime;
            }
        }
    }
    return seeds;
}

function rustAppearance(maturity, detail) {
    var rustMaturity = clamp(maturity, 0, 1);
    var freshR = 176 + detail * 26;
    var freshG = 96 + detail * 25;
    var freshB = 48 + detail * 15;
    var deepR = 70 + detail * 24;
    var deepG = 24 + detail * 14;
    var deepB = 12 + detail * 9;
    return {
        r: freshR + (deepR - freshR) * rustMaturity,
        g: freshG + (deepG - freshG) * rustMaturity,
        b: freshB + (deepB - freshB) * rustMaturity,
        amount: 0.15 + rustMaturity * 0.8,
    };
}

function seedArrivals(seeds, traversable) {
    var arrivals = new Float32Array(seeds.length);
    arrivals.fill(Infinity);
    for (var i = 0; i < seeds.length; i++) {
        if (seeds[i] >= 0 && (!traversable || traversable[i])) arrivals[i] = seeds[i];
    }
    return arrivals;
}

function prepareDamageFields(surface, graph, fields, settings, referencePixels) {
    var traversable = makeTraversable(surface, referencePixels);
    var paintLossSeeds = makePaintLossSeeds(fields, settings.paintLossSourceDensity, traversable);
    var paintLossArrival = graph
        ? surfaceGraphService.computeArrivalTimes(surface, graph, paintLossSeeds,
            spreadRateFor('paintLoss', settings.diffusionSpeed, surface), traversable, 1, true)
        : seedArrivals(paintLossSeeds, traversable);
    var corrosionSeeds = makeCorrosionSeeds(fields, paintLossArrival,
        settings.paintLossSourceDensity > 0, settings.corrosionSourceDensity, traversable);
    var corrosionArrival = graph
        ? surfaceGraphService.computeArrivalTimes(surface, graph, corrosionSeeds,
            spreadRateFor('corrosion', settings.diffusionSpeed, surface), traversable, 1)
        : seedArrivals(corrosionSeeds, traversable);
    return { paintLossArrival: paintLossArrival, corrosionArrival: corrosionArrival };
}

async function prepareDamageFieldsAsync(surface, graph, fields, settings, referencePixels, shouldCancel, onProgress) {
    var traversable = makeTraversable(surface, referencePixels);
    var paintLossSeeds = makePaintLossSeeds(fields, settings.paintLossSourceDensity, traversable);
    var paintLossArrival = graph
        ? await surfaceGraphService.computeArrivalTimesAsync(surface, graph, paintLossSeeds,
            spreadRateFor('paintLoss', settings.diffusionSpeed, surface), traversable,
            function (value) { if (onProgress) onProgress(value * 0.45, '计算掉漆扩散'); }, 1, shouldCancel, true)
        : seedArrivals(paintLossSeeds, traversable);
    var corrosionSeeds = makeCorrosionSeeds(fields, paintLossArrival,
        settings.paintLossSourceDensity > 0, settings.corrosionSourceDensity, traversable);
    var corrosionArrival = graph
        ? await surfaceGraphService.computeArrivalTimesAsync(surface, graph, corrosionSeeds,
            spreadRateFor('corrosion', settings.diffusionSpeed, surface), traversable,
            function (value) { if (onProgress) onProgress(0.45 + value * 0.55, '计算锈蚀扩散'); }, 1, shouldCancel)
        : seedArrivals(corrosionSeeds, traversable);
    return { paintLossArrival: paintLossArrival, corrosionArrival: corrosionArrival };
}

function validateSources(sources, surface) {
    var list = sources || [];
    var pixelCount = Number(surface.width) * Number(surface.height);
    list.forEach(function (source) {
        if (!source || source.width * source.height !== pixelCount) {
            throw new Error('源涂装尺寸与表面采样尺寸不一致');
        }
        if (!source.data || source.data.length !== source.width * source.height * 4) {
            throw new Error('源涂装像素数据无效: ' + (source.name || source.uuid || 'unknown'));
        }
        for (var i = 3; i < source.data.length; i += 4) {
            if (source.data[i] !== 0 && source.data[i] !== 255) {
                throw new Error('源涂装含有半透明像素，首版只支持二值 alpha: ' + (source.name || source.uuid || 'unknown'));
            }
        }
    });
    return list;
}

function countAlphaMismatches(reference, source) {
    var count = 0;
    for (var offset = 3; offset < reference.data.length; offset += 4) {
        if (reference.data[offset] !== source.data[offset]) count++;
    }
    return count;
}

function generateStage(sourcePixels, surface, fields, settings, stage, damage, startNode, endNode, output) {
    var hasNodes = !!(surface.nodeCount && surface.nodePixelIndex && surface.outputWinnerNode);
    var count = hasNodes ? surface.nodeCount : surface.mask.length;
    output = output || new Uint8ClampedArray(sourcePixels.length);
    var start = Number.isInteger(startNode) ? startNode : 0;
    var end = Number.isInteger(endNode) ? Math.min(endNode, count) : count;
    var progress = stage / STAGE_COUNT;
    var weathering = settings.weatheringStrength;
    var paintLoss = settings.paintLossSourceDensity;
    var corrosion = settings.corrosionSourceDensity;
    var coveredPixels = 0;

    for (var i = start; i < end; i++) {
        var pixelIndex = hasNodes ? surface.nodePixelIndex[i] : i;
        if (hasNodes && surface.outputWinnerNode[pixelIndex] !== i) continue;
        var pixelOffset = pixelIndex * 4;
        var alpha = sourcePixels[pixelOffset + 3];
        if ((!hasNodes && !surface.mask[i]) || alpha === 0) continue;

        var originalR = sourcePixels[pixelOffset];
        var originalG = sourcePixels[pixelOffset + 1];
        var originalB = sourcePixels[pixelOffset + 2];
        var r = originalR;
        var g = originalG;
        var b = originalB;
        var effectActive = false;

        if (weathering > 0) {
            var weatherThreshold = 1 - weathering * progress * 0.74;
            var weatherSignal = fields.weather[i] + (fields.texelGrain[i] - 0.5) * 0.08
                + Math.max(fields.up[i], 0) * 0.055;
            var weatherMask = smoothstep(weatherThreshold - 0.13, weatherThreshold + 0.08, weatherSignal);
            var weatherAmount = weatherMask * weathering * 0.42;
            if (weatherMask > 0) effectActive = true;
            if (weatherAmount > 0) {
                var luminance = originalR * 0.2126 + originalG * 0.7152 + originalB * 0.0722;
                var dust = luminance * 0.78 + 24 + fields.detail[i] * 9;
                r += (dust - r) * weatherAmount;
                g += (dust - g) * weatherAmount;
                b += (dust - b) * weatherAmount;
            }
        }

        var chipActive = !!(damage && paintLoss > 0 && damage.paintLossArrival[i] <= progress);
        if (chipActive) {
            effectActive = true;
            var chipAge = clamp((progress - damage.paintLossArrival[i])
                / Math.max(0.08, 1 - damage.paintLossArrival[i]), 0, 1);
            var metal = 183 + fields.detail[i] * 43;
            var metalR = metal + 9;
            var metalG = metal + 13;
            var metalB = metal + 17;
            var metalAmount = 0.78 + chipAge * 0.22;
            r += (metalR - r) * metalAmount;
            g += (metalG - g) * metalAmount;
            b += (metalB - b) * metalAmount;
        }

        if (corrosion > 0 && progress > 0) {
            var rustActive = !!(damage && damage.corrosionArrival[i] <= progress);
            if (rustActive) {
                effectActive = true;
                var rustMaturity = clamp((progress - damage.corrosionArrival[i])
                    * normalizedSpeed(settings.rustMaturationSpeed) / RUST_MATURATION_DURATION, 0, 1);
                var appearance = rustAppearance(rustMaturity, fields.detail[i]);
                r += (appearance.r - r) * appearance.amount;
                g += (appearance.g - g) * appearance.amount;
                b += (appearance.b - b) * appearance.amount;
            }
        }

        r = Math.round(clamp(r, 0, 255));
        g = Math.round(clamp(g, 0, 255));
        b = Math.round(clamp(b, 0, 255));
        if (!effectActive) continue;

        output[pixelOffset] = r;
        output[pixelOffset + 1] = g;
        output[pixelOffset + 2] = b;
        output[pixelOffset + 3] = 255;
        coveredPixels++;
    }

    return {
        stage: stage,
        data: output,
        coveredPixels: coveredPixels,
    };
}

async function generateStageAsync(sourcePixels, surface, fields, settings, stage, damage, onProgress, sourceName, shouldCancel) {
    var count = surface.nodeCount && surface.nodePixelIndex ? surface.nodeCount : surface.mask.length;
    var output = new Uint8ClampedArray(sourcePixels.length);
    var coveredPixels = 0;
    var batchSize = 16384;
    for (var start = 0; start < count; start += batchSize) {
        if (shouldCancel && shouldCancel()) throw new Error('做旧贴图生成已取消');
        var result = generateStage(sourcePixels, surface, fields, settings, stage, damage,
            start, Math.min(count, start + batchSize), output);
        coveredPixels += result.coveredPixels;
        if (typeof onProgress === 'function') {
            onProgress((stage - 1 + Math.min(start + batchSize, count) / Math.max(count, 1)) / STAGE_COUNT,
                sourceName, stage);
        }
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
    return { stage: stage, data: output, coveredPixels: coveredPixels };
}

function generateAgingStages(sources, surface, options) {
    options = options || {};
    if (!surface || !surface.mask || (!surface.positions && !surface.nodePixelIndex) || !surface.bounds) {
        throw new Error('缺少有效的模型表面采样数据');
    }
    var settings = {
        seed: String(options.seed == null ? '0' : options.seed),
        weatheringStrength: normalizedStrength(options.weatheringStrength),
        paintLossSourceDensity: normalizedStrength(options.paintLossSourceDensity),
        corrosionSourceDensity: normalizedStrength(options.corrosionSourceDensity),
        diffusionSpeed: normalizedSpeed(options.diffusionSpeed),
        rustMaturationSpeed: normalizedSpeed(options.rustMaturationSpeed),
    };
    if (!settings.weatheringStrength && !settings.paintLossSourceDensity && !settings.corrosionSourceDensity) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var sourceList = validateSources(sources, surface);
    var hasNodes = !!(surface.nodeCount && surface.nodePixelIndex && surface.patches);
    if (surface.nodeCount > (surface.surfaceNodeLimit || 1048576)) {
        throw new Error('模型表面像素实例超过生成上限；请减少重叠 UV 面或降低贴图分辨率。');
    }
    var graph = hasNodes && (settings.paintLossSourceDensity > 0 || settings.corrosionSourceDensity > 0)
        ? surfaceGraphService.buildSurfaceGraph(surface, ridgeBandWidthFor(surface, settings)) : null;
    var fields = buildFields(surface, settings.seed, graph);
    var damage = settings.paintLossSourceDensity > 0 || settings.corrosionSourceDensity > 0
        ? prepareDamageFields(surface, graph, fields, settings, sourceList[0].data)
        : null;
    return sourceList.map(function (source) {
        var stages = [];
        for (var stage = 1; stage <= STAGE_COUNT; stage++) {
            stages.push(generateStage(source.data, surface, fields, settings, stage, damage));
        }
        return {
            sourceUuid: source.uuid,
            sourceName: source.name || '',
            sourceFolder: source.folder || '',
            alphaMismatchPixels: countAlphaMismatches(sourceList[0], source),
            width: source.width,
            height: source.height,
            stages: stages,
        };
    });
}

async function generateAgingStagesAsync(sources, surface, options, onProgress) {
    options = options || {};
    if (!surface || !surface.mask || (!surface.positions && !surface.nodePixelIndex) || !surface.bounds) {
        throw new Error('缺少有效的模型表面采样数据');
    }
    var settings = {
        seed: String(options.seed == null ? '0' : options.seed),
        weatheringStrength: normalizedStrength(options.weatheringStrength),
        paintLossSourceDensity: normalizedStrength(options.paintLossSourceDensity),
        corrosionSourceDensity: normalizedStrength(options.corrosionSourceDensity),
        diffusionSpeed: normalizedSpeed(options.diffusionSpeed),
        rustMaturationSpeed: normalizedSpeed(options.rustMaturationSpeed),
    };
    if (!settings.weatheringStrength && !settings.paintLossSourceDensity && !settings.corrosionSourceDensity) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var sourceList = validateSources(sources, surface);
    var hasNodes = !!(surface.nodeCount && surface.nodePixelIndex && surface.patches);
    if (surface.nodeCount > (surface.surfaceNodeLimit || 1048576)) {
        throw new Error('模型表面像素实例超过生成上限；请减少重叠 UV 面或降低贴图分辨率。');
    }
    var shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : null;
    var graph = hasNodes && (settings.paintLossSourceDensity > 0 || settings.corrosionSourceDensity > 0)
        ? surfaceGraphService.buildSurfaceGraph(surface, ridgeBandWidthFor(surface, settings)) : null;
    if (shouldCancel && shouldCancel()) throw new Error('做旧贴图生成已取消');
    var fields = await buildFieldsAsync(surface, settings.seed, graph, shouldCancel, function (value, message) {
        if (typeof onProgress === 'function') onProgress(0.02 + value * 0.18, message);
    });
    var damage = settings.paintLossSourceDensity > 0 || settings.corrosionSourceDensity > 0
        ? await prepareDamageFieldsAsync(surface, graph, fields, settings, sourceList[0].data, shouldCancel,
            function (value, message) {
                if (typeof onProgress === 'function') onProgress(0.2 + value * 0.3, message);
            })
        : null;
    var results = [];
    var sourcesList = sourceList;
    var total = sourcesList.length * STAGE_COUNT;
    var completed = 0;
    for (var sourceIndex = 0; sourceIndex < sourcesList.length; sourceIndex++) {
        var source = sourcesList[sourceIndex];
        var stages = [];
        for (var stage = 1; stage <= STAGE_COUNT; stage++) {
            stages.push(await generateStageAsync(source.data, surface, fields, settings, stage, damage,
                function (stageProgress, stageName, stageNumber) {
                    if (typeof onProgress !== 'function') return;
                    var finished = sourceIndex * STAGE_COUNT + stageProgress * STAGE_COUNT;
                    onProgress(0.2 + finished / total * 0.8, stageName, stageNumber);
                }, source.name, shouldCancel));
            completed++;
        }
        results.push({
            sourceUuid: source.uuid,
            sourceName: source.name || '',
            sourceFolder: source.folder || '',
            alphaMismatchPixels: countAlphaMismatches(sourceList[0], source),
            width: source.width,
            height: source.height,
            stages: stages,
        });
    }
    return results;
}

module.exports = {
    STAGE_COUNT: STAGE_COUNT,
    generateAgingStages: generateAgingStages,
    generateAgingStagesAsync: generateAgingStagesAsync,
    _internals: {
        hashSeed: hashSeed,
        latticeValue: latticeValue,
        valueNoise3: valueNoise3,
        fractalNoise: fractalNoise,
        buildFields: buildFields,
        buildFieldsAsync: buildFieldsAsync,
        prepareDamageFields: prepareDamageFields,
        makePaintLossSeeds: makePaintLossSeeds,
        makeCorrosionSeeds: makeCorrosionSeeds,
        rustAppearance: rustAppearance,
        spreadRateFor: spreadRateFor,
        validateSources: validateSources,
        pixelWavelengthFrequencies: pixelWavelengthFrequencies,
        normalizedSpeed: normalizedSpeed,
        sourceSeedTime: sourceSeedTime,
        seedArrivals: seedArrivals,
        generateStage: generateStage,
        generateStageAsync: generateStageAsync,
        countAlphaMismatches: countAlphaMismatches,
    },
};
