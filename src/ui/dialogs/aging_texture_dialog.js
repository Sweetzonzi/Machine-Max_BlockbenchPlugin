'use strict';

var sampler = require('../../services/aging_surface_sampler.js');
var generator = require('../../services/aging_texture_generator.js');
var projectService = require('../../services/aging_texture_project.js');
var textureExport = require('../../services/aging_texture_export.js');
var texturePreview = require('../../services/aging_texture_preview.js');
var iconGenerator = require('../../services/icon_generator.js');
var { buildStageViewer } = require('../components/aging_stage_viewer.js');
var { getConfig } = require('../../utils/persistence.js');
var { showToast } = require('../../utils/notify.js');
var { createLogger } = require('../../utils/logger.js');
var path = require('path');

var log = createLogger('AgingTextureDialog');
var MAX_OUTPUT_BYTES = 192 * 1024 * 1024;
var dialogDraftsByProject = new WeakMap();

function generatedTextureIds() {
    var ids = {};
    var manifest = projectService.getManifest();
    Object.keys(manifest.sources || {}).forEach(function (sourceUuid) {
        var outputs = manifest.sources[sourceUuid] && manifest.sources[sourceUuid].outputs;
        Object.keys(outputs || {}).forEach(function (stage) {
            var output = outputs[stage];
            if (output && output.uuid) ids[output.uuid] = true;
        });
    });
    return ids;
}

function resolveSourceTextures(textures, selectedTexture, generated, faceCounts) {
    var projectTextures = (textures || []).filter(function (texture) {
        return texture && texture.uuid;
    });
    var mappedTextures = projectTextures.filter(function (texture) {
        return (faceCounts[texture.uuid] || 0) > 0;
    });
    var primaryTexture = mappedTextures.find(function (texture) {
        return selectedTexture && texture.uuid === selectedTexture.uuid;
    }) || mappedTextures[0] || null;
    var candidates = primaryTexture ? projectTextures.filter(function (texture) {
        return texture.uuid !== primaryTexture.uuid && !generated[texture.uuid];
    }) : [];
    var selectedIsMapped = !!(primaryTexture && selectedTexture
        && primaryTexture.uuid === selectedTexture.uuid);
    var outputTextures = projectTextures.filter(function (texture) { return !generated[texture.uuid]; });
    var defaultTexture = outputTextures.find(function (texture) {
        return selectedTexture && texture.uuid === selectedTexture.uuid;
    }) || outputTextures.find(function (texture) { return (faceCounts[texture.uuid] || 0) > 0; }) || outputTextures[0];

    return {
        primaryTexture: primaryTexture,
        candidates: candidates,
        selectedIsMapped: selectedIsMapped,
        outputTextures: outputTextures,
        defaultTexture: defaultTexture,
        error: primaryTexture ? '' : '当前模型没有绑定到 Cube 面的贴图，无法确定表面采样来源。',
    };
}

function sourceTextureOptions() {
    var inspection = sampler.inspectProjectTextures();
    var selectedTexture = typeof Texture !== 'undefined' && Texture ? Texture.selected : null;
    var resolved = resolveSourceTextures(
        (Project && Project !== 0 && Array.isArray(Project.textures)) ? Project.textures : [],
        selectedTexture,
        generatedTextureIds(),
        inspection.faceCounts
    );
    resolved.inspection = inspection;
    return resolved;
}

function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
        return {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        }[character];
    });
}

function readRecipe(manifest, targetId) {
    var record = manifest.sources && manifest.sources[targetId];
    var saved = manifest.lastRecipe;
    if (saved && typeof saved === 'object') return saved;
    var legacy = record && record.settings;
    if (!legacy) return {};
    var values = { seed: legacy.seed };
    ['weatheringStrength', 'paintLossSourceDensity', 'corrosionSourceDensity', 'diffusionSpeed', 'rustMaturationSpeed'].forEach(function (key) {
        if (Number.isFinite(legacy[key])) values[key] = Math.round(legacy[key] * 100);
    });
    return values;
}

function buildSettingsForm(options, draft) {
    options = options || sourceTextureOptions();
    draft = draft || {};
    var primary = options.primaryTexture;
    var primaryCount = primary ? (options.inspection.faceCounts[primary.uuid] || 0) : 0;
    var primaryDimensions = primary
        ? (primary.canvas && primary.canvas.width || primary.width || 0)
            + '×' + (primary.canvas && primary.canvas.height || primary.height || 0)
        : '';
    var choices = options.outputTextures || [primary].concat(options.candidates).filter(Boolean);
    var rememberedTarget = choices.find(function (texture) { return texture.uuid === draft.outputTexture; });
    var target = rememberedTarget || options.defaultTexture || primary;
    var rememberedSource = rememberedTarget && choices.find(function (texture) { return texture.uuid === draft.sourceTexture; });
    var source = rememberedSource || target;
    var batchTextureIds = new Set(draft.batchTextureIds || []);
    var labels = new Map();
    var targetOptions = {}, sourceOptions = {};
    choices.forEach(function (texture) {
        var name = (texture.folder ? texture.folder + '/' : '') + (texture.name || '未命名贴图');
        labels.set(name, (labels.get(name) || 0) + 1);
    });
    choices.forEach(function (texture, index) {
        var name = (texture.folder ? texture.folder + '/' : '') + (texture.name || '未命名贴图');
        var tag = labels.get(name) > 1 ? ' · #' + (index + 1) : '';
        var record = options.manifest && options.manifest.sources[texture.uuid];
        targetOptions[texture.uuid] = projectService._internals.baseName(texture.name)
            + (texture.folder ? ' · ' + texture.folder : '') + tag + (record ? ' · 已生成' : '');
        var bitmap = texture.canvas || texture;
        sourceOptions[texture.uuid] = name + tag + (bitmap.width ? ' · ' + bitmap.width + '×' + bitmap.height : '');
    });
    var savedRecipe = options.manifest && target ? readRecipe(options.manifest, target.uuid) : {};
    var recipe = Object.assign({}, savedRecipe, draft.recipe);
    var form = {
        primarySource: {
            type: 'info',
            text: primary
                ? '<b>表面采样来源（从 Cube 面绑定自动识别）</b><br>'
                    + escapeHtml(primary.name || '未命名贴图') + ' · ' + primaryDimensions
                    + ' · Cube 面 ' + primaryCount
                    + (options.selectedIsMapped ? ' · 当前已选' : '')
                : '<b>当前模型没有绑定到 Cube 面的贴图，无法确定表面采样来源。</b>',
        },
        outputTexture: { type: 'select', label: '输出前缀', options: targetOptions, value: target && target.uuid },
        sourceTexture: { type: 'select', label: '源贴图', options: sourceOptions, value: source && source.uuid,
            description: '默认与完整涂装相同；选另一张贴图时只取其透明范围。' },
        scope: { type: 'select', label: '生成范围', options: { all: '整个模型', visible: '仅当前可见' }, value: 'all' },
        writeMode: { type: 'select', label: '写入方式', options: { auto: '自动（分区叠加，整车替换）', overlay: '叠加', replace: '替换整套' }, value: 'auto' },
        seed: { type: 'text', label: '随机种子', value: String(Date.now()), description: '相同 seed 与几何会复用同一损伤分布' },
        weatheringEnabled: { type: 'checkbox', label: '启用风化', value: true },
        weatheringStrength: { type: 'range', label: '涂层风化', value: 24, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '褪色与失饱和强度' },
        paintLossEnabled: { type: 'checkbox', label: '启用掉漆', value: true },
        paintLossSourceDensity: { type: 'range', label: '掉漆量', value: 28, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '控制独立掉漆源点数量' },
        corrosionEnabled: { type: 'checkbox', label: '启用锈蚀', value: true },
        corrosionSourceDensity: { type: 'range', label: '锈蚀量', value: 24, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '控制独立锈蚀源点数量' },
        diffusionSpeed: { type: 'range', label: '扩散速度', value: 100, min: 25, max: 200, step: 1, force_step: true, editable_range_label: true, description: '控制掉漆与锈蚀沿模型表面的扩散速率；会改变各阶段及最终覆盖范围' },
        rustMaturationSpeed: { type: 'range', label: '锈蚀成熟速度', value: 100, min: 25, max: 200, step: 1, force_step: true, editable_range_label: true, description: '控制锈点到达后从浅锈变为深锈的速度，不改变覆盖范围' },
    };
    var candidates = choices;
    form.batch = { type: 'checkbox', label: '同时生成替换涂装', value: !!rememberedSource && draft.batch === true,
        condition: function (values) { return candidates.length > 1 && values.outputTexture === values.sourceTexture; } };
    candidates.forEach(function (texture, index) {
        var count = options.inspection.faceCounts[texture.uuid] || 0;
        var dimensions = (texture.canvas && texture.canvas.width || texture.width || 0)
            + '×' + (texture.canvas && texture.canvas.height || texture.height || 0);
        form['source_' + index] = {
            type: 'checkbox',
            label: '追加替换涂装：' + (texture.name || '未命名贴图') + ' · ' + dimensions + ' · Cube 面 ' + count,
            value: batchTextureIds.has(texture.uuid),
            condition: function (values) {
                return values.batch && form.batch.condition(values) && values.outputTexture !== texture.uuid;
            },
        };
    });
    var materialNames = Object.keys(options.inspection.materialNames || {}).sort();
    materialNames.forEach(function (name, index) {
        form['exclude_material_' + index] = {
            type: 'checkbox',
            label: '排除材质：' + name,
            value: Array.isArray(recipe.excludedMaterials) && recipe.excludedMaterials.includes(name),
        };
    });
    Object.keys(recipe).forEach(function (key) {
        if (form[key] && recipe[key] != null) form[key].value = recipe[key];
    });
    ['scope', 'writeMode'].forEach(function (key) {
        if (Object.hasOwn(form[key].options, draft[key])) form[key].value = draft[key];
    });
    return {
        form: form,
        primaryTexture: options.primaryTexture,
        candidates: candidates,
        outputTextures: choices,
        faceCounts: options.inspection.faceCounts,
        materialNames: materialNames,
    };
}

function readSourcePixels(textures) {
    return textures.map(function (texture) {
        if (texture.frameCount && texture.frameCount > 1) throw new Error('首版不支持动画贴图: ' + texture.name);
        var canvas = texture.canvas;
        if (!canvas || !texture.ctx || !canvas.width || !canvas.height) {
            throw new Error('源涂装画布尚未加载: ' + (texture.name || '?'));
        }
        var image = texture.ctx.getImageData(0, 0, canvas.width, canvas.height);
        return {
            uuid: texture.uuid,
            name: texture.name,
            folder: texture.folder || '',
            width: canvas.width,
            height: canvas.height,
            data: image.data,
        };
    });
}

function collectSelectedSources(primaryTexture, candidates, formData) {
    if (!primaryTexture) throw new Error('当前模型没有绑定到 Cube 面的贴图，无法确定表面采样来源');
    var sources = [primaryTexture];
    candidates.forEach(function (texture, index) {
        if (formData['source_' + index]) sources.push(texture);
    });
    return sources;
}

function collectFormValues(formData, primaryTexture, candidates, materialNames) {
    var sources = collectSelectedSources(primaryTexture, candidates, formData);
    var excludedMaterials = [];
    var diffusionSpeed = formData.diffusionSpeed == null ? 100 : Number(formData.diffusionSpeed);
    if (!isFinite(diffusionSpeed)) diffusionSpeed = 100;
    diffusionSpeed = Math.max(25, Math.min(200, diffusionSpeed));
    var rustMaturationSpeed = formData.rustMaturationSpeed == null
        ? 100 : Number(formData.rustMaturationSpeed);
    if (!isFinite(rustMaturationSpeed)) rustMaturationSpeed = 100;
    rustMaturationSpeed = Math.max(25, Math.min(200, rustMaturationSpeed));
    materialNames.forEach(function (name, index) {
        if (formData['exclude_material_' + index]) excludedMaterials.push(name);
    });
    var recipe = {
        seed: String(formData.seed == null ? '0' : formData.seed).trim() || '0',
        weatheringEnabled: formData.weatheringEnabled !== false,
        paintLossEnabled: formData.paintLossEnabled !== false,
        corrosionEnabled: formData.corrosionEnabled !== false,
        weatheringStrength: Math.max(0, Math.min(100, Number(formData.weatheringStrength) || 0)),
        paintLossSourceDensity: Math.max(0, Math.min(100, Number(formData.paintLossSourceDensity) || 0)),
        corrosionSourceDensity: Math.max(0, Math.min(100, Number(formData.corrosionSourceDensity) || 0)),
        diffusionSpeed: diffusionSpeed,
        rustMaturationSpeed: rustMaturationSpeed,
        excludedMaterials: excludedMaterials,
    };
    var settings = {
        seed: recipe.seed,
        weatheringStrength: recipe.weatheringEnabled ? recipe.weatheringStrength / 100 : 0,
        paintLossSourceDensity: recipe.paintLossEnabled ? recipe.paintLossSourceDensity / 100 : 0,
        corrosionSourceDensity: recipe.corrosionEnabled ? recipe.corrosionSourceDensity / 100 : 0,
        diffusionSpeed: recipe.diffusionSpeed / 100,
        rustMaturationSpeed: recipe.rustMaturationSpeed / 100,
    };
    return { sources: sources, excludedMaterials: excludedMaterials, settings: settings, recipe: recipe };
}

function resolveGenerationInput(formData, spec) {
    var target = spec.outputTextures.find(function (texture) { return texture.uuid === formData.outputTexture; });
    var source = spec.outputTextures.find(function (texture) { return texture.uuid === formData.sourceTexture; });
    if (!target || !source) throw new Error('请选择可用的输出前缀和源贴图');
    var visibleOnly = formData.scope === 'visible';
    var maskSource = source !== target ? source : null;
    var partial = visibleOnly || !!maskSource;
    var writeMode = formData.writeMode === 'overlay' || (formData.writeMode !== 'replace' && partial) ? 'overlay' : 'replace';
    var input = collectFormValues(formData, target, [], spec.materialNames);
    if (!maskSource && formData.batch) {
        spec.candidates.forEach(function (texture, index) {
            if (texture !== target && formData['source_' + index]) input.sources.push(texture);
        });
    }
    input.reference = spec.faceCounts[target.uuid] ? target : spec.primaryTexture;
    input.maskSource = maskSource;
    input.visibleOnly = visibleOnly;
    input.partial = partial;
    input.writeMode = writeMode;
    return input;
}

function checkAtlasCompatibility(reference, texture) {
    if (!reference || !reference.canvas || !texture.canvas || texture.canvas.width !== reference.canvas.width
        || texture.canvas.height !== reference.canvas.height
        || sampler._internals.uvResolution(texture, 'x') !== sampler._internals.uvResolution(reference, 'x')
        || sampler._internals.uvResolution(texture, 'y') !== sampler._internals.uvResolution(reference, 'y')) {
        throw new Error('贴图画布或 UV 尺寸不一致: ' + texture.name);
    }
    if (texture.frameCount && texture.frameCount > 1) throw new Error('不支持动画贴图: ' + texture.name);
}

function readScopeMask(source) {
    if (!source) return null;
    if (!source.ctx) throw new Error('源贴图画布尚未加载: ' + source.name);
    var pixels = source.ctx.getImageData(0, 0, source.canvas.width, source.canvas.height).data;
    var mask = new Uint8Array(pixels.length / 4);
    for (var i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3] > 0 ? 1 : 0;
    return mask;
}

function progressDialog() {
    var status = document.createElement('div');
    status.style.minWidth = '320px';
    status.style.padding = '8px 2px';
    status.textContent = '正在计算模型表面损伤场…';
    var cancelled = false;
    var dialog = new Dialog({
        id: 'mm_aging_texture_progress',
        title: '正在生成做旧贴图',
        lines: [status],
        buttons: ['取消'],
        progress_bar: { progress: 0 },
        onCancel: function () { cancelled = true; },
    });
    dialog.show();
    return {
        dialog: dialog,
        setProgress: function (progress, sourceName, stage) {
            if (dialog.progress_bar) dialog.progress_bar.setProgress(progress);
            status.textContent = stage
                ? (sourceName || '') + ' · 阶段 ' + stage + '/16'
                : (sourceName || '正在计算模型表面损伤场…');
        },
        isCancelled: function () { return cancelled; },
    };
}

async function renderVehiclePreviews(results, surface, project, shouldStop, onProgress, baseSource) {
    var referenceIds = {};
    (surface.referenceTextureIds || []).forEach(function (uuid) { referenceIds[uuid] = true; });
    var projectTextures = project.textures || [];
    var overlays = results.filter(function (result) { return !!referenceIds[result.sourceUuid]; }).map(function (result) {
        var texture = projectTextures.find(function (item) { return item && item.uuid === result.sourceUuid; });
        if (!texture) throw new Error('模型预览找不到源涂装: ' + (result.sourceName || result.sourceUuid));
        return { result: result, texture: texture };
    });
    if (baseSource && !referenceIds[baseSource.uuid]) {
        var reference = projectTextures.find(function (texture) { return texture && referenceIds[texture.uuid]; });
        if (!reference) throw new Error('当前模型没有可用于替换涂装预览的底图');
        overlays = [{ result: results[0], texture: reference, baseData: baseSource.data }];
    }
    if (!overlays.length) throw new Error('当前模型没有绑定所选的源涂装');

    function capture() {
        function screenshot() { return iconGenerator.renderProjectScreenshot({ outputSize: 512 }); }
        return overlays.length === 1 ? texturePreview.withOnlyPreviewTexture(overlays[0].texture, screenshot) : screenshot();
    }

    var frames = [];
    var total = generator.STAGE_COUNT + 1;
    for (var stageNumber = 0; stageNumber < total; stageNumber++) {
        // Yield only between frames: the temporary layer and scene must be restored synchronously.
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
        if (shouldStop()) return null;
        if (stageNumber === 0 && !overlays.some(function (entry) { return entry.baseData; })) {
            frames.push(capture());
        } else {
            var stageOverlays = overlays.map(function (entry) {
                var overlay = {
                    texture: entry.texture,
                    data: stageNumber ? entry.result.stages[stageNumber - 1].data : null,
                    width: entry.result.width,
                    height: entry.result.height,
                };
                if (entry.baseData) overlay.baseData = entry.baseData;
                return overlay;
            });
            frames.push(texturePreview.withOverlayLayers(stageOverlays, capture));
        }
        onProgress(frames.length, total);
    }
    return frames;
}

function renderFlatPreviews(base, result) {
    var overlay = document.createElement('canvas');
    var composite = document.createElement('canvas');
    var frame = document.createElement('canvas');
    var scale = Math.min(1, 512 / Math.max(base.width, base.height));
    frame.width = Math.max(1, Math.round(base.width * scale));
    frame.height = Math.max(1, Math.round(base.height * scale));
    overlay.width = composite.width = base.width;
    overlay.height = composite.height = base.height;
    var overlayCtx = overlay.getContext('2d');
    var ctx = composite.getContext('2d');
    var frameCtx = frame.getContext('2d');
    frameCtx.imageSmoothingEnabled = false;
    var baseImage = ctx.createImageData(base.width, base.height);
    var overlayImage = overlayCtx.createImageData(base.width, base.height);
    baseImage.data.set(base.data);
    return [null].concat(result.stages).map(function (stage) {
        ctx.putImageData(baseImage, 0, 0);
        if (stage) {
            overlayImage.data.set(stage.data);
            overlayCtx.putImageData(overlayImage, 0, 0);
            ctx.drawImage(overlay, 0, 0);
        }
        frameCtx.clearRect(0, 0, frame.width, frame.height);
        frameCtx.drawImage(composite, 0, 0, frame.width, frame.height);
        return frame.toDataURL('image/png');
    });
}

function buildPreviewElement(results, surface, analysis, modelPreviews, modelPreviewError, input) {
    var root = document.createElement('div');
    root.style.maxHeight = '48vh';
    root.style.overflow = 'auto';
    root.style.padding = '4px';

    var summary = document.createElement('div');
    summary.style.marginBottom = '10px';
    summary.style.fontWeight = '600';
    var hasExisting = analysis.plans.some(function (plan) { return plan.existing; });
    summary.textContent = (input.visibleOnly ? '仅当前可见 · ' : '整个模型 · ')
        + (hasExisting ? (input.writeMode === 'overlay' ? '叠加' : '替换整套') : '新建') + ' · '
        + surface.faceCount + ' 个 Cube 面 · ' + surface.mappedTexels + ' 个采样 UV 像素 · '
        + 'Blockbench 标称 ' + surface.textureResolutionScale.toFixed(0) + 'x · 面级实测中位 '
        + surface.medianPixelDensity.toFixed(2) + ' px/模型单位 · '
        + results.length + ' 张涂装 · 每张 16 阶段';
    root.appendChild(summary);

    if (analysis.modified.length || (hasExisting && input.partial && input.writeMode === 'replace')) {
        var warning = document.createElement('div');
        warning.style.color = 'var(--color-error, #ef7777)';
        warning.style.marginBottom = '10px';
        var messages = [];
        if (analysis.modified.length) messages.push('检测到 ' + analysis.modified.length + ' 张已修改的阶段贴图。'
            + (input.writeMode === 'overlay' ? '本轮生效像素可能覆盖手绘内容。' : '整套替换会覆盖旧贴图和手绘内容。'));
        if (hasExisting && input.partial && input.writeMode === 'replace') messages.push('本轮替换整套，未参与的区域也会清除旧效果。');
        warning.textContent = messages.join(' ');
        root.appendChild(warning);
    }

    var previewHeading = document.createElement('div');
    previewHeading.style.marginBottom = '6px';
    previewHeading.style.fontWeight = '600';
    previewHeading.textContent = (modelPreviewError ? '平面合成预览 · ' : '模型渲染预览 · ') + results[0].sourceName;
    root.appendChild(previewHeading);

    if (modelPreviewError) {
        var modelWarning = document.createElement('div');
        modelWarning.style.color = 'var(--color-warning, #e0b14d)';
        modelWarning.style.marginBottom = '10px';
        modelWarning.textContent = '无法生成载具截图：' + modelPreviewError;
        root.appendChild(modelWarning);
    }
    root.appendChild(buildStageViewer(modelPreviews));

    var previewNote = document.createElement('div');
    previewNote.style.marginBottom = '10px';
    previewNote.style.color = 'var(--color-subtle, #aaa)';
    previewNote.textContent = input.visibleOnly ? '模型预览沿用本轮显隐。' : '';
    if (results.length > 1) previewNote.textContent += '本轮所选涂装将分别写入各自的阶段图。';
    root.appendChild(previewNote);

    var alphaMismatchSources = results.filter(function (result) { return result.alphaMismatchPixels > 0; });
    if (alphaMismatchSources.length) {
        var alphaWarning = document.createElement('div');
        alphaWarning.style.color = 'var(--color-warning, #e0b14d)';
        alphaWarning.style.marginBottom = '10px';
        alphaWarning.textContent = alphaMismatchSources.length + ' 张替换涂装的透明区域与第一张源涂装不同；传播屏障按第一张源涂装计算。替换涂装仍按自身 alpha 保留透明像素。';
        root.appendChild(alphaWarning);
    }

    if (surface.occlusionChecked === false) {
        var occlusionWarning = document.createElement('div');
        occlusionWarning.style.color = 'var(--color-warning, #e0b14d)';
        occlusionWarning.style.marginBottom = '10px';
        occlusionWarning.textContent = '本次未检测被其他几何遮挡的内部面。模型若有重叠或埋入 Cube，内部棱边也可能影响损伤分布；请检查载具截图预览。';
        root.appendChild(occlusionWarning);
    }

    if (surface.overlapTexels) {
        var overlapWarning = document.createElement('div');
        overlapWarning.style.color = 'var(--color-warning, #e0b14d)';
        overlapWarning.style.marginBottom = '10px';
        overlapWarning.textContent = '检测到 ' + surface.overlapTexels + ' 个贴图像素被多个 Cube 面共用。'
            + (surface.visibilityOverlapTexels ? '其中 ' + surface.visibilityOverlapTexels + ' 个由本轮可见面与隐藏面共用；重新显示隐藏面后也会看到这些像素的结果。' : '');
        root.appendChild(overlapWarning);
    }

    results.forEach(function (result) {
        var section = document.createElement('section');
        section.style.padding = '6px 0';
        section.style.borderTop = '1px solid var(--color-border, #555)';
        var title = document.createElement('div');
        title.style.fontWeight = '600';
        title.textContent = result.sourceName + ' · ' + result.width + '×' + result.height;
        section.appendChild(title);
        var coverage = document.createElement('div');
        coverage.style.color = 'var(--color-subtle, #aaa)';
        coverage.textContent = '最终阶段覆盖 ' + result.stages[15].coveredPixels + ' 个像素';
        section.appendChild(coverage);
        root.appendChild(section);
    });
    return root;
}

function assertScopeUnchanged(visibleCubes) {
    if (!visibleCubes) return;
    var current = sampler.captureVisibleCubes();
    if (current.size !== visibleCubes.size || Array.from(current).some(function (cube) { return !visibleCubes.has(cube); })) {
        throw new Error('模型显隐在生成期间已变化，请重新预览。');
    }
}

function formFingerprint(values) {
    return JSON.stringify(values || {});
}

function beginGeneration(formData, formSpec, workflow) {
    var project = Project;
    var input = resolveGenerationInput(formData, formSpec);
    if (!input.settings.weatheringStrength && !input.settings.paintLossSourceDensity
        && !input.settings.corrosionSourceDensity) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var atlasTextures = input.sources.concat(input.maskSource ? [input.maskSource] : []);
    atlasTextures.forEach(function (texture) { checkAtlasCompatibility(input.reference, texture); });
    var first = input.sources[0].canvas;
    var stageBytes = first.width * first.height * 4;
    var estimatedBytes = stageBytes * ((generator.STAGE_COUNT + 1) * input.sources.length
        + (input.maskSource ? 1.25 : 0) + 5);
    if (estimatedBytes > MAX_OUTPUT_BYTES) {
        throw new Error('本次阶段贴图预计占用 ' + Math.ceil(estimatedBytes / 1048576)
            + ' MiB，超过首版 ' + Math.round(MAX_OUTPUT_BYTES / 1048576)
            + ' MiB 内存上限。请降低源图尺寸或减少涂装数量。');
    }

    var sources = readSourcePixels(input.sources);
    var geometrySources = [input.reference].concat(input.sources.filter(function (texture) {
        return texture !== input.reference && formSpec.faceCounts[texture.uuid];
    }));
    input.visibleCubes = input.visibleOnly ? sampler.captureVisibleCubes() : null;
    var surface = sampler.buildSurfaceMap(geometrySources, input.excludedMaterials, input.visibleCubes);
    var analysis = projectService.analyzeTargets(sources, input.writeMode);
    if (analysis.conflicts.length) throw new Error(analysis.conflicts.join('\n'));
    var scopeMask = readScopeMask(input.maskSource);

    var progress = progressDialog();
    var stopped = false;
    function shouldStop() {
        stopped = stopped || progress.isCancelled() || Project !== project || !progress.dialog.object.isConnected;
        return stopped;
    }
    function hideProgress() {
        if (progress.dialog.object.isConnected) progress.dialog.hide();
    }
    var generationSettings = Object.assign({}, input.settings, { shouldCancel: shouldStop, scopeMask: scopeMask });
    generator.generateAgingStagesAsync(sources, surface, generationSettings, function (value, name, stage) {
        progress.setProgress(value * 0.8, name, stage);
    })
        .then(async function (results) {
            if (shouldStop()) {
                hideProgress();
                if (workflow && workflow.onCancel) workflow.onCancel();
                return;
            }
            var modelPreviews = [];
            var modelPreviewError = '';
            assertScopeUnchanged(input.visibleCubes);
            if (input.writeMode === 'overlay') projectService.composeOverlayInPlace(results, analysis);
            try {
                progress.setProgress(0.8, '正在渲染载具预览…');
                modelPreviews = await renderVehiclePreviews(results, surface, project, shouldStop, function (done, total) {
                    assertScopeUnchanged(input.visibleCubes);
                    progress.setProgress(0.8 + done / total * 0.2, '正在渲染载具预览 · ' + done + '/' + total + ' 帧');
                }, sources[0]);
            } catch (e) {
                assertScopeUnchanged(input.visibleCubes);
                modelPreviewError = e && e.message ? e.message : String(e);
                log.warn('载具做旧预览截图失败', e);
                modelPreviews = renderFlatPreviews(sources[0], results[0]);
            }
            var canShowPreview = !shouldStop() && modelPreviews !== null;
            hideProgress();
            if (!canShowPreview) {
                if (workflow && workflow.onCancel) workflow.onCancel();
                return;
            }
            workflow.onPreview(results, input, surface, analysis, modelPreviews, modelPreviewError, project, formData);
        })
        .catch(function (e) {
            if (progress.isCancelled() || Project !== project) stopped = true;
            hideProgress();
            if (stopped) {
                if (workflow && workflow.onCancel) workflow.onCancel();
                return;
            }
            log.error('生成做旧贴图失败', e);
            showToast('生成失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
            if (workflow && workflow.onError) workflow.onError(e);
        });
}

function showAgingTextureDialog() {
    if (!Project || Project === 0) {
        showToast('请先打开 Blockbench 模型项目', 'warning');
        return;
    }
    if (typeof Cube === 'undefined' || !Cube.all || Cube.all.length === 0) {
        showToast('当前模型没有可采样的 Cube 几何', 'warning');
        return;
    }
    var options = sourceTextureOptions();
    if (options.error) {
        showToast(options.error, 'warning');
        return;
    }
    if (!options.outputTextures.length) {
        showToast('当前项目没有可用的目标涂装', 'warning');
        return;
    }
    options.manifest = projectService.getManifest();
    var formSpec = buildSettingsForm(options, dialogDraftsByProject.get(Project));
    try {
        var project = Project;
        var lastOutput = formSpec.form.outputTexture.value;
        var lastSource = formSpec.form.sourceTexture.value;
        var previewPanel = document.createElement('section');
        previewPanel.style.borderTop = '1px solid var(--color-border, #555)';
        previewPanel.style.marginTop = '10px';
        previewPanel.style.paddingTop = '10px';
        var previewStatus = document.createElement('div');
        previewStatus.style.marginBottom = '8px';
        previewStatus.style.color = 'var(--color-subtle, #aaa)';
        previewStatus.setAttribute('aria-live', 'polite');
        previewStatus.textContent = '当前配置尚无预览。';
        var previewContent = document.createElement('div');
        previewPanel.append(previewStatus, previewContent);

        var state = {
            preview: null,
            previewStale: true,
            generating: false,
        };

        function currentValues(values) {
            return settingsDialog && settingsDialog.getFormResult()
                ? settingsDialog.getFormResult() : (values || {});
        }

        function rememberForm(values) {
            if (Project !== project) return;
            var batchTextureIds = formSpec.candidates.filter(function (texture, index) {
                return values['source_' + index];
            }).map(function (texture) { return texture.uuid; });
            dialogDraftsByProject.set(project, {
                recipe: collectFormValues(values, formSpec.primaryTexture, [], formSpec.materialNames).recipe,
                scope: values.scope,
                writeMode: values.writeMode,
                outputTexture: values.outputTexture,
                sourceTexture: values.sourceTexture,
                batch: values.batch === true,
                batchTextureIds: batchTextureIds,
            });
        }

        function updateDialogButtons() {
            if (!settingsDialog || !settingsDialog.object) return;
            var buttons = settingsDialog.object.querySelectorAll('.button_bar button');
            if (buttons.length < 3) return;
            buttons[0].disabled = state.generating;
            buttons[1].disabled = !state.preview || state.previewStale || state.generating || Project !== project;
            if (state.preview) {
                var analysis = state.preview.analysis;
                var input = state.preview.input;
                var existingCount = analysis.plans.filter(function (plan) { return !!plan.existing; }).length;
                buttons[1].textContent = analysis.modified.length
                    ? (input.writeMode === 'overlay' ? '确认叠加' : '确认覆盖并替换')
                    : (existingCount ? (input.writeMode === 'overlay' ? '叠加到阶段图' : '替换整套阶段图') : '添加到贴图列表');
            }
        }

        function handleFormChange(values) {
            if (values.outputTexture !== lastOutput && values.sourceTexture === lastSource && lastSource === lastOutput) {
                lastSource = values.outputTexture;
                settingsDialog.setFormValues({ sourceTexture: lastSource }, false);
                if (settingsDialog.form && typeof settingsDialog.form.update === 'function') {
                    settingsDialog.form.update(Object.assign({}, values, { sourceTexture: lastSource }));
                }
            } else {
                lastSource = values.sourceTexture;
            }
            lastOutput = values.outputTexture;

            var latestValues = currentValues(values);
            if (state.preview) {
                state.previewStale = formFingerprint(latestValues) !== state.preview.fingerprint;
                if (!state.generating) previewStatus.textContent = state.previewStale
                    ? '参数已更改；当前预览已过期，请重新渲染后再写入。'
                    : '预览与当前参数一致。';
            }
            rememberForm(latestValues);
            updateDialogButtons();
        }

        function commitPreview() {
            if (!state.preview || state.generating) {
                showToast('请先渲染当前配置的预览。', 'warning');
                return false;
            }
            var latestValues = currentValues();
            if (Project !== project) {
                showToast('当前项目已切换，未写入做旧贴图。', 'warning');
                return false;
            }
            if (formFingerprint(latestValues) !== state.preview.fingerprint) {
                state.previewStale = true;
                previewStatus.textContent = '参数已更改；当前预览已过期，请重新渲染后再写入。';
                updateDialogButtons();
                showToast('参数已更改，请重新渲染预览。', 'warning');
                return false;
            }
            rememberForm(latestValues);
            var preview = state.preview;
            try {
                assertScopeUnchanged(preview.input.visibleCubes);
                preview.results.forEach(function (output, index) {
                    var target = preview.input.sources[index];
                    if (!project.textures.includes(target) || target.name !== output.sourceName
                        || (target.folder || '') !== output.sourceFolder
                        || target.canvas.width !== output.width || target.canvas.height !== output.height) {
                        throw new Error('目标涂装已变化，请重新预览。');
                    }
                });
                var result = projectService.commitGeneratedTextures(preview.results, {
                    allowOverwriteModified: preview.analysis.modified.length > 0,
                    settings: preview.input.settings,
                    recipe: preview.input.recipe,
                    writeMode: preview.input.writeMode,
                    expectedAnalysis: preview.analysis,
                    precomposed: true,
                });
                showToast('做旧贴图已加入纹理列表：新增 ' + result.created + '，更新 ' + result.updated + ' 张。', 'positive', 6000);
                return true;
            } catch (e) {
                log.error('提交做旧贴图失败', e);
                showToast('加入纹理列表失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
                return false;
            }
        }

        var settingsDialog = new Dialog({
            id: 'mm_aging_texture_settings',
            title: '生成做旧贴图',
            width: 880,
            form: formSpec.form,
            form_first: true,
            lines: [previewPanel],
            buttons: ['渲染预览', '确认写入', '关闭'],
            confirmIndex: 1,
            cancelIndex: 2,
            onFormChange: handleFormChange,
            onButton: function (button) {
                var values = currentValues();
                if (button === 0) {
                    if (Project !== project) {
                        showToast('当前项目已切换，请重新打开做旧设置。', 'warning');
                        return false;
                    }
                    if (state.generating) return false;
                    rememberForm(values);
                    state.generating = true;
                    state.previewStale = true;
                    previewStatus.textContent = '正在生成当前配置的预览…';
                    updateDialogButtons();
                    try {
                        beginGeneration(values, formSpec, {
                            onPreview: function (results, input, surface, analysis, modelPreviews, modelPreviewError, previewProject, formData) {
                                state.generating = false;
                                state.preview = {
                                    results: results,
                                    input: input,
                                    analysis: analysis,
                                    project: previewProject,
                                    fingerprint: formFingerprint(formData),
                                };
                                state.previewStale = Project !== project
                                    || formFingerprint(currentValues()) !== state.preview.fingerprint;
                                previewContent.replaceChildren(buildPreviewElement(
                                    results, surface, analysis, modelPreviews, modelPreviewError, input
                                ));
                                previewPanel.scrollIntoView({ block: 'start', behavior: 'smooth' });
                                previewStatus.textContent = state.previewStale
                                    ? '预览已生成，但配置期间有变化；重新渲染后才能写入。'
                                    : '预览与当前参数一致。';
                                updateDialogButtons();
                            },
                            onError: function () {
                                state.generating = false;
                                previewStatus.textContent = '渲染失败；调整参数后可重新渲染。';
                                updateDialogButtons();
                            },
                            onCancel: function () {
                                state.generating = false;
                                previewStatus.textContent = '预览已取消；可按当前参数重新渲染。';
                                updateDialogButtons();
                            },
                        });
                    } catch (e) {
                        state.generating = false;
                        previewStatus.textContent = '无法开始渲染；请检查当前设置。';
                        updateDialogButtons();
                        showToast(e && e.message ? e.message : String(e), 'error', 7000);
                    }
                    return false;
                }
                if (button === 1) return commitPreview();
                if (button === 2) rememberForm(values);
            },
        });
        settingsDialog.show();
        updateDialogButtons();
    } catch (e) {
        log.error('打开做旧贴图对话框失败', e);
        showToast('无法打开做旧贴图对话框: ' + (e && e.message ? e.message : String(e)), 'error');
    }
}

function showExportAgingTexturesDialog() {
    if (!Project || Project === 0) {
        showToast('请先打开 Blockbench 模型项目', 'warning');
        return;
    }
    var exportProject = Project;
    var sources;
    try {
        sources = projectService.collectGeneratedSources();
    } catch (e) {
        showToast(e && e.message ? e.message : String(e), 'warning');
        return;
    }
    if (!sources.length) {
        showToast('当前项目还没有生成做旧阶段贴图', 'warning');
        return;
    }

    var config = getConfig();
    var startPath = config && config.contentPackPath && config.namespace
        ? path.join(config.contentPackPath, config.namespace, 'textures')
        : undefined;
    var directory = Blockbench.pickDirectory({
        title: '选择 Machine-Max 阶段 PNG 输出目录',
        startpath: startPath,
        resource_id: 'mm_aging_texture_export',
    });
    if (!directory) return;

    var plan;
    try {
        plan = textureExport.planExport(directory, sources);
    } catch (e) {
        log.warn('阶段贴图导出预检失败', e);
        showToast('导出预检失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
        return;
    }
    if (!plan.files.length) {
        showToast('没有可导出的阶段贴图', 'warning');
        return;
    }

    var summary = document.createElement('div');
    summary.style.minWidth = '340px';
    summary.style.padding = '6px 2px';
    summary.textContent = '导出 ' + plan.files.length + ' 张当前画布 PNG 到 ' + plan.root
        + (plan.overwriteCount ? '；将覆盖 ' + plan.overwriteCount + ' 个已有文件。' : '。');
    new Dialog({
        id: 'mm_aging_texture_export_confirm',
        title: '导出做旧阶段贴图',
        lines: [summary],
        form: {
            linkTextures: { type: 'checkbox', label: '同时关联到工程贴图', value: false },
        },
        buttons: [plan.overwriteCount ? '确认覆盖并导出' : '导出 PNG', '取消'],
        onConfirm: function (values) {
            var linkTextures = values.linkTextures === true;
            var written;
            try {
                written = textureExport.writePlan(plan, linkTextures ? { linkProject: exportProject } : undefined);
            } catch (e) {
                log.error('写入做旧阶段 PNG 失败', e);
                showToast('导出失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
                return false;
            }
            var message = '已导出 ' + written.length + ' 张做旧阶段 PNG';
            if (linkTextures) {
                message += '并关联到工程贴图';
                if (!exportProject.saved) message += '。保存工程以保留关联';
            }
            showToast(message + '。', 'positive', 5000);
        },
    }).show();
}

module.exports = {
    showAgingTextureDialog: showAgingTextureDialog,
    showExportAgingTexturesDialog: showExportAgingTexturesDialog,
    _internals: {
        buildSettingsForm: buildSettingsForm,
        collectFormValues: collectFormValues,
        resolveSourceTextures: resolveSourceTextures,
        collectSelectedSources: collectSelectedSources,
        renderVehiclePreviews: renderVehiclePreviews,
        resolveGenerationInput: resolveGenerationInput,
        readScopeMask: readScopeMask,
        assertScopeUnchanged: assertScopeUnchanged,
    },
};
