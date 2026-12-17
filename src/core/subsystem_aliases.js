/**
 * subsystem_aliases.js — 子系统类型与内置定义的遗留 ID 映射（纯数据）
 *
 * Machine-Max 35f28e65e 把履带驱动统一为 track_driver。模组侧保留
 * machine_max:track_drive 作为只用于解码的类型别名，写出时一律给规范 ID。
 * 插件在工程加载与 decode 入口做同样的归一化，避免旧工程或旧内容包被误判成
 * 未知类型；内置定义 track_drive_heavy 同时更名为 track_driver_heavy，旧工程与
 * 旧内容引用内置型号时由加载归一化或 TrackDriverCodec 迁到新 ID，自定义 ID 不改写。
 */
'use strict';

var LEGACY_SUBSYSTEM_TYPE_ALIASES = Object.freeze({
    'machine_max:track_drive': 'machine_max:track_driver',
});

var LEGACY_SUBSYSTEM_DEFINITION_ALIASES = Object.freeze({
    'machine_max:track_drive_heavy': 'machine_max:track_driver_heavy',
});

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 遗留类型 ID → 规范类型 ID；已是规范值或未知值原样返回。 */
function canonicalSubsystemType(typeId) {
    return typeof typeId === 'string' && hasOwn(LEGACY_SUBSYSTEM_TYPE_ALIASES, typeId)
        ? LEGACY_SUBSYSTEM_TYPE_ALIASES[typeId]
        : typeId;
}

/** 已更名的内置子系统定义 ID → 新 ID；其余定义 ID（含自定义包）原样返回。 */
function canonicalSubsystemDefinitionId(definitionId) {
    return typeof definitionId === 'string' && hasOwn(LEGACY_SUBSYSTEM_DEFINITION_ALIASES, definitionId)
        ? LEGACY_SUBSYSTEM_DEFINITION_ALIASES[definitionId]
        : definitionId;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        LEGACY_SUBSYSTEM_TYPE_ALIASES: LEGACY_SUBSYSTEM_TYPE_ALIASES,
        LEGACY_SUBSYSTEM_DEFINITION_ALIASES: LEGACY_SUBSYSTEM_DEFINITION_ALIASES,
        canonicalSubsystemType: canonicalSubsystemType,
        canonicalSubsystemDefinitionId: canonicalSubsystemDefinitionId,
    };
}
