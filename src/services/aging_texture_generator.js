'use strict';

var STAGE_COUNT = 16;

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

function buildFields(surface, seed) {
    var count = surface.mask.length;
    var fields = {
        weather: new Float32Array(count),
        chips: new Float32Array(count),
        corrosion: new Float32Array(count),
        detail: new Float32Array(count),
        texelGrain: new Float32Array(count),
        edge: new Float32Array(count),
        up: new Float32Array(count),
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
    var weatherFrequencies = pixelWavelengthFrequencies(modelPixelScale, [80, 32, 12]);
    var chipFrequencies = pixelWavelengthFrequencies(modelPixelScale, [32, 12, 5]);
    var corrosionFrequencies = pixelWavelengthFrequencies(modelPixelScale, [96, 32, 12]);

    for (var i = 0; i < count; i++) {
        if (!surface.mask[i]) continue;
        var offset = i * 3;
        var x = (surface.positions[offset] - min[0]) / modelScale;
        var y = (surface.positions[offset + 1] - min[1]) / modelScale;
        var z = (surface.positions[offset + 2] - min[2]) / modelScale;

        fields.weather[i] = fractalNoise(x, y, z, seedValue, 11, weatherFrequencies);
        fields.chips[i] = fractalNoise(x, y, z, seedValue, 31, chipFrequencies);
        fields.corrosion[i] = fractalNoise(x, y, z, seedValue, 53, corrosionFrequencies);
        var texelX = i % textureWidth;
        var texelY = Math.floor(i / textureWidth);
        fields.texelGrain[i] = latticeValue(seedValue, texelX, texelY, 0, 89);
        fields.detail[i] = valueNoise3(x * 47, y * 47, z * 47, seedValue, 71) * 0.7
            + fields.texelGrain[i] * 0.3;
        var localPixelDensity = surface.pixelDensity ? Number(surface.pixelDensity[i]) : medianPixelDensity;
        if (!isFinite(localPixelDensity) || localPixelDensity <= 0) localPixelDensity = medianPixelDensity;
        fields.edge[i] = clamp(1 - surface.edgeDistance[i] * localPixelDensity / 3.5, 0, 1);
        fields.up[i] = clamp(surface.normals[offset + 1], -1, 1);
    }
    return fields;
}

function validateSources(sources, surface) {
    var list = sources || [];
    list.forEach(function (source) {
        if (!source || source.width * source.height !== surface.mask.length) {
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

function generateStage(sourcePixels, surface, fields, settings, stage) {
    var count = surface.mask.length;
    var output = new Uint8ClampedArray(sourcePixels.length);
    var progress = stage / STAGE_COUNT;
    var weathering = settings.weatheringStrength;
    var paintLoss = settings.paintLossStrength;
    var corrosion = settings.corrosionStrength;
    var rustProgress = clamp((progress - 0.12) / 0.88, 0, 1);
    var coveredPixels = 0;

    for (var i = 0; i < count; i++) {
        var pixelOffset = i * 4;
        var alpha = sourcePixels[pixelOffset + 3];
        if (!surface.mask[i] || alpha === 0) continue;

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

        var chipScore = fields.chips[i] + (fields.texelGrain[i] - 0.5) * 0.1 + fields.edge[i] * 0.22;
        var chipThreshold = 1.04 - paintLoss * progress * 0.78;
        if (paintLoss > 0 && chipScore > chipThreshold) {
            effectActive = true;
            var chipAge = clamp((chipScore - chipThreshold) / Math.max(0.12, 1.45 - chipThreshold), 0, 1);
            var metal = 183 + fields.detail[i] * 43;
            var metalR = metal + 9;
            var metalG = metal + 13;
            var metalB = metal + 17;
            var metalAmount = paintLoss * (0.78 + chipAge * 0.22);
            r += (metalR - r) * metalAmount;
            g += (metalG - g) * metalAmount;
            b += (metalB - b) * metalAmount;
        }

        if (corrosion > 0 && rustProgress > 0) {
            var rustScore = fields.corrosion[i] * 0.62 + fields.chips[i] * 0.3
                + (fields.texelGrain[i] - 0.5) * 0.08 + fields.edge[i] * 0.1;
            var rustThreshold = 0.98 - corrosion * rustProgress * 0.68;
            if (rustScore > rustThreshold) {
                effectActive = true;
                var rustAge = clamp((rustScore - rustThreshold) / Math.max(0.12, 1.2 - rustThreshold), 0, 1);
                var rustR = 105 + fields.detail[i] * 78;
                var rustG = 39 + fields.detail[i] * 47;
                var rustB = 18 + fields.detail[i] * 29;
                var rustAmount = corrosion * (0.58 + rustAge * 0.38);
                r += (rustR - r) * rustAmount;
                g += (rustG - g) * rustAmount;
                b += (rustB - b) * rustAmount;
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

function generateAgingStages(sources, surface, options) {
    options = options || {};
    if (!surface || !surface.mask || !surface.positions || !surface.bounds) {
        throw new Error('缺少有效的模型表面采样数据');
    }
    var settings = {
        seed: String(options.seed == null ? '0' : options.seed),
        weatheringStrength: normalizedStrength(options.weatheringStrength),
        paintLossStrength: normalizedStrength(options.paintLossStrength),
        corrosionStrength: normalizedStrength(options.corrosionStrength),
    };
    if (!settings.weatheringStrength && !settings.paintLossStrength && !settings.corrosionStrength) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var sourceList = validateSources(sources, surface);
    var fields = buildFields(surface, settings.seed);
    return sourceList.map(function (source) {
        var stages = [];
        for (var stage = 1; stage <= STAGE_COUNT; stage++) {
            stages.push(generateStage(source.data, surface, fields, settings, stage));
        }
        return {
            sourceUuid: source.uuid,
            sourceName: source.name || '',
            sourceFolder: source.folder || '',
            width: source.width,
            height: source.height,
            stages: stages,
        };
    });
}

async function generateAgingStagesAsync(sources, surface, options, onProgress) {
    options = options || {};
    if (!surface || !surface.mask || !surface.positions || !surface.bounds) {
        throw new Error('缺少有效的模型表面采样数据');
    }
    var settings = {
        seed: String(options.seed == null ? '0' : options.seed),
        weatheringStrength: normalizedStrength(options.weatheringStrength),
        paintLossStrength: normalizedStrength(options.paintLossStrength),
        corrosionStrength: normalizedStrength(options.corrosionStrength),
    };
    if (!settings.weatheringStrength && !settings.paintLossStrength && !settings.corrosionStrength) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var sourceList = validateSources(sources, surface);
    var fields = buildFields(surface, settings.seed);
    var results = [];
    var sourcesList = sourceList;
    var total = sourcesList.length * STAGE_COUNT;
    var completed = 0;
    for (var sourceIndex = 0; sourceIndex < sourcesList.length; sourceIndex++) {
        var source = sourcesList[sourceIndex];
        var stages = [];
        for (var stage = 1; stage <= STAGE_COUNT; stage++) {
            stages.push(generateStage(source.data, surface, fields, settings, stage));
            completed++;
            if (typeof onProgress === 'function') onProgress(completed / total, source.name, stage);
            await new Promise(function (resolve) { setTimeout(resolve, 0); });
        }
        results.push({
            sourceUuid: source.uuid,
            sourceName: source.name || '',
            sourceFolder: source.folder || '',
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
        validateSources: validateSources,
        pixelWavelengthFrequencies: pixelWavelengthFrequencies,
        generateStage: generateStage,
    },
};
