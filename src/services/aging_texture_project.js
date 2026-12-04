'use strict';

var PROPERTY_NAME = 'machine_max_aging_textures';
var STAGE_COUNT = 16;
var UNDO_ASPECT = 'machine_max_aging_textures';
var UNDO_SNAPSHOT_KEY = '_machine_max_aging_texture_manifest';
var undoListeners = [];

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function emptyManifest() {
    return { version: 1, sources: {} };
}

function cloneManifest(manifest) {
    return JSON.parse(JSON.stringify(manifest || emptyManifest()));
}

function registerUndoHooks() {
    if (undoListeners.length) return true;
    if (typeof Blockbench === 'undefined' || typeof Blockbench.on !== 'function') return false;

    undoListeners.push(Blockbench.on('create_undo_save', function (data) {
        if (!data || !data.aspects || !data.aspects[UNDO_ASPECT] || !data.save || !Project || Project === 0) return;
        data.save[UNDO_SNAPSHOT_KEY] = {
            projectUuid: Project.uuid || '',
            manifest: cloneManifest(getManifest()),
        };
    }));
    undoListeners.push(Blockbench.on('load_undo_save', function (data) {
        var snapshot = data && data.save && data.save[UNDO_SNAPSHOT_KEY];
        if (!snapshot || !Project || Project === 0) return;
        if (snapshot.projectUuid && Project.uuid && snapshot.projectUuid !== Project.uuid) return;
        Project[PROPERTY_NAME] = cloneManifest(snapshot.manifest);
    }));
    return true;
}

function unregisterUndoHooks() {
    undoListeners.forEach(function (dispose) {
        if (typeof dispose === 'function') dispose();
    });
    undoListeners = [];
}

function registerProjectProperty() {
    if (typeof ModelProject === 'undefined' || !ModelProject.properties) return false;
    if (!ModelProject.properties[PROPERTY_NAME]) {
        var existing = (Project && Project !== 0) ? Project[PROPERTY_NAME] : null;
        new Property(ModelProject, 'object', PROPERTY_NAME, {
            default: emptyManifest(),
            exposed: false,
        });
        if (isObject(existing)) Project[PROPERTY_NAME] = existing;
    }
    registerUndoHooks();
    return true;
}

function getManifest() {
    if (!Project || Project === 0) throw new Error('请先打开 Blockbench 项目');
    if (!isObject(Project[PROPERTY_NAME]) || !isObject(Project[PROPERTY_NAME].sources)) {
        Project[PROPERTY_NAME] = emptyManifest();
    }
    return Project[PROPERTY_NAME];
}

function hashPixels(data, width, height) {
    var hash = 2166136261;
    hash = Math.imul(hash ^ (width >>> 0), 16777619);
    hash = Math.imul(hash ^ (height >>> 0), 16777619);
    for (var i = 0; i < data.length; i++) {
        hash = Math.imul(hash ^ data[i], 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function baseName(textureName) {
    var name = String(textureName || 'texture').replace(/\\/g, '/').split('/').pop();
    return name.replace(/\.[^.]+$/, '') || 'texture';
}

function stageName(sourceName, stage) {
    return baseName(sourceName) + '_wear_' + String(stage).padStart(2, '0');
}

function textureByUuid(uuid) {
    var textures = (Project && Project !== 0 && Array.isArray(Project.textures)) ? Project.textures : [];
    return textures.find(function (texture) { return texture && texture.uuid === uuid; }) || null;
}

function imageDataOf(texture) {
    if (!texture || !texture.canvas || !texture.ctx || texture.canvas.width < 1 || texture.canvas.height < 1) {
        throw new Error('生成贴图的画布尚未就绪');
    }
    return texture.ctx.getImageData(0, 0, texture.canvas.width, texture.canvas.height);
}

function analyzeTargets(sources, writeMode) {
    var manifest = cloneManifest(getManifest());
    var textures = (Project && Project !== 0 && Array.isArray(Project.textures)) ? Project.textures : [];
    var reservedNames = {};
    var plans = [];
    var modified = [];
    var conflicts = [];

    (sources || []).forEach(function (source) {
        if (!source || !source.uuid) {
            conflicts.push('源涂装缺少稳定 UUID');
            return;
        }
        var sourceRecord = manifest.sources[source.uuid];
        var outputs = sourceRecord && isObject(sourceRecord.outputs) ? sourceRecord.outputs : {};
        for (var stage = 1; stage <= STAGE_COUNT; stage++) {
            var name = stageName(source.name, stage);
            var folder = String(source.folder || '').replace(/\\/g, '/').toLowerCase();
            var lowerName = folder + '/' + name.toLowerCase();
            if (reservedNames[lowerName]) {
                conflicts.push('多张源涂装会生成同名贴图: ' + name);
                continue;
            }
            reservedNames[lowerName] = true;

            var previous = outputs[String(stage)];
            var existing = previous && previous.uuid ? textureByUuid(previous.uuid) : null;
            var sameName = textures.find(function (texture) {
                return texture && texture !== existing
                    && String(texture.folder || '').replace(/\\/g, '/').toLowerCase() === folder
                    && String(texture.name || '').replace(/\.png$/i, '').toLowerCase() === name.toLowerCase();
            }) || null;
            if (sameName && sameName !== existing) {
                conflicts.push('贴图列表中已有同名纹理，未确认其为生成结果: ' + name);
                continue;
            }
            var isModified = false;
            var currentHash = null;
            var pixelModified = false;
            if (existing) {
                try {
                    var current = imageDataOf(existing);
                    if (writeMode === 'overlay' && (current.width !== Number(source.width) || current.height !== Number(source.height))) {
                        conflicts.push('阶段贴图尺寸不一致，不能叠加: ' + name);
                    }
                    currentHash = hashPixels(current.data, current.width, current.height);
                    pixelModified = previous.retainsManualEdits === true || current.width !== Number(previous.width)
                        || current.height !== Number(previous.height)
                        || !previous.baselineHash
                        || currentHash !== previous.baselineHash;
                    isModified = pixelModified || existing.name !== name;
                } catch (e) {
                    isModified = true;
                    if (writeMode === 'overlay') conflicts.push('无法读取已有阶段贴图: ' + name);
                }
            }
            if (isModified) modified.push({ source: source, stage: stage, texture: existing, name: name });
            plans.push({
                source: source,
                stage: stage,
                name: name,
                previous: previous || null,
                existing: existing,
                modified: isModified,
                pixelModified: pixelModified,
                currentHash: currentHash,
                existingName: existing && existing.name,
                existingFolder: existing && existing.folder,
            });
        }
    });

    return { plans: plans, modified: modified, conflicts: conflicts };
}

function assertCurrentAnalysis(expected, actual) {
    if (!expected) return;
    if (expected.plans.length !== actual.plans.length || actual.plans.some(function (plan, index) {
        var prior = expected.plans[index];
        return plan.source.uuid !== prior.source.uuid || plan.stage !== prior.stage || plan.name !== prior.name
            || plan.source.folder !== prior.source.folder || plan.existing !== prior.existing
            || plan.currentHash !== prior.currentHash || plan.modified !== prior.modified
            || plan.existingName !== prior.existingName || plan.existingFolder !== prior.existingFolder;
    })) throw new Error('阶段贴图在预览期间有变化，请重新生成预览。');
}

function resolveResultPlans(results, analysis) {
    var lookup = new Map(analysis.plans.map(function (plan) { return [plan.source.uuid + ':' + plan.stage, plan]; }));
    var resultPlans = [];
    results.forEach(function (result) {
        if (!Array.isArray(result.stages) || result.stages.length !== STAGE_COUNT) throw new Error('做旧结果阶段不完整');
        result.stages.forEach(function (stage) {
            var key = result.sourceUuid + ':' + stage.stage;
            var plan = lookup.get(key);
            if (!plan || !stage.data || stage.data.length !== result.width * result.height * 4) {
                throw new Error('无效的阶段贴图: ' + stage.stage);
            }
            lookup.delete(key);
            resultPlans.push({ plan: plan, stage: stage });
        });
    });
    if (lookup.size) throw new Error('做旧结果未涵盖全部阶段');
    return resultPlans;
}

function composeOverlayInPlace(results, analysis) {
    if (analysis.conflicts.length) throw new Error(analysis.conflicts.join('\n'));
    var resultPlans = resolveResultPlans(results, analysis);
    resultPlans.forEach(function (entry) {
        var plan = entry.plan;
        if (!plan.existing) return;
        var old = imageDataOf(plan.existing);
        if (old.width !== Number(plan.source.width) || old.height !== Number(plan.source.height)
            || hashPixels(old.data, old.width, old.height) !== plan.currentHash) {
            throw new Error('已有阶段贴图发生变化，请重新生成预览: ' + plan.name);
        }
        var data = entry.stage.data;
        var covered = 0;
        for (var i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 0) {
                for (var channel = 0; channel < 4; channel++) data[i + channel] = old.data[i + channel];
            }
            if (data[i + 3]) covered++;
        }
        entry.stage.coveredPixels = covered;
    });
    return results;
}

function imageDataForCanvas(texture, stage, width, height, previousLayerId) {
    texture.canvas.width = width;
    texture.canvas.height = height;
    texture.ctx = texture.canvas.getContext('2d', { willReadFrequently: true });
    texture.width = width;
    texture.height = height;
    var image = texture.ctx.createImageData(width, height);
    image.data.set(stage.data);
    var resultLayer = null;
    if (texture.layers_enabled && Array.isArray(texture.layers) && typeof TextureLayer !== 'undefined') {
        var visible = texture.layers.filter(function (layer) { return layer.visible !== false; });
        if (visible.length === 1 && visible[0].uuid === previousLayerId) {
            resultLayer = visible[0];
        } else {
            texture.layers.forEach(function (layer) { layer.visible = false; });
            resultLayer = new TextureLayer({ name: '做旧合成结果' }, texture);
            texture.layers.push(resultLayer);
        }
        resultLayer.offset[0] = resultLayer.offset[1] = 0;
        resultLayer.scale[0] = resultLayer.scale[1] = 1;
        resultLayer.opacity = 100;
        resultLayer.blend_mode = 'default';
        resultLayer.setSize(width, height);
        resultLayer.ctx.putImageData(image, 0, 0);
        texture.selected_layer = resultLayer;
    } else {
        texture.ctx.putImageData(image, 0, 0);
    }
    texture.updateChangesAfterEdit();
    return resultLayer && resultLayer.uuid;
}

function commitGeneratedTextures(results, options) {
    options = options || {};
    var sources = (results || []).map(function (result) {
        return {
            uuid: result.sourceUuid,
            name: result.sourceName,
            folder: result.sourceFolder,
            width: result.width,
            height: result.height,
        };
    });
    var writeMode = options.writeMode;
    var analysis = analyzeTargets(sources, writeMode);
    if (analysis.conflicts.length) throw new Error(analysis.conflicts.join('\n'));
    assertCurrentAnalysis(options.expectedAnalysis, analysis);
    if (analysis.modified.length && options.allowOverwriteModified !== true) {
        throw new Error('部分阶段贴图已被手绘修改，须显式确认后才能覆盖');
    }
    resolveResultPlans(results, analysis);
    if (writeMode === 'overlay' && !options.precomposed) composeOverlayInPlace(results, analysis);

    var layered = typeof Format !== 'undefined' && Format && (Format.single_texture || Format.single_texture_default);
    var planByKey = {};
    analysis.plans.forEach(function (plan) { planByKey[plan.source.uuid + ':' + plan.stage] = plan; });
    var originalManifest = getManifest();
    var manifest = cloneManifest(originalManifest);
    var affected = [];
    var updated = [];
    var created = [];
    var prior = analysis.plans.filter(function (plan) { return plan.existing; }).map(function (plan) { return plan.existing; });

    var undoStarted = typeof Undo !== 'undefined' && Undo && typeof Undo.initEdit === 'function';
    var beforeAspects = { textures: prior, bitmap: true };
    beforeAspects[UNDO_ASPECT] = true;
    if (undoStarted) Undo.initEdit(beforeAspects);

    try {
        (results || []).forEach(function (result) {
            var outputs = {};
            result.stages.forEach(function (stage) {
                var plan = planByKey[result.sourceUuid + ':' + stage.stage];
                if (!plan) throw new Error('缺少阶段贴图计划: ' + stage.stage);
                var texture = plan.existing;
                if (!texture) {
                    texture = new Texture({
                        name: plan.name,
                        folder: result.sourceFolder || '',
                        render_mode: layered ? 'layered' : 'default',
                        // Keep the generated stages out of the viewport's stack until toggled on.
                        visible: !layered,
                    });
                    created.push(texture);
                } else {
                    updated.push(texture);
                    texture.name = plan.name;
                    texture.folder = result.sourceFolder || '';
                }
                var paintLayerId = imageDataForCanvas(texture, stage, result.width, result.height,
                    plan.previous && plan.previous.paintLayerId);
                if (!plan.existing) texture.add(false);
                affected.push(texture);
                outputs[String(stage.stage)] = {
                    uuid: texture.uuid,
                    name: plan.name,
                    width: result.width,
                    height: result.height,
                    baselineHash: hashPixels(stage.data, result.width, result.height),
                };
                if (paintLayerId) outputs[String(stage.stage)].paintLayerId = paintLayerId;
                if (writeMode === 'overlay' && plan.pixelModified) outputs[String(stage.stage)].retainsManualEdits = true;
            });
            manifest.sources[result.sourceUuid] = {
                sourceName: result.sourceName,
                sourceFolder: result.sourceFolder || '',
                width: result.width,
                height: result.height,
                settings: Object.assign({}, options.settings || {}),
                outputs: outputs,
            };
        });
        if (options.recipe) manifest.lastRecipe = JSON.parse(JSON.stringify(options.recipe));
        Project[PROPERTY_NAME] = manifest;
        if (undoStarted && typeof Undo.finishEdit === 'function') {
            var afterAspects = { textures: affected, bitmap: true };
            afterAspects[UNDO_ASPECT] = true;
            Undo.finishEdit('生成做旧阶段贴图', afterAspects);
        }
    } catch (e) {
        Project[PROPERTY_NAME] = originalManifest;
        if (undoStarted && typeof Undo.cancelEdit === 'function') {
            try { Undo.cancelEdit(true); } catch (cancelError) { /* Fall back to removing new textures below. */ }
        }
        created.forEach(function (texture) {
            if (Project.textures.includes(texture)) texture.remove(true);
        });
        throw e;
    }

    if ('saved' in Project) Project.saved = false;
    if (affected[0] && typeof affected[0].select === 'function') affected[0].select();
    return {
        created: created.length,
        updated: updated.length,
        modifiedOverwritten: analysis.modified.length,
        textures: affected,
    };
}

function collectGeneratedSources() {
    var manifest = getManifest();
    var textures = new Map((Project.textures || []).filter(Boolean).map(function (texture) {
        return [texture.uuid, texture];
    }));
    var sources = [];
    Object.keys(manifest.sources).forEach(function (sourceUuid) {
        var record = manifest.sources[sourceUuid];
        var outputs = record.outputs || {};
        var stages = Array.from({ length: STAGE_COUNT }, function (_, index) {
            var output = outputs[String(index + 1)];
            var texture = output && textures.get(output.uuid);
            return texture ? { texture: texture, output: output } : null;
        });
        if (!stages.some(Boolean)) return;
        sources.push({
            sourceUuid: sourceUuid,
            sourceName: record.sourceName,
            stages: stages,
        });
    });
    return sources;
}

module.exports = {
    PROPERTY_NAME: PROPERTY_NAME,
    STAGE_COUNT: STAGE_COUNT,
    registerProjectProperty: registerProjectProperty,
    registerUndoHooks: registerUndoHooks,
    unregisterUndoHooks: unregisterUndoHooks,
    getManifest: getManifest,
    hashPixels: hashPixels,
    stageName: stageName,
    analyzeTargets: analyzeTargets,
    assertCurrentAnalysis: assertCurrentAnalysis,
    composeOverlayInPlace: composeOverlayInPlace,
    commitGeneratedTextures: commitGeneratedTextures,
    collectGeneratedSources: collectGeneratedSources,
    _internals: {
        emptyManifest: emptyManifest,
        cloneManifest: cloneManifest,
        baseName: baseName,
        imageDataOf: imageDataOf,
        imageDataForCanvas: imageDataForCanvas,
        textureByUuid: textureByUuid,
    },
};
