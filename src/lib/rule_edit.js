// 文件: src/lib/rule_edit.js
// 用途: 有序判别式规则表的纯数组操作（增删 / 调序 / 切分支 / 摘要）
// 所属模块: MachineMax Blockbench 插件
//
// 组件只做渲染与 emit，所有「改一条规则」的决策都在这里，便于单测：
// 切分支时整行重建（只保留该分支的合法键），从结构上排除「参数叠加」。
//
// 纯函数，不 require Blockbench / Vue。

'use strict';

var ruleSpec = require('../doc/rule_spec.js');

function clone(v) {
    return JSON.parse(JSON.stringify(v));
}

function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 容错读取：只接受数组，其它一律当空表 */
function readRules(value) {
    return Array.isArray(value) ? value : [];
}

/** 取控件的空值 */
function emptyValue(control) {
    if (!control) return '';
    if (control.control === 'select') {
        return control.options && control.options.length > 0 ? control.options[0].value : '';
    }
    if (control.control === 'number') return 0;
    if (control.control === 'boolean') return false;
    return '';
}

/** 新规则的默认行：优先用 team（上游示例的第一条），且关系取第一个枚举（friendly） */
function defaultRule(desc) {
    if (!desc || !desc.ok) return {};
    var branch = ruleSpec.branchOf(desc, 'team') || desc.branches[0];
    return rebuildForBranch(desc, null, branch.value);
}

/**
 * 切换分支：整行重建。
 *
 * 公共列的值能保留就保留（relation 换类型后通常不变），非法值回落默认；
 * 旧分支的参数一律丢弃——这正是「切到 any 后 name 不能残留」的保证。
 *
 * @param {Object} desc - 描述
 * @param {Object|null} rule - 原规则（null 表示新建，全部取默认值）
 * @param {string} nextValue - 新判别值
 * @returns {Object} 新规则
 */
function rebuildForBranch(desc, rule, nextValue) {
    if (!desc || !desc.ok) return {};
    var next = {};
    next[desc.discriminator] = nextValue;

    var branch = ruleSpec.branchOf(desc, nextValue);
    // 未知判别值：只写判别值本身，其余交给校验报错，不猜一套参数
    if (!branch) return next;

    var i;
    for (i = 0; i < desc.common.length; i++) {
        var c = desc.common[i];
        next[c.field] = emptyValue(c);
        var kept = rule ? rule[c.field] : undefined;
        if (isValueAllowed(c, kept)) next[c.field] = kept;
    }
    for (i = 0; i < branch.params.length; i++) {
        var p = branch.params[i];
        next[p.field] = emptyValue(p);
        var keptParam = rule ? rule[p.field] : undefined;
        if (isValueAllowed(p, keptParam)) next[p.field] = keptParam;
    }
    return next;
}

/** 值是否可用：枚举必须命中选项，文本/资源只要不是对象即可（空串由校验拦） */
function isValueAllowed(control, value) {
    if (value === undefined) return false;
    if (control.control === 'select') {
        if (!control.options) return false;
        for (var i = 0; i < control.options.length; i++) {
            if (control.options[i].value === value) return true;
        }
        return false;
    }
    if (control.control === 'number') return typeof value === 'number' && isFinite(value);
    if (control.control === 'boolean') return typeof value === 'boolean';
    return typeof value === 'string';
}

/** 追加一条默认规则（不修改入参） */
function addRule(rules, desc) {
    var list = clone(readRules(rules));
    list.push(defaultRule(desc));
    return list;
}

/** 删除第 index 条（越界返回原表的拷贝） */
function removeRule(rules, index) {
    var list = clone(readRules(rules));
    if (index < 0 || index >= list.length) return list;
    list.splice(index, 1);
    return list;
}

/**
 * 上下移动一条规则。行序即优先级，越界时返回原表的拷贝。
 * @param {number} delta - -1 上移 / +1 下移
 */
function moveRule(rules, index, delta) {
    var list = clone(readRules(rules));
    var target = index + delta;
    if (index < 0 || index >= list.length) return list;
    if (target < 0 || target >= list.length) return list;
    var tmp = list[target];
    list[target] = list[index];
    list[index] = tmp;
    return list;
}

/** 改一条规则的某个字段（不校验，校验由 field_specs 统一做） */
function setField(rules, index, field, value) {
    var list = clone(readRules(rules));
    if (index < 0 || index >= list.length) return list;
    if (!isObject(list[index])) return list;
    list[index][field] = value;
    return list;
}

// ─── 容器适配（规则表放在字段本身，或字段内的某个键里） ────────────────
// basic_ai 的规则表在 orient.target_relations 里：面板读到的是整个 orient，
// 写回时也必须保留 orient 里其它键，不能静默丢作者的数据。

/**
 * 字段里是否真的存在规则数组。
 *
 * 「未配置」与「空表」语义相反（前者沿用旧行为，后者不锁定任何目标），
 * 所以不能用 readRules 的结果判断。
 *
 * @param {*} value - 字段当前值
 * @param {string|null} key - 规则数组所在的键；null 表示字段本身是数组
 */
function isContainerConfigured(value, key) {
    if (key === null || key === undefined) return Array.isArray(value);
    return isObject(value) && Array.isArray(value[key]);
}

/** 从字段值里取规则数组（形状不对当空表） */
function readContainerRules(value, key) {
    if (key === null || key === undefined) return readRules(value);
    return readRules(isObject(value) ? value[key] : undefined);
}

/**
 * 把新规则表写回字段值。
 *
 * 深拷贝容器、只替换规则键，其它键原样保留（未知键由校验提示，不在这里删）。
 *
 * @param {*} value - 字段当前值
 * @param {string|null} key - 规则数组所在的键；null 表示字段本身就是数组
 * @param {Array} rules - 新规则表
 */
function writeContainerRules(value, key, rules) {
    var list = clone(readRules(rules));
    if (key === null || key === undefined) return list;
    var base = isObject(value) ? clone(value) : {};
    base[key] = list;
    return base;
}

/** 规则是否是本描述能识别的一支 */
function isKnownRule(desc, rule) {    if (!desc || !desc.ok || !isObject(rule)) return false;
    return !!ruleSpec.branchOf(desc, rule[desc.discriminator]);
}

/** 取某分支的描述值（用于渲染参数控件） */
function branchForRule(desc, rule) {
    if (!desc || !desc.ok || !isObject(rule)) return null;
    return ruleSpec.branchOf(desc, rule[desc.discriminator]);
}

/**
 * 关系值 → 语义档位（hostile / friendly / neutral / unknown）。
 *
 * 面板用它给「关系下拉」的选中值和每个选项着色；未知取值一律按 unknown 处理，
 * 不猜颜色，也不改变数据。
 */
function relationLevel(value) {
    if (value === 'hostile') return 'hostile';
    if (value === 'friendly') return 'friendly';
    if (value === 'neutral') return 'neutral';
    return 'unknown';
}

/** 把值转成给人看的文本 */
function displayValue(control, value) {    if (value === undefined || value === null || value === '') return '';
    if (!control) return String(value);
    if (control.control === 'select') {
        var options = control.options || [];
        for (var i = 0; i < options.length; i++) {
            if (options[i].value === value) return options[i].label;
        }
        return String(value);
    }
    if (control.control === 'boolean') return value ? '是' : '否';
    return String(value);
}

/**
 * 一行摘要：`队伍「blue」→ 友方` / `任何目标 → 敌对` / `无法识别（vehicle）`
 *
 * 参数在前、公共列（关系）在后，读起来是先说匹配什么再说判成什么。
 *
 * @returns {{known: boolean, text: string, branchLabel: string}}
 */
function summarize(desc, rule) {
    if (!desc || !desc.ok) {
        return { known: false, text: '规则表无法识别', branchLabel: '' };
    }
    if (!isObject(rule)) {
        return { known: false, text: '无法识别（不是对象）', branchLabel: '' };
    }
    var branch = ruleSpec.branchOf(desc, rule[desc.discriminator]);
    if (!branch) {
        var raw = rule[desc.discriminator];
        var shown = (raw === undefined || raw === '') ? '缺少类型' : String(raw);
        return { known: false, text: '无法识别（' + shown + '）', branchLabel: '' };
    }

    var parts = [branch.label];
    var summary;
    var i;
    var filled = [];
    for (i = 0; i < branch.params.length; i++) {
        var text = displayValue(branch.params[i], rule[branch.params[i].field]);
        if (text) filled.push({ label: branch.params[i].label, text: text });
    }
    if (filled.length === 1) {
        // 单参数分支把它并进分支名：`队伍「blue」` 比 `队伍 队伍名「blue」` 好读
        summary = branch.label + '「' + filled[0].text + '」';
    } else {
        summary = parts.concat(filled.map(function (p) {
            return p.label + '「' + p.text + '」';
        })).join(' ');
    }

    var commons = [];
    for (i = 0; i < desc.common.length; i++) {
        var c = desc.common[i];
        var ct = displayValue(c, rule[c.field]);
        if (ct) commons.push(ct);
    }
    if (commons.length > 0) summary += ' → ' + commons.join(' ');

    return { known: true, text: summary, branchLabel: branch.label };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        readRules: readRules,
        emptyValue: emptyValue,
        defaultRule: defaultRule,
        rebuildForBranch: rebuildForBranch,
        isValueAllowed: isValueAllowed,
        addRule: addRule,
        removeRule: removeRule,
        moveRule: moveRule,
        setField: setField,
        isContainerConfigured: isContainerConfigured,
        readContainerRules: readContainerRules,
        writeContainerRules: writeContainerRules,
        isKnownRule: isKnownRule,
        branchForRule: branchForRule,
        relationLevel: relationLevel,
        displayValue: displayValue,
        summarize: summarize,
    };
}
