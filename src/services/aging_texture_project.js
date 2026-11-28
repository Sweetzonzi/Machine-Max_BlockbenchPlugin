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

function analyzeTargets(sources) {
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
            var lowerName = name.toLowerCase();
            if (reservedNames[lowerName]) {
                conflicts.push('多张源涂装会生成同名贴图: ' + name);
                continue;
            }
            reservedNames[lowerName] = true;

            var previous = outputs[String(stage)];
            var existing = previous && previous.uuid ? textureByUuid(previous.uuid) : null;
            var sameName = textures.find(function (texture) {
                return texture && String(texture.name || '').toLowerCase() === lowerName;
            }) || null;
            if (sameName && sameName !== existing) {
                conflicts.push('贴图列表中已有同名纹理，未确认其为生成结果: ' + name);
                continue;
            }
            if (previous && previous.uuid && !existing && sameName) {
                conflicts.push('做旧记录指向的纹理已不存在，但同名纹理被其他资源占用: ' + name);
                continue;
            }

            var isModified = false;
            if (existing) {
                try {
                    var current = imageDataOf(existing);
                    var currentHash = hashPixels(current.data, current.width, current.height);
                    isModified = current.width !== Number(previous.width)
                        || current.height !== Number(previous.height)
                        || existing.name !== name
                        || !previous.baselineHash
                        || currentHash !== previous.baselineHash;
                } catch (e) {
                    isModified = true;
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
            });
        }
    });

    return { plans: plans, modified: modified, conflicts: conflicts };
}

function imageDataForCanvas(texture, stage, width, height) {
    texture.canvas.width = width;
    texture.canvas.height = height;
    texture.ctx = texture.canvas.getContext('2d', { willReadFrequently: true });
    texture.width = width;
    texture.height = height;
    var image = texture.ctx.createImageData(width, height);
    image.data.set(stage.data);
    texture.ctx.putImageData(image, 0, 0);
    texture.updateChangesAfterEdit();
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
    var analysis = analyzeTargets(sources);
    if (analysis.conflicts.length) throw new Error(analysis.conflicts.join('\n'));
    if (analysis.modified.length && options.allowOverwriteModified !== true) {
        throw new Error('部分阶段贴图已被手绘修改，须显式确认后才能覆盖');
    }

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
                imageDataForCanvas(texture, stage, result.width, result.height);
                if (!plan.existing) texture.add(false);
                affected.push(texture);
                outputs[String(stage.stage)] = {
                    uuid: texture.uuid,
                    name: plan.name,
                    width: result.width,
                    height: result.height,
                    baselineHash: hashPixels(stage.data, result.width, result.height),
                };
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
    return Object.keys(manifest.sources).map(function (sourceUuid) {
        var record = manifest.sources[sourceUuid];
        var sourceTexture = textureByUuid(sourceUuid);
        return {
            sourceUuid: sourceUuid,
            sourceName: sourceTexture ? sourceTexture.name : record.sourceName,
            sourceFolder: sourceTexture ? sourceTexture.folder : record.sourceFolder,
            outputs: record.outputs || {},
        };
    });
}

function inspectOutput(source, stage) {
    var manifest = getManifest();
    var record = manifest.sources[source.sourceUuid];
    var output = record && record.outputs ? record.outputs[String(stage)] : null;
    if (!output || !output.uuid) return null;
    var texture = textureByUuid(output.uuid);
    if (!texture) return null;
    return { source: source, stage: stage, texture: texture, output: output };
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
    commitGeneratedTextures: commitGeneratedTextures,
    collectGeneratedSources: collectGeneratedSources,
    inspectOutput: inspectOutput,
    _internals: {
        emptyManifest: emptyManifest,
        cloneManifest: cloneManifest,
        baseName: baseName,
        imageDataOf: imageDataOf,
        imageDataForCanvas: imageDataForCanvas,
        textureByUuid: textureByUuid,
    },
};
