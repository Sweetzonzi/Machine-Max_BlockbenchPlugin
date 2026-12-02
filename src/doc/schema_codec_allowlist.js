// 文件: src/doc/schema_codec_allowlist.js
// 用途: schema ↔ Codec 差异的显式登记（docs/13 §5.2.2）
// 所属模块: MachineMax Blockbench 插件
//
// 五段分开：类型缺口 / 字段缺口 / 多余字段 / 约束差异 / 解码宽容。
// 测试会校验每条引用的字段真实存在，过期条目失败。
//
// P1 仅登记真实缺口；D12（P2）补齐后必须删除 missing_fields，D13 补齐后
// 删除 missing_types，D18（P2）删除 WIP 类型后删除 extra_types。
// D13 已完成：track_controller / track_drive 已进 Codec 与 registry，missing_types 为空。

'use strict';

module.exports = {
    // 1) 类型集合缺口：Codec 缺、schema 有（D13 补齐后为空）
    missing_types: [],

    // 2) 类型集合多余：Codec 有、schema 没有（D18 的 5 个 WIP 类型已删除）
    extra_types: [],

    // 3) 字段集合缺口：Codec 缺字段
    //    D12 已补 hit_box.module、launcher.fire_animation 与 weapon_controller 的
    //    3 个 HUD layout 字段；seat 的 3 个安装级覆盖已在 SeatCodec 补齐。
    //    仅剩 part.type 一个常量判别字段。
    missing_fields: [
        {
            kind: 'part',
            field: 'type',
            owner: '上游 8a027167',
            why: 'part_definition_schema 新增 type=const regular（default regular，非 required）。'
                + '插件只编辑 regular 零件，省略即默认值，不把该常量写进工程配置。',
        },
        {
            kind: 'variant',
            field: 'scale',
            owner: '插件工程级缩放（config.scale）',
            why: '变体 scale 由导出生成器按工程级倍率统一写入导出副本，不存进插件内部配置：'
                + '工程里只有 config.scale 一个有效值，避免逐变体 / 逐 Part 的分叉。'
                + '导入数据里的 scale 仍由 field_specs 校验（number、> 0），由导入流程统一收敛。',
        },
    ],

    // 4) 字段集合多余：Codec 有、schema 没有的运行时字段（容器除外）
    extra_fields: [],

    // 5) 同一字段的约束差异：字段存在，但类型/required/enum/结构不同
    constraint_diffs: [
        { kind: 'hit_box', field: 'type', schema: 'enum', codec: 'string', enforcedBy: 'field_specs.enum' },
        { kind: 'hit_box', field: 'overwrite', schema: 'object(physics/armor/sounds)', codec: 'any.nullable', enforcedBy: 'field_specs.object' },
        { kind: 'connector', field: 'overwrite', schema: 'object(11)', codec: 'any.nullable', enforcedBy: 'field_specs.object' },
        { kind: 'connector', field: 'definition', schema: 'required', codec: "default('')", enforcedBy: 'collectIssues' },
        { kind: 'sub_part', field: 'hit_boxes', schema: 'required+minProperties', codec: 'map', enforcedBy: 'collectIssues' },
        { kind: 'subsystem', field: 'locator', types: ['machine_max:light'], schema: 'required', codec: "default('')", enforcedBy: 'field_specs.completeness' },
        // basic_ai 的目标关系表：Codec 只保证是对象（键 → 任意 JSON），
        // 允许的键与每支的必填参数由 field_specs 执行（规则项是 type 判别的五支
        // oneOf，未知 type / 缺参数 / 参数叠加都会被拦）。
        // 瞄准输出 aim_outputs 已是 map<string, string[]>，与 schema 同形，不再登记差异。
        { kind: 'subsystem', field: 'orient', types: ['machine_max:basic_ai'], schema: 'object(target_relations oneOf×5)', codec: 'map<string, any>', enforcedBy: 'field_specs.object' },
        { kind: 'sub_part', field: 'hydrodynamics', schema: 'default {""}', codec: 'default {}', enforcedBy: 'decode_tolerance' },
    ],

    // 6) decode 比 schema 宽松、但 encode 不会产出非法 JSON 的字段
    decode_tolerance: [
        { kind: 'interact_box', field: 'signal_targets', why: 'missing → {}，encode 始终输出' },
        { kind: 'sub_part', field: 'hydrodynamics', why: 'missing → {}，导出省略等价默认值' },
    ],

    // 7) 全局例外：schema 的 additionalProperties:false 不由 Codec 执行
    unknown_fields: 'preserve',
};
