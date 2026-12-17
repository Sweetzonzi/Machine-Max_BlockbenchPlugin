// 文件: src/ops/shared.js
// 用途: ops 层共用工具（OpResult 信封、路径/端口、整件写入）
// 所属模块: MachineMax Blockbench 插件
//
// 约定（docs/13 §6.2 / §12）：
//   - 第一参数永远是完整配置对象；
//   - 返回 OpResult，失败不抛异常；
//   - 内部统一 runConfigEdit，结构性动作 coalesce:false；
//   - 不落盘、不 toast、不刷新；只改配置。

'use strict';

var doc = require('../doc/index.js');
var keys = require('../doc/keys.js');
var ports = require('../doc/ports.js');
var naming = require('../core/naming.js');
var projectScale = require('../core/project_scale.js');
var { runConfigEdit } = require('../core/undo.js');
var { createLogger } = require('../utils/logger.js');

var log = createLogger('Ops');

function own(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function clone(v) {
    if (v === null || typeof v !== 'object') return v;
    return JSON.parse(JSON.stringify(v));
}

function makeError(path, code, expected, got, hint) {
    return {
        path: Array.isArray(path) ? path.slice() : [],
        code: code,
        expected: expected,
        got: got,
        hint: hint || '',
    };
}

function ok(data) {
    return Object.assign({ ok: true }, data || {});
}

function fail(error, errors, extra) {
    var result = Object.assign({ ok: false, error: error, errors: errors || [] }, extra || {});
    log.warn('操作失败：' + error);
    return result;
}

function fromDoc(result, fallback) {
    var errors = (result && result.errors) || [];
    var first = errors[0];
    return fail(first ? (first.hint || first.code) : (fallback || '配置操作失败'), errors);
}

/** 三类名字的中文标签（重名提示用） */
var NAME_LABELS = {
    connector: '连接点',
    interact_box: '交互区',
    subsystem: '子系统',
};

/**
 * Part 级重名检查：子系统 / 连接点 / 交互区的名字在**单变体内唯一**（跨全部子零件）。
 *
 * 上游解码期 `VariantAttr#validateUniqueNames` 遇到重名直接抛 `PackContentException`，
 * 那份零件定义在双端都不出现，所以写入前必须拦住：新增、导入、改名都走这一条。
 *
 * @param {object} variant
 * @param {string} name - 完整键（三类名字共用一套命名空间，跨种类也会撞）
 * @param {{subPartKey?:string, excludeKey?:string, path?:string[]}} [options]
 *   `subPartKey` + `excludeKey` 用于「正在编辑的自身」不算冲突
 * @returns {object|null} 冲突时返回可直接 return 的 OpResult 失败对象
 */
function checkPartUniqueName(variant, name, options) {
    options = options || {};
    var hit = naming.findNamedEntry(variant, name, {
        subPartKey: options.subPartKey,
        excludeKey: options.excludeKey,
    });
    if (!hit) return null;
    var label = NAME_LABELS[hit.kind] || '条目';
    return fail(label + ' "' + name + '" 与子零件 "' + hit.subPartKey + '" 内的同名条目冲突（名字在零件内唯一）', [makeError(
        options.path || [],
        'duplicate_name',
        '零件内唯一的名字',
        name,
        '换一个名字；模组侧按名在 Part 内寻址，重名会让这份零件定义在双端都失效')]);
}

function configOrNull(config) {
    return (config && typeof config === 'object') ? config : null;
}

/**
 * 本包的**导出命名空间**（`config.namespace`，缺失时回落 `machine_max`）。
 *
 * 它决定导出目录 `{包文件夹}/{ns}/`、图标资源地址与零件 ID 的翻译键前缀，
 * **不是**新建实体键名的默认命名空间——那条规则见 `defaultKeyNamespace()`。
 */
function namespaceOf(config) {
    return (config && typeof config.namespace === 'string' && config.namespace) || 'machine_max';
}

/**
 * 新建实体（子零件 / 连接点 / 交互区 / 子系统）的默认键命名空间。
 *
 * 与 `namespaceOf()` 有意分开：上游内容包把跨包共享的结构名字（挂点、轴、轮座、
 * 大多数子系统与交互区名）都放在 `machine_max` 下，译名由内置包的 lang 提供；
 * 只有本包专属的机构才用导出命名空间。所以新建一律先落 `machine_max`，作者在
 * 键名编辑器里可以改成导出命名空间或任一依赖命名空间。
 */
function defaultKeyNamespace() {
    return naming.DEFAULT_NAMESPACE;
}

function partOf(config, partId) {
    return config && config.parts && partId ? (config.parts[partId] || null) : null;
}

function variantOf(config, partId, variantName) {
    var part = partOf(config, partId);
    return part && part.variants && variantName ? (part.variants[variantName] || null) : null;
}

function subPartOf(config, partId, variantName, spKey) {
    var variant = variantOf(config, partId, variantName);
    return variant && variant.sub_parts && spKey ? (variant.sub_parts[spKey] || null) : null;
}

function setUiState(config, patch) {
    if (!config._uiState || typeof config._uiState !== 'object') {
        config._uiState = { activeMode: 'part', activePartId: '', activeVariantName: '' };
    }
    Object.keys(patch || {}).forEach(function (key) {
        config._uiState[key] = patch[key];
    });
    return config._uiState;
}

/** 走 reactivity 端口写入新增 key（Vue 2 需要 Vue.set）。 */
function setProp(obj, key, value) {
    var r = ports.get().reactivity;
    if (r && typeof r.set === 'function') return r.set(obj, key, value);
    obj[key] = value;
    return value;
}

/** 走 reactivity 端口删除 key。 */
function delProp(obj, key) {
    var r = ports.get().reactivity;
    if (r && typeof r.del === 'function') return r.del(obj, key);
    delete obj[key];
}

function validateKey(map, key, config, path) {
    var result = keys.validateMapKey(map, key, { namespace: namespaceOf(config) });
    if (result.ok) return null;
    return makeError(path || [map, key], result.code, result.expected, result.got, result.hint);
}

function markersPort() {
    var m = ports.get().markers;
    if (m && m.set && m.clear && m.clearScope) return m;
    return require('../core/element_markers.js');
}

function bonesPort() {
    return ports.get().bones;
}

/** 把 doc 错误转成 OpResult，并保留 path。 */
function finishProjection(projected, data) {
    if (!projected || !projected.ok) {
        return fail(
            (projected && projected.errors && projected.errors[0]
                && (projected.errors[0].hint || projected.errors[0].code)) || '整件写入失败',
            (projected && projected.errors) || [],
            {
                reset_fields: (projected && projected.reset_fields) || [],
                unresolved: (projected && projected.unresolved) || { config_refs: [], bones: [] },
                warnings: (projected && projected.warnings) || [],
            }
        );
    }
    return ok(Object.assign({
        path: projected.path,
        data: data || {},
        changed: true,
        reset_fields: projected.reset_fields || [],
        unresolved: projected.unresolved,
        unresolved_bones: (projected.unresolved && projected.unresolved.bones) || [],
        warnings: projected.warnings || [],
    }, projected.before !== undefined ? { before: projected.before, after: projected.after } : {}));
}

/**
 * 解析 import_* 的 mode（docs/12 §5.3）。
 *
 * `auto` / 省略：目标已存在 → replace，否则 create。
 * `reject` 与 create 同义（目标已存在即 duplicate_name）。
 * `rename` 需要 oldKey 命中旧节点，且新 key 未被占用。
 *
 * @returns {{ok:boolean, mode?:string, error?:string, errors?:Array}}
 */
function resolveImportMode(options, info) {
    options = options || {};
    info = info || {};
    var mode = options.mode;
    if (!mode || mode === 'reject') {
        mode = info.existing === undefined ? 'create' : 'replace';
    }

    if (mode === 'create') {
        if (info.existing !== undefined) {
            return fail('"' + info.newKey + '" 已存在', [makeError(
                info.path, 'duplicate_name', '不重复的 key', info.newKey,
                '改用 mode:"replace" 覆盖，或 mode:"rename" 改 key')]);
        }
        return { ok: true, mode: mode };
    }

    if (mode === 'rename') {
        if (!info.oldKey) {
            return fail('mode:"rename" 需要 old_key', [makeError(
                info.path, 'missing_required', 'old_key', '', '传已存在的旧 key')]);
        }
        if (info.oldExisting === undefined) {
            return fail('旧 key "' + info.oldKey + '" 不存在', [makeError(
                info.path, 'not_found', '已存在的旧 key', info.oldKey)]);
        }
        if (info.oldKey !== info.newKey && info.existing !== undefined) {
            return fail('"' + info.newKey + '" 已存在', [makeError(
                info.path, 'duplicate_name', '未被占用的新 key', info.newKey,
                '先删除或改用 replace')]);
        }
        return { ok: true, mode: mode };
    }

    return { ok: true, mode: 'replace' };
}

/** 把 projection.in 的结果落到配置树（整件通道）。 */
function applyProjection(config, path, definition, ctx, options) {
    options = options || {};
    // 信号目标按整个变体解析：投影前把兄弟子零件放进 ctx（读不到变体时为 null，退回本子零件）
    var siblings = doc.refs.siblingSubParts(config, path);
    if (siblings) ctx = Object.assign({}, ctx, { siblingSubParts: siblings });
    var projected = doc.projection.projectIn(definition, ctx);
    if (!projected.ok) return finishProjection(projected, options.data);

    var result;
    var renamedRefs = [];
    try {
        result = runConfigEdit(options.label || '导入配置', function () {
            var mp = markersPort();
            if (projected.markerCleanup && mp.clearScope) {
                mp.clearScope(config, projected.markerCleanup);
            }

            // mode:'rename'：先改写旧 key 的引用，再删旧节点，最后写新节点。
            // 不能走 doc.remove（它会清理引用，把重命名变成断链）。
            var newKey = path[path.length - 1];
            if (ctx.mode === 'rename' && ctx.oldKey && ctx.oldKey !== newKey) {
                if (ctx.kind === 'sub_part' || ctx.kind === 'subsystem') {
                    var renamed = doc.refs.renameRefs(config, {
                        kind: ctx.kind,
                        oldKey: ctx.oldKey,
                        newKey: newKey,
                        partId: ctx.partId,
                        variantName: ctx.variantName,
                        subPartKey: ctx.subPartKey,
                    });
                    renamedRefs = renamed.renamed || [];
                }
                var oldPath = path.slice(0, -1).concat(ctx.oldKey);
                var removedOld = doc.address.remove(config, oldPath, {});
                if (!removedOld.ok) {
                    var re = new Error('rename failed');
                    re._opResult = fromDoc(removedOld, '删除旧 key 失败');
                    throw re;
                }
            }

            var written = doc.write(config, path, projected.node, { allowMissingLeaf: true });
            if (!written.ok) {
                var e = new Error('write failed');
                e._opResult = fromDoc(written, '写入配置失败');
                throw e;
            }

            (projected.markerPlan || []).forEach(function (entry) {
                mp.set(config, entry.partId, entry.variantName, entry.uuid,
                    entry.type, entry.config_ref);
            });

            if (mp.recalc && ctx.kind !== 'subsystem') {
                if (ctx.kind === 'part' && projected.node.variants) {
                    Object.keys(projected.node.variants).forEach(function (vName) {
                        mp.recalc(config, ctx.partId, vName);
                    });
                } else if (ctx.kind === 'variant' || ctx.kind === 'sub_part') {
                    mp.recalc(config, ctx.partId, ctx.variantName);
                }
            }

            return { written: written };
        }, {
            strict: !!options.strict,
            coalesce: false,
            source: options.source || 'import',
            persist: options.persist !== false,
        });
    } catch (e) {
        if (e && e._opResult) return e._opResult;
        if (e && e.code) {
            return fail(e.message, [makeError(path, e.code,
                '可进入撤销栈的编辑', '', e.message)]);
        }
        log.error('applyProjection: 写入失败', e);
        return fail(e && e.message ? e.message : '写入配置失败', []);
    }

    var written = result && result.written;
    return ok({
        path: written ? written.path : (projected.path || path),
        data: options.data || {},
        changed: true,
        reset_fields: projected.reset_fields || [],
        cleaned_references: renamedRefs,
        unresolved: projected.unresolved,
        unresolved_bones: (projected.unresolved && projected.unresolved.bones) || [],
        warnings: projected.warnings || [],
        before: written ? written.before : undefined,
        after: written ? written.after : undefined,
    });
}

/**
 * 由 doc 返回的段数组判断节点 kind。
 * @returns {{kind:string, node:object, nodePath:string[], field:string}}
 */
function locateRecord(config, segments) {
    var node = config;
    var kind = 'config';
    var nodePath = [];
    var i = 0;
    var containers = {
        parts: 'part',
        variants: 'variant',
        sub_parts: 'sub_part',
        hit_boxes: 'hit_box',
        interact_boxes: 'interact_box',
        connectors: 'connector',
        subsystems: 'subsystem',
    };

    while (i < segments.length) {
        var seg = segments[i];
        if (node && typeof node === 'object' && !Array.isArray(node)
            && own(containers, seg) && i + 1 < segments.length
            && node[seg] && typeof node[seg] === 'object') {
            node = node[seg][segments[i + 1]];
            nodePath = nodePath.concat([seg, segments[i + 1]]);
            kind = containers[seg];
            i += 2;
            continue;
        }
        break;
    }

    return {
        kind: kind,
        node: node,
        nodePath: nodePath,
        field: segments[i],
        rest: segments.slice(i),
    };
}

/** 写入前惰性补 required-object 分组（overwrite / textures）。 */
function ensureParentObjects(config, segments) {
    for (var i = 0; i < segments.length - 1; i++) {
        var seg = segments[i];
        if (seg !== 'overwrite' && seg !== 'textures') continue;
        var ownerPath = segments.slice(0, i);
        var owner = config;
        for (var j = 0; j < ownerPath.length; j++) {
            owner = owner && owner[ownerPath[j]];
        }
        if (!owner || typeof owner !== 'object' || Array.isArray(owner)) continue;
        if (owner[seg] === null || typeof owner[seg] !== 'object' || Array.isArray(owner[seg])) {
            owner[seg] = {};
        }
        var cursor = owner[seg];
        for (var k = i + 1; k < segments.length - 1; k++) {
            var key = segments[k];
            if (cursor[key] === null || typeof cursor[key] !== 'object' || Array.isArray(cursor[key])) {
                cursor[key] = {};
            }
            cursor = cursor[key];
        }
    }
}

/** 校验写路径所在记录的值；只返回写路径前缀下的错误。 */
function validateWrite(config, segments, value) {
    // 根字段 namespace 不是任何 record 的字段，走不到下面的字段规格校验，
    // 但它是目录名（进 resource location），必须在写入前拦住非法值。
    if (segments.length === 1 && segments[0] === 'namespace') {
        if (typeof value !== 'string' || !keys.isValidNamespace(value)) {
            return [makeError(segments, 'invalid_format', '^[a-z0-9_-]+$', value,
                '命名空间是小写 ASCII 字母/数字/`_`/`-`，不能含点、空格或中文')];
        }
        return [];
    }

    // 根字段 scale 同样不在 record 里：它是无量纲等比倍率，模组侧按 float 解码，
    // 必须有限且严格大于零（零、负值、非数、无穷、下溢到零都会被拒绝）。
    if (segments.length === 1 && segments[0] === 'scale') {
        if (projectScale.scaleInvalidReason(value)) {
            return [makeError(segments, 'out_of_range',
                '有限且严格大于 0 的等比倍率', value,
                projectScale.describeScaleProblem(value))];
        }
        return [];
    }

    var located = locateRecord(config, segments);
    if (!located.node) {
        // set_node 新建 map 条目（如 subsystems.<new>）时，节点还不存在；
        // 仍按目标 kind 校验值，避免绕过 enum / range / 结构检查。
        if (located.rest.length === 0 && doc.fieldSpecs.isKnownKind(located.kind)
            && value && typeof value === 'object' && !Array.isArray(value)) {
            var fresh = doc.validate.validateValues(value, {
                kind: located.kind,
                typeId: located.kind === 'subsystem' ? value.type : undefined,
                path: segments,
                completeness: false,
            });
            return fresh.ok ? [] : (fresh.errors || []);
        }
        return [];
    }
    if (typeof located.node !== 'object') return [];
    var candidate = clone(located.node);
    var rest = located.rest;
    if (rest.length === 0) return [];

    ensureParentObjects(candidate, rest);
    var cursor = candidate;
    for (var i = 0; i < rest.length - 1; i++) {
        cursor = cursor && cursor[rest[i]];
    }
    if (!cursor || typeof cursor !== 'object') return [];
    if (Array.isArray(cursor) && /^\d+$/.test(rest[rest.length - 1])) {
        cursor[parseInt(rest[rest.length - 1], 10)] = clone(value);
    } else {
        cursor[rest[rest.length - 1]] = clone(value);
    }

    var typeId = located.kind === 'subsystem' ? candidate.type : undefined;
    var result = doc.validate.validateValues(candidate, {
        kind: located.kind,
        typeId: typeId,
        path: located.nodePath,
        completeness: false,
    });
    if (result.ok) return [];
    var prefix = segments;
    return result.errors.filter(function (e) {
        var p = e.path || [];
        for (var j = 0; j < prefix.length && j < p.length; j++) {
            if (String(prefix[j]) !== String(p[j])) return false;
        }
        return true;
    });
}

module.exports = {
    ok: ok,
    fail: fail,
    fromDoc: fromDoc,
    clone: clone,
    own: own,
    makeError: makeError,
    configOrNull: configOrNull,
    namespaceOf: namespaceOf,
    defaultKeyNamespace: defaultKeyNamespace,
    partOf: partOf,
    variantOf: variantOf,
    subPartOf: subPartOf,
    setUiState: setUiState,
    setProp: setProp,
    delProp: delProp,
    validateKey: validateKey,
    checkPartUniqueName: checkPartUniqueName,
    markersPort: markersPort,
    bonesPort: bonesPort,
    applyProjection: applyProjection,
    finishProjection: finishProjection,
    resolveImportMode: resolveImportMode,
    locateRecord: locateRecord,
    validateWrite: validateWrite,
    ensureParentObjects: ensureParentObjects,
};
