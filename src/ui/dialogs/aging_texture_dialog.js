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

    return {
        primaryTexture: primaryTexture,
        candidates: candidates,
        selectedIsMapped: selectedIsMapped,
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

function buildSettingsForm(options) {
    options = options || sourceTextureOptions();
    var primary = options.primaryTexture;
    var primaryCount = primary ? (options.inspection.faceCounts[primary.uuid] || 0) : 0;
    var primaryDimensions = primary
        ? (primary.canvas && primary.canvas.width || primary.width || 0)
            + '×' + (primary.canvas && primary.canvas.height || primary.height || 0)
        : '';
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
        seed: { type: 'text', label: '随机种子', value: String(Date.now()), description: '相同 seed 与几何会复用同一损伤分布' },
        weatheringStrength: { type: 'range', label: '涂层风化', value: 24, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '褪色与失饱和强度' },
        paintLossSourceDensity: { type: 'range', label: '掉漆量', value: 28, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '控制独立掉漆源点数量；单点颜色与扩散半径固定' },
        corrosionSourceDensity: { type: 'range', label: '锈蚀量', value: 24, min: 0, max: 100, step: 1, force_step: true, editable_range_label: true, description: '控制独立锈蚀源点数量；单点颜色与扩散半径固定' },
        diffusionSpeed: { type: 'range', label: '扩散速度', value: 100, min: 25, max: 200, step: 1, force_step: true, editable_range_label: true, description: '控制掉漆与锈蚀沿模型表面的扩散速率；会改变各阶段及最终覆盖范围' },
        rustMaturationSpeed: { type: 'range', label: '锈蚀成熟速度', value: 100, min: 25, max: 200, step: 1, force_step: true, editable_range_label: true, description: '控制锈点到达后从浅锈变为深锈的速度，不改变覆盖范围' },
    };
    options.candidates.forEach(function (texture, index) {
        var count = options.inspection.faceCounts[texture.uuid] || 0;
        var dimensions = (texture.canvas && texture.canvas.width || texture.width || 0)
            + '×' + (texture.canvas && texture.canvas.height || texture.height || 0);
        form['source_' + index] = {
            type: 'checkbox',
            label: '追加替换涂装：' + (texture.name || '未命名贴图') + ' · ' + dimensions + ' · Cube 面 ' + count,
            value: false,
        };
    });
    var materialNames = Object.keys(options.inspection.materialNames || {}).sort();
    materialNames.forEach(function (name, index) {
        form['exclude_material_' + index] = {
            type: 'checkbox',
            label: '排除材质：' + name,
            value: false,
        };
    });
    return {
        form: form,
        primaryTexture: options.primaryTexture,
        candidates: options.candidates,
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
            data: image.data.slice(),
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
    var settings = {
        seed: String(formData.seed == null ? '0' : formData.seed).trim() || '0',
        weatheringStrength: Math.max(0, Math.min(100, Number(formData.weatheringStrength) || 0)) / 100,
        paintLossSourceDensity: Math.max(0, Math.min(100, Number(formData.paintLossSourceDensity) || 0)) / 100,
        corrosionSourceDensity: Math.max(0, Math.min(100, Number(formData.corrosionSourceDensity) || 0)) / 100,
        diffusionSpeed: diffusionSpeed / 100,
        rustMaturationSpeed: rustMaturationSpeed / 100,
    };
    return { sources: sources, excludedMaterials: excludedMaterials, settings: settings };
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

async function renderVehiclePreviews(results, surface, project, shouldStop, onProgress) {
    var referenceIds = {};
    (surface.referenceTextureIds || []).forEach(function (uuid) { referenceIds[uuid] = true; });
    var projectTextures = project.textures || [];
    var overlays = results.filter(function (result) { return !!referenceIds[result.sourceUuid]; }).map(function (result) {
        var texture = projectTextures.find(function (item) { return item && item.uuid === result.sourceUuid; });
        if (!texture) throw new Error('模型预览找不到源涂装: ' + (result.sourceName || result.sourceUuid));
        return { result: result, texture: texture };
    });
    if (!overlays.length) throw new Error('当前模型没有绑定所选的源涂装');

    function capture() { return iconGenerator.renderProjectScreenshot({ outputSize: 512 }); }

    var frames = [];
    var total = generator.STAGE_COUNT + 1;
    for (var stageNumber = 0; stageNumber < total; stageNumber++) {
        // Yield only between frames: the temporary layer and scene must be restored synchronously.
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
        if (shouldStop()) return null;
        if (stageNumber === 0) {
            frames.push(capture());
        } else {
            var stageOverlays = overlays.map(function (entry) {
                return {
                    texture: entry.texture,
                    data: entry.result.stages[stageNumber - 1].data,
                    width: entry.result.width,
                    height: entry.result.height,
                };
            });
            frames.push(texturePreview.withOverlayLayers(stageOverlays, capture));
        }
        onProgress(frames.length, total);
    }
    return frames;
}

function buildPreviewElement(results, surface, modifiedCount, modelPreviews, modelPreviewError) {
    var root = document.createElement('div');
    root.style.maxHeight = '68vh';
    root.style.overflow = 'auto';
    root.style.padding = '4px';

    var summary = document.createElement('div');
    summary.style.marginBottom = '10px';
    summary.style.fontWeight = '600';
    summary.textContent = surface.faceCount + ' 个 Cube 面 · ' + surface.mappedTexels + ' 个 UV 像素 · '
        + 'Blockbench 标称 ' + surface.textureResolutionScale.toFixed(0) + 'x · 面级实测中位 '
        + surface.medianPixelDensity.toFixed(2) + ' px/模型单位 · '
        + results.length + ' 张涂装 · 每张 16 阶段';
    root.appendChild(summary);

    if (modifiedCount) {
        var warning = document.createElement('div');
        warning.style.color = 'var(--color-error, #ef7777)';
        warning.style.marginBottom = '10px';
        warning.textContent = '检测到 ' + modifiedCount + ' 张已编辑的生成贴图；确认后会以本次生成结果覆盖这些手绘修改。';
        root.appendChild(warning);
    }

    var previewHeading = document.createElement('div');
    previewHeading.style.marginBottom = '6px';
    previewHeading.style.fontWeight = '600';
    previewHeading.textContent = '模型渲染预览 · 当前模型已绑定的源涂装';
    root.appendChild(previewHeading);

    if (modelPreviewError) {
        var modelWarning = document.createElement('div');
        modelWarning.style.color = 'var(--color-warning, #e0b14d)';
        modelWarning.style.marginBottom = '10px';
        modelWarning.textContent = '无法生成载具截图：' + modelPreviewError;
        root.appendChild(modelWarning);
    } else {
        root.appendChild(buildStageViewer(modelPreviews));
    }

    var previewNote = document.createElement('div');
    previewNote.style.marginBottom = '10px';
    previewNote.style.color = 'var(--color-subtle, #aaa)';
    var referenceIds = {};
    (surface.referenceTextureIds || []).forEach(function (uuid) { referenceIds[uuid] = true; });
    var boundSourceCount = results.filter(function (result) { return !!referenceIds[result.sourceUuid]; }).length;
    previewNote.textContent = boundSourceCount < results.length
        ? '截图显示当前模型中已绑定的 ' + boundSourceCount + ' 张所选源涂装；未绑定的替换涂装仍会生成贴图。'
        : '截图使用等距视角；做旧效果通过 Blockbench 原生贴图图层临时叠加，模型 UV 与源贴图绑定保持不变。';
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
        overlapWarning.textContent = '检测到 ' + surface.overlapTexels + ' 个贴图像素位置在同一涂装内被多个 Cube 面共用。参与生成的面按采样顺序后写覆盖先写；共用面的最终贴图像素相同，材质排除也无法将共享像素拆开。';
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

function showPreviewDialog(results, settings, surface, analysis, modelPreviews, modelPreviewError, project) {
    var root = buildPreviewElement(results, surface, analysis.modified.length, modelPreviews, modelPreviewError);
    var existingCount = analysis.plans.filter(function (plan) { return !!plan.existing; }).length;
    var actionLabel = analysis.modified.length
        ? '覆盖手绘修改并更新'
        : (existingCount ? '更新生成贴图' : '添加到贴图列表');
    var dialog = new Dialog({
        id: 'mm_aging_texture_preview',
        title: '做旧贴图预览',
        width: 880,
        lines: [root],
        buttons: [actionLabel, '取消'],
        onButton: function (button) {
            if (button !== 0) return;
            if (Project !== project) {
                showToast('当前项目已切换，未写入做旧贴图。', 'warning');
                return;
            }
            try {
                var result = projectService.commitGeneratedTextures(results, {
                    allowOverwriteModified: analysis.modified.length > 0,
                    settings: settings,
                });
                showToast('做旧贴图已加入纹理列表：新增 ' + result.created + '，更新 ' + result.updated + ' 张。', 'positive', 6000);
            } catch (e) {
                log.error('提交做旧贴图失败', e);
                showToast('加入纹理列表失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
                return false;
            }
        },
    });
    dialog.show();
}

function beginGeneration(formData, formSpec) {
    var project = Project;
    var input = collectFormValues(formData, formSpec.primaryTexture, formSpec.candidates, formSpec.materialNames);
    if (!input.settings.weatheringStrength && !input.settings.paintLossSourceDensity
        && !input.settings.corrosionSourceDensity) {
        throw new Error('至少将一项做旧强度设为大于 0');
    }

    var sources = readSourcePixels(input.sources);
    var first = sources[0];
    var estimatedBytes = first.width * first.height * 4 * generator.STAGE_COUNT * sources.length;
    if (estimatedBytes > MAX_OUTPUT_BYTES) {
        throw new Error('本次阶段贴图预计占用 ' + Math.ceil(estimatedBytes / 1048576)
            + ' MiB，超过首版 ' + Math.round(MAX_OUTPUT_BYTES / 1048576)
            + ' MiB 内存上限。请降低源图尺寸或减少涂装数量。');
    }

    var surface = sampler.buildSurfaceMap(input.sources, input.excludedMaterials);
    var analysis = projectService.analyzeTargets(input.sources);
    if (analysis.conflicts.length) throw new Error(analysis.conflicts.join('\n'));

    var progress = progressDialog();
    var stopped = false;
    function shouldStop() {
        stopped = stopped || progress.isCancelled() || Project !== project || !progress.dialog.object.isConnected;
        return stopped;
    }
    function hideProgress() {
        if (progress.dialog.object.isConnected) progress.dialog.hide();
    }
    var generationSettings = Object.assign({}, input.settings, { shouldCancel: shouldStop });
    generator.generateAgingStagesAsync(sources, surface, generationSettings, function (value, name, stage) {
        progress.setProgress(value * 0.8, name, stage);
    })
        .then(async function (results) {
            if (shouldStop()) {
                hideProgress();
                return;
            }
            var modelPreviews = [];
            var modelPreviewError = '';
            try {
                progress.setProgress(0.8, '正在渲染载具预览…');
                modelPreviews = await renderVehiclePreviews(results, surface, project, shouldStop, function (done, total) {
                    progress.setProgress(0.8 + done / total * 0.2, '正在渲染载具预览 · ' + done + '/' + total + ' 帧');
                });
            } catch (e) {
                modelPreviewError = e && e.message ? e.message : String(e);
                log.warn('载具做旧预览截图失败', e);
            }
            var canShowPreview = !shouldStop() && modelPreviews !== null;
            hideProgress();
            if (!canShowPreview) return;
            showPreviewDialog(results, input.settings, surface, analysis, modelPreviews, modelPreviewError, project);
        })
        .catch(function (e) {
            if (progress.isCancelled() || Project !== project) stopped = true;
            hideProgress();
            if (stopped) return;
            log.error('生成做旧贴图失败', e);
            showToast('生成失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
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
    var formSpec = buildSettingsForm(options);
    try {
        new Dialog({
            id: 'mm_aging_texture_settings',
            title: '生成做旧贴图',
            width: 720,
            form: formSpec.form,
            onConfirm: function (formData) {
                try {
                    beginGeneration(formData, formSpec);
                } catch (e) {
                    showToast(e && e.message ? e.message : String(e), 'error', 7000);
                    return false;
                }
            },
        }).show();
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
    var dialog = new Dialog({
        id: 'mm_aging_texture_export_confirm',
        title: '导出做旧阶段贴图',
        lines: [summary],
        buttons: [plan.overwriteCount ? '确认覆盖并导出' : '导出 PNG', '取消'],
        onButton: function (button) {
            if (button !== 0) return;
            try {
                var written = textureExport.writePlan(plan);
                dialog.hide();
                showToast('已导出 ' + written.length + ' 张做旧阶段 PNG。', 'positive', 5000);
            } catch (e) {
                log.error('写入做旧阶段 PNG 失败', e);
                showToast('导出失败: ' + (e && e.message ? e.message : String(e)), 'error', 7000);
            }
        },
    });
    dialog.show();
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
    },
};
