#!/usr/bin/env node
/**
 * gen-field-specs.js — 从 vendored builtin schema 生成 src/doc/field_specs.generated.js
 *
 * 用法:
 *   node scripts/gen-field-specs.js             # 生成
 *   node scripts/gen-field-specs.js --check     # 只检查生成物是否过期，退出码 1 表示过期
 *   node scripts/gen-field-specs.js --stdout    # 输出到 stdout，不写文件
 *   node scripts/gen-field-specs.js --source <schemas 目录>
 *
 * 设计约束:
 *   - 只读 vendored 快照，不读兄弟仓库；构建可复现
 *   - 只用 fs/path/crypto，无第三方依赖
 *   - Codec 不参与生成；差异由 schema_codec_allowlist.js 单独登记
 *   - 输出不含时间戳，重复运行逐字节一致
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO_ROOT = path.resolve(__dirname, '..');
const SCHEMA_REL = path.join('src', 'builtin', 'builtin', 'machine_max', 'docs', 'en_us', 'schemas');
const OUTPUT_REL = path.join('src', 'doc', 'field_specs.generated.js');
const DEFAULT_SOURCE = path.join(REPO_ROOT, SCHEMA_REL);
const OUTPUT = path.join(REPO_ROOT, OUTPUT_REL);

// vendored 快照的溯源 commit；同步 schema 时与 docs/13 §3.2 一起更新。
// 内容真值以 source_sha256 为准。历次溯源：
//   52745d74 — fitting 顶层 `sounds` 块移除，履带命中音改由 material / overwrite.sounds
//              合并后取值（属 fitting 数据模型，不进 field_specs）；三处中英分歧收敛
//              （material_attr.rolling_friction 的无量纲 C_rr 与默认 0.02、view_attr.yaw_limit
//              英文默认 90、wheel_driver 中文侧补 additionalProperties:false）；
//              commander_sight_dual_stb.discovery_inputs 在 c3d61f3a 由 gunner_sight 改为
//              commander_sight，车长镜只由车长座握手可见。
//   8223ead4 — sub_part 新增 collide_in_assembly；连接点 collide_between_parts 移除。
//   8fd4b519 — sub_part.block_collision 扩为 true/false/ground/ground_hard。
//   fa593c2e — sub_part.block_collision 为 true/false/ground：台阶立面的抬升归 climb_assist
//              （ground + climb_assist 承担原 ground_hard 的行为），collision_height 只在
//              ground 下生效；field_specs 的该字段随之为三项，block_collision /
//              climb_assist / collision_height 的 description 一并重写。
//   b69ae014 — fitting 新增 tags（创造页类别/系列）与 link_bones（逐节骨骼名）；hit_box_attr
//              新增 lockable（真值默认 false）；projectile.external 的 thrust 元素新增
//              propellant_mass，mass 的口径写明"不含推进剂"。三处里只有 lockable 是实例
//              可编辑字段，field_specs 因此只多这一项（fitting 与 projectile 都不进 SPECS）。
//   2829863a — 装弹机拆分：regen_loader 退役，改为 regen_ammo_rack（再生弹药架，交付规格
//              belt_definition 取代 projectile_types / belt_label）、ammo_rack（物品弹药架）
//              与 ammo_loader（自动装弹机）；提交边由发射器发起发现，launcher 因此多出
//              ammo_discovery_targets，送弹频道 ammo_inputs 由型号侧的 single_round_loading
//              取代。hit_box.overwrite.sounds 改引用 material_sound_override（多出 fmod.bank）。
//              实例可编辑字段的增删即上面四项；sounds.fmod 只出现在型号静态属性里。
//   81cc0478 — 在 HEAD 基础上带了上游未提交的工作树改动：
//              1) 子系统类型 machine_max:lighting 改名 machine_max:light（schema 文件
//                 lighting_*_attr → light_*_attr，字段仍是 definition / locator）；
//              2) 装填人员握手字段去前缀：launcher / ammo_loader 的
//                 reload_operator_discovery_targets / reload_operator_time_multipliers
//                 改名为 loader_discovery_targets / loader_time_multipliers，
//                 seat 的 reload_operator_discovery_inputs 改名 loader_discovery_inputs；
//              3) seat 新增安装级 interact_inputs（追加的交互输入频道，与型号定义的
//                 interact_inputs 取并集）；4) control_groups 由 4 增至 7（民用/MTLB 控制组），
//                 builtin lang 补入新词条。field_specs 的可编辑字段因此少了 3 个旧名、
//                 多出 3 个新名 + seat.interact_inputs。
//   8e9a5263 — 上游把这几项一并提交，快照自此与 HEAD 逐文件一致（无工作树差异）：
//              1) interact_box.condition 由逻辑枚举（AND/OR/NAND/NOR/XOR/XNOR，默认 NOR）
//                 改成 MoLang 门控表达式（求值 > 0 表示可用，默认 true）——枚举从
//                 field_specs 里消失，该字段不再是 schema ↔ Codec 的约束差异；
//              2) 型号静态属性的 sounds 子块统一去掉 _sounds / _sound 后缀：
//                 ammo_loader / launcher 的 progress_sounds → progress、
//                 human_progress_sounds → human_progress，engine / motor 的
//                 working_sounds → working；launcher 另补 sounds.fire / cease_fire / shell
//                 与 barrel.durability_weight；
//              3) turret_driver 型号补 sounds.turn（OGG 兜底）与 sounds.fmod
//                 （horizontal / vertical 两条轴的持续事件），新增手摇型号
//                 basic_manual_azimuth_driver / basic_manual_elevation_driver；
//              4) fitting 顶层补 fmod（bank + roll / screech 两层履带音），
//                 projectile.sounds 的说明改为"占位、暂无消费方"。
//              field_specs 只认实例可编辑字段，这一批的净变化只有 condition 的枚举消失。
//   e48a275c — 内容包按 builtin → kit → 车包三层拆分后，座位 / 瞄具 / 爆反 / 控制组条目
//              收进 machine_max；快照另带两处上游未提交的工作树改动：
//              1) weapon_controller 新增 camera_discovery_targets（频道 → 目标名，只读
//                 视点发现，与 control_outputs 分开）——这是本轮唯一影响实例可编辑字段
//                 的改动：WeaponControllerCodec 加同名字段、面板多一个信号频道编辑器、
//                 keys.js 的 VALUE_MAPS 把它当频道表校验；
//              2) projectile.sounds 由占位改为 fmod 命中音（bank / hit_armour /
//                 hit_ground），属投射物定义，不进 field_specs。
//              另：builtin lang 补入 100 条子系统与控制组译名，docs/zh_cn/fmod.md 补
//              「弹种命中音运行时接线」一节。
//   4fcd56e6 — 快照追平后的一批上游改动（本轮适配的基线）：
//              1) 新增正式子系统 machine_max:joint_driver（动画关节执行器）：动态属性
//                 definition + connector（指向同子零件的高级连接点），静态属性
//                 rotation_order / axes（X/Y/Z/XR/YR/ZR 各带 max_force、max_speed）/
//                 sounds；上游 JointDriverSubsystemAttr.validate 复用
//                 requireAdvancedConnector，Simple 连接点会让整份零件定义解码失败——
//                 field_specs 因此多出这一整个类型；
//              2) variant 新增 controllers（控制器集，缺省取 model 同名目录），
//                 animations 的语义同步改成「动画集」；
//              3) gearbox 新增 clutch_outputs（离合踏板反馈，频道 → 目标名，默认不发）；
//              4) seat 静态属性 view 新增 third_person_pitch_bias，motorbike_controller
//                 的 control_inputs 默认值补 crew_driver_regular / crew_commander_regular
//                 ——两者都是型号定义侧，不进 field_specs；
//              5) 快照另带两处上游未提交的工作树改动：12 个轮式连接点补 xr 自由滚动轴
//                 （下限高于上限表示绕 X 轴自由滚动）、builtin lang 补入 16 条车轮 /
//                 车门 / 后备箱等交互与子系统译名。连接点与 lang 都不进 field_specs；
//              6) HUD 文档与 documents/ 模板、huds/aui_weapon_live.json 随上游更新，
//                 属随包内容。
//   01224841 — 新增正式子系统 machine_max:coupler（锁扣）：动态属性 definition +
//              connector（指向同子零件的高级连接点，且该连接点不能是 internal；
//              一个高级连接点最多挂一个锁扣），静态属性是吸合范围 capture_distance /
//              锁止窗口 lock_distance / 合拢力上限 max_capture_force / 相向法线容差
//              lock_angle_tolerance / 锁止相对速率 max_lock_speed / 重武装倍率
//              rearm_distance_multiplier，外加分离冲量一组（separation_impulse、
//              separation_direction、separation_command_only、
//              separation_apply_on_center）与 sounds。上游
//              CouplerSubsystemAttr.validate 同样要求 Advanced，并在 internal 连接点
//              或同子零件内两个锁扣抢同一连接点时抛 PackContentException，整份零件
//              定义解码失败——field_specs 因此多出这一整个类型；连接点侧新增内置型号
//              fixed_rigid（Advanced，六轴锁止，连接点不进 field_specs），
//              rotation_joint_driver 的注释随盖板弹簧重标定更新，属随包内容。
//   048be977+worktree — coupler 增加可选 state_outputs；launcher 静态 schema 增加
//              fire_correction_max_angle / fire_correction_max_angular_velocity，并从
//              weapon_controller 静态 schema 移除旧 fire_correction_angle_deg。
//   98d14ac4 — 新增两个正式子系统类型（en_us schema 84 → 88 份）：
//              1) machine_max:warhead（零件弹头）：动态属性只有 definition；引信阈值
//                 （fuze.min_impact_speed / trigger_load / delay）、装药效果
//                 （charge.warhead）与手动起爆频道 control_inputs 都在静态属性里，
//                 碰撞箱用 module=fuze / charge 指定引信面与装药体；
//              2) machine_max:basic_ai（无人炮手抽象）：动态属性 definition +
//                 orient.target_relations（有序目标关系表）+ outputs（按信号族分组，
//                 当前只有 aim：频道 → 目标名）；observe / decide 在静态属性里；
//              3) 其余改动都不进 field_specs：car_controller 静态属性新增
//                 steering_assist_multiplier，weapon_controller 的静态
//                 aim_inputs / fire_inputs 合并为 control_inputs，gearbox 的
//                 clutch_outputs 与 ratios 只改描述（接合输出 1，ratio 0 为空挡），
//                 control_groups 的 crew_*_aim / crew_*_fire 频道统一改名为
//                 crew_*_control，sub_part 示例块去掉旧的 aim_outputs；
//              4) builtin 内容包另带 4 个新定义（landmine / impact_test_warhead 及其
//                 延迟型、basic_ai_gunner）与 2 个新零件（landmine / impact_test_warhead）
//                 及贴图、HUD / MoLang 文档更新，属随包内容。
//              5) 上游 basic_ai_dynamic_attr.schema.json 有两处 $ref 笔误
//                 （../base/resource_location.schema.json，实际在 schemas/base/），
//                 生成器对「目标文件不存在」的 $ref 降级为 any 并在 stderr 汇总警告，
//                 不再中断生成；上游修好后重新运行即可收紧 entity_type* 的校验。
//   0448efdc — basic_ai 输出接线拍平：`outputs.aim`（三层嵌套，按信号族分组）改成
//              一级 `aim_outputs`（频道 → 目标名列表），与其它子系统的 control_outputs /
//              rotation_outputs 同构。动态属性因此是 definition + orient + aim_outputs，
//              `outputs` 不再出现在安装侧。上游文档记录将来的驾驶族 / 常规输入族分别用
//              move_outputs / regular_outputs，不新增嵌套层级；内容侧 mute_steel 的
//              mute_7_hull 与桑塔纳踏板动画、Pack_Template 的 schema 副本同批更新，
//              都不进 field_specs。basic_ai schema 的两处 $ref 笔误仍在。
//   64451dcd — basic_ai 的目标关系规则压平为 `type + relation + 参数`：
//              `orient.target_relations` 的每一项不再包一层选择器对象，而是由
//              `type`（team / entity_type / entity_type_tag / any / hostility）判别、
//              `relation` 给出关系、该类型的参数写在同一层（team→name，entity_*→id，
//              hostility→value，any 无参数）。schema 用五支 oneOf + definitions
//              表达，`entity_type` / `entity_type_tag` 的 $ref 同时改为
//              `../../base/resource_location.schema.json`（上一版的笔误已修），
//              因此两份选择器恢复为资源位置校验。每支都带 required 与
//              additionalProperties:false，所以「未知 type / 缺参数 / 参数叠加」
//              三类错误在插件的 oneOf 校验里就能拦下（上游解码仍是最终判定）。
//   9ff7d59c — 两处上游字段：
//              1) variant 新增 `scale`（无量纲等比倍率，`exclusiveMinimum: 0`、默认 1）。
//                 它只进 field_specs 与值校验，不进 VariantCodec：工程里只有
//                 config.scale 一个有效倍率，导出时由生成器写到导出副本的每个变体上
//                 （见 src/core/project_scale.js 与 generators/part_generator.js），
//                 导入时由 services/import_plan 统一评估；
//              2) light 动态属性新增可选 `follow_animation`（默认 false，光源跟随骨骼
//                 动画），属实例可编辑字段：LightCodec 与 subsystem_types 的
//                 dynamicFields 同步补上，面板用 boolean_toggle 编辑。
//   4fecc6f7 — basic_ai 的目标关系表搬家（相对上一版快照的唯一 schema 变化）：
//              上游把 `orient.target_relations` 从安装属性搬到型号的静态属性
//              （BasicAiSubsystemStaticAttr，`TargetRelationRule` 同步移入 static_attr
//              包），安装级动态属性只剩 `definition` + `aim_outputs`。因此 field_specs
//              里 basic_ai 少一个 orient 字段；插件删掉安装侧规则表编辑器，旧工程里
//              残留的 orient 不再导出，由 collectIssues 报 warning
//              `basic_ai_orient_legacy`。同批提交里的 Java 代码、维护面板与其它内容包
//              （Mute_Steel / Pack_Template 的 schema 副本）都不进快照。
//   13609c25 — 板后崩落（产片）：material_attr 的 `armor.spall` 是定义数据，不进 SPECS；
//              碰撞箱 `overwrite.armor.spall`（projectile / full_fragments_per_10_mm /
//              start_ratio / full_ratio）是实例可编辑字段，因此只多这一项。投射物
//              schema 的 `external.block_damage_factor` 放开上限并新增爆炸战斗部的
//              `block_damage_factor` / `spall_penetration_multiplier`，投射物定义不进 SPECS。
//   325ea0f11 — 被毁子系统持续冒烟与命中箱中心粒子锚点：所有子系统的静态 schema 顶层
//              多一个 `particles`（$ref particles.schema.json），内含 `on_destroyed`
//              资源位置列表（最多 4 条），属型号可编辑字段，26 种类型的 SPECS 各多一项。
//              新增的 `particles.schema.json` 与内容侧的
//              `particles/burning_smoke.particle.json` 一并进入快照，粒子定义不进 SPECS。
//   35f28e65e — 履带驱动统一为 `track_driver`：动态与静态 schema 文件、`$id`、`const`
//              与 `subsystem_dynamic_attr` / `subsystem_static_attr` 的类型枚举和条件分发
//              全部改名，`track_controller` 的示例信号目标同步为 `left_track_driver` /
//              `right_track_driver`。field_specs 的子系统键由 `machine_max:track_drive`
//              改为 `machine_max:track_driver`，可编辑字段仍为 definition / connector /
//              speed_outputs / force_outputs。同批进快照的还有命中箱 subsystem 的说明
//              （可关联同变体任一 SubPart）、projectile 的爆炸光照 near radius（型号
//              定义数据）、joint_driver 静态 rotation_order 的默认值与语义说明；后两者
//              不进 SPECS。内置包同步该提交的履带驱动定义 / 译名、上游粒子重制和
//              control_groups 更新。
//   b3c3b99be — 灯光动画包络：子系统静态 schema 的 light_static_attr 新增可选
//              light_animation 对象（steady / pulse / blink，多脉冲 flash_count 与
//              flash_gap、亮度上下限、duty_cycle、淡入淡出），属型号静态属性，不进
//              SPECS；MoLang 查询文档补充 light 的 brightness 读数。内置包新增红舷灯、
//              绿舷灯、黄色转向灯与 RGB 相位呼吸灯六份灯光定义，均不改变实例可编辑字段。
//   095df2095 — 部件类型重力倍率：part_definition_schema 新增可选 `gravity_factor`
//              （number，缺省 1.0，0 为失重，大于 1 放大重力；不钳制到 0~1，只要求
//              有限数值），是实例可编辑字段，PartCodec / shapes / 零件面板同步；
//              普通零件处于组装骨架形态时模组侧在此倍率上再乘 0.1，倍率本身与具体
//              变体、子零件状态无关。其余 Java 改动、测试与 Pack_Template 副本不进快照。
//   f4dc09a70+worktree — 观瞄目标获取能力（P1 配置）：
//              1) 座位动态属性新增可选 `targeting` 覆盖块（上游
//                 SeatSubsystemAttr 的 Optional<ViewpointTargeting>）：省略时沿用型号
//                 定义，写了就整块覆盖；`search_range` 必填且有限为正，
//                 `identify_range` / `lock_range` 可选（各自缺省表示不具备该能力，存在时
//                 为正且不得大于 search_range），`night_vision` 缺省 0、范围 [0,1]，
//                 `reference_silhouette_area` 缺省 2.0、有限为正；对象
//                 additionalProperties:false。它是 26 种类型里唯一新增的实例字段，
//                 SeatCodec / subsystem_types 的面板编辑器 / collectIssues 同步适配；
//              2) 相机、炮镜与座位的静态 schema 也新增同名 `targeting` 块（型号定义
//                 默认能力），内置 camera/sight 型号与部分车包写入标定值；静态属性与
//                 其它内容包不进 field_specs，快照只收内置包；
//              3) 溯源取 HEAD f4dc09a70 + 当时尚未提交的工作树改动（座位动态 schema
//                 的 targeting 与静态 schema 的最终说明都在工作树里），故标 +worktree；
//                 其余同周期提交（目标锁定 HUD、瞄准跟踪、入射速度推定、设计文档与
//                 prototype）不改变内置包 schema / 实例字段。
const UPSTREAM_REVISION = 'f4dc09a70+worktree';

// 递归 $ref 允许展开的层数；condition 的 and/or/not 是自引用，超过后按 any 处理。
const MAX_REF_DEPTH = 8;

// 容器字段由 doc/address 处理，不生成字段规格。
const CONTAINERS = {
    part: ['variants'],
    variant: ['sub_parts'],
    sub_part: ['hit_boxes', 'interact_boxes', 'connectors', 'subsystems'],
};

// docs/13 §5.2.3：唯一手写的副作用表（8 个字段 / 6 条规则）。
const SIDE_EFFECTS = {
    'sub_part.start_bone': 'migrate_sub_part_marker',
    'interact_box.bone': 'rebind_interact_marker',
    'connector.definition': 'sync_marker_config_ref',
    'connector.locator': 'migrate_connector_marker',
    'hit_box.overwrite': 'ensure_object',
    'connector.overwrite': 'ensure_object',
    'variant.textures': 'ensure_object',
    'subsystem.type': 'rebuild_type_fields',
};

// 上游 optional 且无默认值的动态字段：语义是「不覆盖型号定义」，Codec 用
// .nullable() 表达三态（null = 省略）。field_specs 必须同步标 nullable，
// 否则 validateValues 会把三态里的 null 判成类型错误（docs/13 §5.2.5）。
// 顶层条目是 kind.field；子系统内部的子块写成 subsystem.<类型 ID>.字段.子字段。
const OPTIONAL_NULLABLE = new Set([
    'subsystem.allow_use_items',
    // 座位安装级目标获取能力覆盖：整块可选，缺省 null = 沿用型号定义。
    'subsystem.targeting',
    // ViewpointTargeting 的识别 / 锁定距离是 Optional<Float>，null = 不具备该能力。
    'subsystem.machine_max:seat.targeting.identify_range',
    'subsystem.machine_max:seat.targeting.lock_range',
    'subsystem.machine_max:regen_ammo_rack.belt_definition.container_id',
    'subsystem.machine_max:regen_ammo_rack.belt_definition.recharge',
]);

const RESOURCE_FIELDS = new Set([
    'icon', 'model', 'animations', 'definition', 'material', 'control_group_preset',
]);
const SIGNAL_FIELDS = new Set(['power_output', 'power_target']);
const CONNECTOR_FIELDS = new Set(['connector']);
const SUBSYSTEM_FIELDS = new Set(['subsystem']);
const BONE_FIELDS = new Set(['start_bone', 'end_bones', 'bone']);
const LOCATOR_FIELDS = new Set(['mass_center', 'locator', 'dismount_locators']);

function parseArgs(argv) {
    const opts = { check: false, stdout: false, source: DEFAULT_SOURCE };
    for (let i = 2; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--check') opts.check = true;
        else if (arg === '--stdout') opts.stdout = true;
        else if (arg === '--source') {
            const value = argv[++i];
            if (!value) throw new Error('--source 缺少目录参数');
            opts.source = path.resolve(value);
        } else if (arg === '-h' || arg === '--help') {
            console.log('用法: node scripts/gen-field-specs.js [--check] [--stdout] [--source <schemas 目录>]');
            process.exit(0);
        } else {
            throw new Error('未知参数: ' + arg);
        }
    }
    return opts;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function sha256(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

function listJsonFiles(root) {
    const out = [];
    (function walk(dir) {
        const entries = fs.readdirSync(dir, { withFileTypes: true })
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
                out.push(path.relative(root, full).split(path.sep).join('/'));
            }
        }
    })(root);
    return out.sort();
}

class SchemaStore {
    constructor(root) {
        this.root = root;
        this.cache = new Map();
        /** 解析不到的 $ref 目标（上游 schema 的笔误），生成时降级成 any 并汇总提示 */
        this.missingRefs = new Map();
    }

    /** 读取绝对路径对应的 JSON，缓存解析结果 */
    load(file) {
        const abs = path.resolve(file);
        if (!this.cache.has(abs)) {
            if (!fs.existsSync(abs)) {
                const err = new Error('schema 文件不存在: ' + abs);
                err.code = 'ENOREF';
                throw err;
            }
            this.cache.set(abs, readJson(abs));
        }
        return this.cache.get(abs);
    }

    /** 解析相对当前文件的 $ref（含 #/definitions/... 片段） */
    resolve(ref, fromFile) {
        const hashAt = ref.indexOf('#');
        const filePart = hashAt >= 0 ? ref.slice(0, hashAt) : ref;
        const pointer = hashAt >= 0 ? ref.slice(hashAt + 1) : '';
        const abs = filePart ? path.resolve(path.dirname(fromFile), filePart) : path.resolve(fromFile);
        let node = this.load(abs);
        if (pointer) {
            const segments = pointer.split('/').slice(1);
            for (const raw of segments) {
                const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
                node = node ? node[key] : undefined;
                if (node === undefined) {
                    throw new Error('无法解析 $ref 片段: ' + ref + '（来自 ' + fromFile + '）');
                }
            }
        }
        return { node, file: abs, key: abs + '#' + pointer };
    }
}

/** 数组合并 allOf 的 properties/required；其它键由后者覆盖 */
function mergeAllOf(base, extra) {
    const out = Object.assign({}, base, extra);
    // allOf 的兄弟键（default/description 等）会被 convert 成 {type:'any'}；
    // 不能用它覆盖 $ref 分支已经解析出的具体类型（projected_area 等）。
    if (extra.type === 'any' && base.type && base.type !== 'any') {
        out.type = base.type;
    }
    if (base.properties || extra.properties) {
        out.properties = Object.assign({}, base.properties || {}, extra.properties || {});
    }
    return out;
}

/** 把 vector_3d 的 array 表示成 tuple，便于 validateValues 做逐位校验 */
function isVector3d(file) {
    return path.basename(file) === 'vector_3d.schema.json';
}

/**
 * 把 JSON Schema 节点转成 field_specs 规格。
 * ctx: { store, fromFile, depth, stack:Set }
 */
function convert(schema, ctx) {
    if (!schema || typeof schema !== 'object') return { type: 'any' };

    if (schema.$ref) {
        if (ctx.depth >= MAX_REF_DEPTH) return { type: 'any', recursive: true };
        let ref;
        try {
            ref = ctx.store.resolve(schema.$ref, ctx.fromFile);
        } catch (e) {
            // 上游 schema 的 $ref 笔误（目标文件不存在）：不阻塞整个生成，
            // 该字段降级为 any 并记进 missingRefs，由 main() 汇总提示。
            if (e && e.code === 'ENOREF') {
                ctx.store.missingRefs.set(schema.$ref + ' @ ' + ctx.fromFile, true);
                return { type: 'any' };
            }
            throw e;
        }
        if (ctx.stack.has(ref.key)) return { type: 'any', recursive: true };
        const next = {
            store: ctx.store,
            fromFile: ref.file,
            depth: ctx.depth + 1,
            stack: new Set(ctx.stack).add(ref.key),
        };
        const spec = convert(ref.node, next);
        if (isVector3d(ref.file)) {
            return {
                type: 'tuple',
                tuple: [{ type: 'number' }, { type: 'number' }, { type: 'number' }],
                minItems: 3,
                maxItems: 3,
            };
        }
        if (path.basename(ref.file) === 'resource_location.schema.json') {
            spec.references = 'resource';
        }
        return spec;
    }

    if (schema.allOf) {
        let merged = {};
        for (const part of schema.allOf) {
            merged = mergeAllOf(merged, convert(part, {
                ...ctx,
                depth: ctx.depth + 1,
            }));
        }
        const own = convert(Object.assign({}, schema, { allOf: undefined }), {
            ...ctx,
            depth: ctx.depth + 1,
        });
        return mergeAllOf(merged, own);
    }

    if (schema.oneOf) {
        // 分支只写 required（没有自己的 type / properties）时，oneOf 表达的是
        // 「下列键至少出现一个」——字段规格模型表达不了这层语义，按 oneOf 展开只会
        // 得到一串 any。此时继续走下面的 object 分支：properties / enum /
        // additionalProperties 仍能校验，选择器互斥性留在上游加载期判定。
        // （basic_ai 旧的 orient.target_relations 是这种形状；该字段 2026-12-03 已
        // 搬到型号静态属性，生成器只保留这段通用处理。）
        const branchesOnlyRequired = schema.oneOf.every((part) => part
            && !part.$ref && !part.type && !part.properties && !part.items
            && Array.isArray(part.required));
        const canKeepObjectShape = branchesOnlyRequired
            && (schema.type === 'object' || schema.type === undefined)
            && schema.properties;
        if (!canKeepObjectShape) {
            return {
                oneOf: schema.oneOf.map((part) => convert(part, {
                    ...ctx,
                    depth: ctx.depth + 1,
                })),
            };
        }
    }

    if (schema.const !== undefined) {
        return {
            type: typeof schema.const,
            enum: [schema.const],
        };
    }

    const type = schema.type || (schema.properties || schema.additionalProperties !== undefined ? 'object' : null);
    if (type === 'object') {
        const out = { type: 'object' };
        if (schema.properties) {
            out.properties = {};
            const required = new Set(schema.required || []);
            for (const [field, child] of Object.entries(schema.properties)) {
                if (field === '$schema') continue;
                const spec = convert(child, { ...ctx, depth: ctx.depth + 1 });
                if (required.has(field)) spec.required = true;
                out.properties[field] = spec;
            }
        }
        if (schema.additionalProperties === false) out.additionalProperties = false;
        else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
            out.additionalProperties = convert(schema.additionalProperties, { ...ctx, depth: ctx.depth + 1 });
        }
        if (schema.minProperties !== undefined) out.minProperties = schema.minProperties;
        if (schema.maxProperties !== undefined) out.maxProperties = schema.maxProperties;
        if (!out.properties && out.additionalProperties === undefined) out.additionalProperties = true;
        return out;
    }

    if (type === 'array') {
        const out = { type: 'array' };
        if (schema.items && typeof schema.items === 'object') {
            out.items = convert(schema.items, { ...ctx, depth: ctx.depth + 1 });
        }
        if (schema.minItems !== undefined) out.minItems = schema.minItems;
        if (schema.maxItems !== undefined) out.maxItems = schema.maxItems;
        // 固定三位数字数组按 tuple 表达（projected_area / friction 等）。
        if (out.items && out.items.type === 'number' && out.minItems === 3 && out.maxItems === 3) {
            return {
                type: 'tuple',
                tuple: [{ type: 'number' }, { type: 'number' }, { type: 'number' }],
                minItems: 3,
                maxItems: 3,
            };
        }
        return out;
    }

    if (type === 'string') {
        const out = { type: 'string' };
        if (schema.enum) out.enum = schema.enum.slice();
        return out;
    }

    if (type === 'integer') {
        const out = { type: 'integer', integer: true };
        if (schema.minimum !== undefined) out.minimum = schema.minimum;
        if (schema.maximum !== undefined) out.maximum = schema.maximum;
        return out;
    }

    if (type === 'number') {
        const out = { type: 'number', integer: false };
        if (schema.minimum !== undefined) out.minimum = schema.minimum;
        if (schema.maximum !== undefined) out.maximum = schema.maximum;
        // exclusiveMinimum / exclusiveMaximum 是「开区间」下界与上界，不能折成
        // minimum / maximum（差一个等号）。variant.scale 用 exclusiveMinimum: 0
        // 表达「严格大于零」，validateRange 按同一语义执行。
        if (schema.exclusiveMinimum !== undefined) out.exclusiveMinimum = schema.exclusiveMinimum;
        if (schema.exclusiveMaximum !== undefined) out.exclusiveMaximum = schema.exclusiveMaximum;
        return out;
    }

    if (type === 'boolean') return { type: 'boolean' };

    return { type: 'any' };
}

/** 给字段附加 references / nullable / sideEffect，并处理数组元素引用 */
function applyFieldMeta(kind, field, spec) {
    if (RESOURCE_FIELDS.has(field)) spec.references = 'resource';
    if (SIGNAL_FIELDS.has(field)) spec.references = 'signal';
    if (CONNECTOR_FIELDS.has(field) && kind === 'subsystem') spec.references = 'connector';
    if (SUBSYSTEM_FIELDS.has(field) && kind === 'hit_box') spec.references = 'subsystem';
    if (BONE_FIELDS.has(field)) {
        if (spec.type === 'array' && spec.items) spec.items.references = 'bone';
        else spec.references = 'bone';
    }
    if (LOCATOR_FIELDS.has(field)) {
        if (spec.type === 'array' && spec.items) spec.items.references = 'locator';
        else spec.references = 'locator';
    }

    if (field === 'textures') {
        if (Array.isArray(spec.oneOf)) {
            if (spec.oneOf[0]) spec.oneOf[0].references = 'resource';
            if (spec.oneOf[1] && spec.oneOf[1].additionalProperties) {
                spec.oneOf[1].additionalProperties.references = 'resource';
            }
        }
    }
    if (field === 'signal_targets') {
        if (spec.type === 'object' && spec.additionalProperties) {
            if (spec.additionalProperties.items) spec.additionalProperties.items.references = 'signal';
        }
    }

    const sideEffect = SIDE_EFFECTS[kind + '.' + field];
    if (sideEffect) spec.sideEffect = sideEffect;

    if (OPTIONAL_NULLABLE.has(kind + '.' + field)) spec.nullable = true;

    // 上游 optionalFieldOf 无默认值 → Java Optional → null；required 字段禁止 nullable。
    if ((kind === 'hit_box' || kind === 'connector') && field === 'overwrite') {
        if (!spec.required) spec.nullable = true;
    }

    return spec;
}

/** required 里只保留真实字段；容器字段交给 doc/address，不进入字段表 */
function normalizeRequired(required, fields) {
    const out = [];
    for (const field of required) {
        if (!fields[field]) continue;
        out.push(field);
    }
    return out;
}

/** 生成一个 kind 的字段表：{ fields, required } */
function buildKind(store, file, kind) {
    const abs = path.join(store.root, file);
    const schema = store.load(abs);
    const required = new Set(schema.required || []);
    const fields = {};
    for (const [field, child] of Object.entries(schema.properties || {})) {
        if (field === '$schema') continue;
        if ((CONTAINERS[kind] || []).indexOf(field) >= 0) continue;
        const ctx = { store, fromFile: abs, depth: 0, stack: new Set() };
        const spec = convert(child, ctx);
        if (required.has(field)) spec.required = true;
        fields[field] = applyFieldMeta(kind, field, spec);
    }
    const requiredFields = normalizeRequired(Array.from(required), fields);
    for (const field of requiredFields) fields[field].required = true;
    return { fields, required: requiredFields };
}

/**
 * 把 OPTIONAL_NULLABLE 里的嵌套子块路径标到对应字段规格上。
 * 路径形如 subsystem.<类型>.<字段>.<子字段>…；顶层 kind.field 由 applyFieldMeta 处理。
 */
function applyNestedNullable(typeId, fields) {
    for (const entry of OPTIONAL_NULLABLE) {
        const segs = entry.split('.');
        if (segs.length < 4 || segs[0] !== 'subsystem' || segs[1] !== typeId) continue;
        let spec = { properties: fields };
        let found = true;
        for (const seg of segs.slice(2)) {
            if (!spec || !spec.properties || !spec.properties[seg]) {
                found = false;
                break;
            }
            spec = spec.properties[seg];
        }
        if (found) spec.nullable = true;
    }
}

/**
 * 取 type 的内置枚举。
 * 上游把 type 从顶层 enum 改成 anyOf: [enum 内置类型, pattern 扩展命名空间]，
 * 这里只认带 enum 的那一支；扩展类型没有固定字段清单，不展开。
 */
function builtinTypeEnum(typeSchema) {
    if (!typeSchema) return null;
    if (Array.isArray(typeSchema.enum)) return typeSchema.enum;
    for (const branch of typeSchema.anyOf || []) {
        if (Array.isArray(branch.enum)) return branch.enum;
    }
    return null;
}

/** 从 subsystem_dynamic_attr 的 if/then 与 type 枚举展开全部内置子系统类型 */
function buildSubsystems(store) {
    const dispatchFile = path.join(store.root, 'subsystem', 'subsystem_dynamic_attr.schema.json');
    const dispatch = store.load(dispatchFile);
    const typeEnum = builtinTypeEnum(dispatch.properties && dispatch.properties.type);
    if (!Array.isArray(typeEnum)) throw new Error('subsystem_dynamic_attr 缺少 type 内置类型枚举');

    const byType = {};
    for (const typeId of typeEnum) {
        const branch = (dispatch.allOf || []).find((item) =>
            item.if && item.if.properties && item.if.properties.type &&
            item.if.properties.type.const === typeId);
        let ref = branch && branch.then && branch.then.$ref;
        if (!ref) {
            const short = typeId.split(':').pop();
            ref = 'dynamic/' + short + '_dynamic_attr.schema.json';
        }
        const resolved = store.resolve(ref, dispatchFile);
        const schema = resolved.node;
        const required = new Set(schema.required || []);
        const fields = {};
        for (const [field, child] of Object.entries(schema.properties || {})) {
            if (field === '$schema') continue;
            const ctx = { store, fromFile: resolved.file, depth: 0, stack: new Set() };
            const spec = convert(child, ctx);
            if (required.has(field)) spec.required = true;
            fields[field] = applyFieldMeta('subsystem', field, spec);
        }
        const requiredFields = normalizeRequired(Array.from(required), fields);
        for (const field of requiredFields) fields[field].required = true;
        applyNestedNullable(typeId, fields);
        byType[typeId] = {
            fields,
            required: requiredFields,
            schema: path.relative(store.root, resolved.file).split(path.sep).join('/'),
        };
    }

    const missing = typeEnum.filter((typeId) => !byType[typeId]);
    if (missing.length) throw new Error('以下 subsystem 类型未生成: ' + missing.join(', '));
    return byType;
}

function collectProvenance(store) {
    const files = listJsonFiles(store.root);
    const parts = files.map((rel) => {
        const raw = fs.readFileSync(path.join(store.root, rel.split('/').join(path.sep)), 'utf8');
        return rel + '\0' + sha256(raw.replace(/\r\n/g, '\n'));
    });
    return {
        generator: 'scripts/gen-field-specs.js',
        generator_version: 1,
        source_locale: 'en_us',
        source_root: SCHEMA_REL.split(path.sep).join('/'),
        source_revision: UPSTREAM_REVISION,
        source_files: files.length,
        source_sha256: sha256(parts.join('\n')),
        generated_from: 'machine_max builtin JSON Schema',
    };
}

function buildManifest(source) {
    const store = new SchemaStore(source);
    const specs = {
        part: buildKind(store, path.join('part_definition_schema.json'), 'part'),
        variant: buildKind(store, path.join('part', 'variant_attr.schema.json'), 'variant'),
        sub_part: buildKind(store, path.join('part', 'subpart', 'sub_part_attr.schema.json'), 'sub_part'),
        hit_box: buildKind(store, path.join('part', 'subpart', 'hit_box', 'hit_box_attr.schema.json'), 'hit_box'),
        interact_box: buildKind(store, path.join('part', 'subpart', 'interact_box_attr.schema.json'), 'interact_box'),
        connector: buildKind(store, path.join('part', 'subpart', 'connector', 'connector_attr.schema.json'), 'connector'),
        subsystem: buildSubsystems(store),
    };
    LAST_MISSING_REFS = Array.from(store.missingRefs.keys()).sort();
    return {
        PROVENANCE: collectProvenance(store),
        SPECS: specs,
        CONTAINERS,
        SIDE_EFFECTS,
    };
}

/** 最近一次 buildManifest 遇到的不存在 $ref（上游 schema 笔误，降级成 any 记录在这里） */
let LAST_MISSING_REFS = [];

function render(manifest) {
    const header = [
        "'use strict';",
        '',
        '/**',
        ' * 本文件由 scripts/gen-field-specs.js 自动生成，不要手工编辑。',
        ' * 数据源：' + SCHEMA_REL.split(path.sep).join('/'),
        ' * 上游快照：Machine-Max@' + UPSTREAM_REVISION,
        ' * 重新生成：node scripts/gen-field-specs.js',
        ' * 漂移检查：node scripts/gen-field-specs.js --check',
        ' */',
        '',
    ].join('\n');
    const body = [
        'const PROVENANCE = ' + JSON.stringify(manifest.PROVENANCE, null, 4) + ';',
        '',
        'const SPECS = ' + JSON.stringify(manifest.SPECS, null, 4) + ';',
        '',
        'const CONTAINERS = ' + JSON.stringify(manifest.CONTAINERS, null, 4) + ';',
        '',
        'const SIDE_EFFECTS = ' + JSON.stringify(manifest.SIDE_EFFECTS, null, 4) + ';',
        '',
        'module.exports = { PROVENANCE, SPECS, CONTAINERS, SIDE_EFFECTS };',
        '',
    ].join('\n');
    return header + body;
}

function main() {
    const opts = parseArgs(process.argv);
    if (!fs.existsSync(opts.source)) {
        console.error('schema 目录不存在: ' + opts.source);
        process.exit(2);
    }
    const manifest = buildManifest(opts.source);
    warnMissingRefs();
    const rendered = render(manifest);

    if (opts.stdout) {
        process.stdout.write(rendered);
        return;
    }
    if (opts.check) {
        const current = fs.existsSync(OUTPUT)
            ? fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n')
            : '';
        if (current !== rendered) {
            console.error('field_specs.generated.js 已过期，请运行 node scripts/gen-field-specs.js');
            process.exit(1);
        }
        console.log('field_specs.generated.js 与 schema 一致。');
        return;
    }

    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
    fs.writeFileSync(OUTPUT, rendered, 'utf8');
    const subsystemCount = Object.keys(manifest.SPECS.subsystem).length;
    console.log('已生成 ' + OUTPUT_REL);
    console.log('schema 文件: ' + manifest.PROVENANCE.source_files +
        ' · subsystem 类型: ' + subsystemCount +
        ' · sha256: ' + manifest.PROVENANCE.source_sha256.slice(0, 12));
}

/** 汇总提示生成过程中被降级的 $ref（上游 schema 笔误；不阻塞构建） */
function warnMissingRefs() {
    if (!LAST_MISSING_REFS.length) return;
    console.warn('⚠ ' + LAST_MISSING_REFS.length + ' 处 $ref 目标不存在，相关字段已降级为 any：');
    LAST_MISSING_REFS.forEach((entry) => console.warn('  - ' + entry));
    console.warn('  这是上游 vendored schema 的问题，修好后重新生成即可收紧校验。');
}

try {
    if (require.main === module) main();
} catch (error) {
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(2);
}

module.exports = {
    buildManifest,
    render,
    DEFAULT_SOURCE,
    OUTPUT,
    SCHEMA_REL,
    OUTPUT_REL,
    UPSTREAM_REVISION,
};
