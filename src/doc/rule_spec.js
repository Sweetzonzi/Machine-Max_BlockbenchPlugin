// 文件: src/doc/rule_spec.js
// 用途: 把 field_specs 里「数组 + items.oneOf」的规则表 spec 归一成面板可渲染的
//       编辑器描述（判别列 / 公共列 / 每支参数 / 控件种类）
// 所属模块: MachineMax Blockbench 插件
//
// 为什么从 schema 派生而不是在注册表里手写：
// 上游的目标关系表两天内改了两次形状（outputs.aim 拍平、规则拍平），手写的选项表
// 必然滞后。结构从这里派生后，上游增删判别值只需重新生成 field_specs，面板自动多/
// 少一个选项；中文标签缺了回落显示原值，不会崩。
//
// 纯函数，不 require Blockbench / Vue。

'use strict';

var constants = require('../core/constants.js');

var DEFAULT_VOCABULARY = constants.RULE_UI_VOCABULARY;

function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * 在字段 spec 里找出「有序规则表」属性。
 *
 * 两种形状都接受：
 *   - 字段本身是数组：{ type:'array', items:{ oneOf:[…] } }
 *   - 字段是对象、里面只有一个数组属性（basic_ai 的 orient.target_relations）
 *
 * 找到多个时取第一个并在 `ambiguous` 里标出来，让调用方按需报错而不是静默选错。
 *
 * @param {Object} fieldSpec - field_specs 里的字段节点
 * @returns {{key: string|null, node: Object, ambiguous: boolean}|null}
 */
function findRulesProperty(fieldSpec) {
    if (!isObject(fieldSpec)) return null;

    if (isRuleArrayNode(fieldSpec)) {
        return { key: null, node: fieldSpec, ambiguous: false };
    }

    var props = fieldSpec.properties;
    if (!isObject(props)) return null;

    var found = null;
    var count = 0;
    var keys = Object.keys(props);
    for (var i = 0; i < keys.length; i++) {
        if (!isRuleArrayNode(props[keys[i]])) continue;
        count++;
        if (!found) found = { key: keys[i], node: props[keys[i]] };
    }
    if (!found) return null;
    found.ambiguous = count > 1;
    return found;
}

/** 数组节点、items 是 oneOf（至少两支）才认定成规则表 */
function isRuleArrayNode(node) {
    if (!isObject(node) || node.type !== 'array') return false;
    var items = node.items;
    return isObject(items) && Array.isArray(items.oneOf) && items.oneOf.length > 0;
}

/** 取属性的取值枚举（没有枚举返回 null） */
function enumOf(prop) {
    if (!isObject(prop) || !Array.isArray(prop.enum) || prop.enum.length === 0) return null;
    return prop.enum;
}

/**
 * 归一化属性的「形状指纹」：公共列要求各支形状一致，
 * 否则同一列在不同分支下取值集合不同，不能共用一个控件。
 */
function shapeKey(prop) {
    var e = enumOf(prop);
    if (e) return 'enum:' + e.join('|');
    if (!isObject(prop)) return 'unknown';
    if (prop.references === 'resource') return 'resource';
    if (typeof prop.type === 'string') return prop.type;
    return 'unknown';
}

/** 由 spec 节点与词表推导控件描述 */
function describeControl(prop, field, vocabulary, branchValue) {
    var vocab = vocabulary || DEFAULT_VOCABULARY;
    var branchesVocab = vocab.branches || {};
    var paramVocab = vocab.params || {};
    var override = (branchValue && branchesVocab[branchValue] && branchesVocab[branchValue][field]) || {};

    var e = enumOf(prop);
    var control = {
        field: field,
        label: override.label || paramVocab[field] || field,
        hint: override.hint || '',
        control: 'text',
        options: [],
        required: !!(isObject(prop) && prop.required),
    };

    if (e) {
        control.control = 'select';
        control.options = e.map(function (value) {
            return { value: value, label: valueLabel(value, vocab) };
        });
    } else if (isObject(prop) && prop.references === 'resource') {
        control.control = 'resource';
    } else if (isObject(prop) && prop.type === 'number') {
        control.control = 'number';
    } else if (isObject(prop) && prop.type === 'integer') {
        control.control = 'number';
        control.integer = true;
    } else if (isObject(prop) && prop.type === 'boolean') {
        control.control = 'boolean';
    }

    return control;
}

/** 枚举值的中文标签，缺标签时回落原值 */
function valueLabel(value, vocabulary) {
    var values = ((vocabulary || DEFAULT_VOCABULARY).values) || {};
    return hasOwn(values, value) ? values[value] : value;
}

/**
 * 由规则数组节点构造编辑器描述。
 *
 * @param {Object} arrayNode - { type:'array', items:{ oneOf:[…] } }
 * @param {Object} [vocabulary] - 中文词表，缺省用 constants.RULE_UI_VOCABULARY
 * @returns {{ok:true, discriminator, common, branches, branchMap, ambiguous?:boolean}
 *          |{ok:false, reason:String}}
 */
function buildDescriptor(arrayNode, vocabulary) {
    if (!isRuleArrayNode(arrayNode)) {
        return { ok: false, reason: 'not_rule_array' };
    }
    vocabulary = vocabulary || DEFAULT_VOCABULARY;

    var branchesIn = arrayNode.items.oneOf;
    var discriminator = null;
    var i, j;

    // 判别列：某一支里「枚举只有一个取值」的属性（const 编译成单值 enum）。
    // 所有分支都必须有这个属性，否则无法按它选分支。
    for (i = 0; i < branchesIn.length; i++) {
        var props = branchesIn[i] && branchesIn[i].properties;
        if (!isObject(props)) continue;
        var keys = Object.keys(props);
        for (j = 0; j < keys.length; j++) {
            var e = enumOf(props[keys[j]]);
            if (!e || e.length !== 1) continue;
            if (!discriminator) discriminator = keys[j];
            break;
        }
        if (discriminator) break;
    }
    if (!discriminator) return { ok: false, reason: 'no_discriminator' };

    // 每一支的判别值
    var branchValues = [];
    for (i = 0; i < branchesIn.length; i++) {
        var p = branchesIn[i] && branchesIn[i].properties;
        var de = isObject(p) ? enumOf(p[discriminator]) : null;
        if (!de || de.length !== 1) return { ok: false, reason: 'branch_without_discriminator' };
        branchValues.push(de[0]);
    }

    // 公共列：所有分支都有、且形状一致的非判别属性（现在只有 relation）
    var firstProps = branchesIn[0].properties;
    var common = [];
    var firstKeys = Object.keys(firstProps);
    for (i = 0; i < firstKeys.length; i++) {
        var f = firstKeys[i];
        if (f === discriminator) continue;
        var shape = shapeKey(firstProps[f]);
        var everywhere = true;
        for (j = 1; j < branchesIn.length; j++) {
            var other = branchesIn[j].properties;
            if (!hasOwn(other, f) || shapeKey(other[f]) !== shape) { everywhere = false; break; }
        }
        if (!everywhere) continue;
        common.push(describeControl(firstProps[f], f, vocabulary, null));
    }

    // 每支自己的参数 = 该支属性 − 判别列 − 公共列
    var branches = [];
    for (i = 0; i < branchesIn.length; i++) {
        var bProps = branchesIn[i].properties;
        var params = [];
        var bKeys = Object.keys(bProps);
        for (j = 0; j < bKeys.length; j++) {
            var bf = bKeys[j];
            if (bf === discriminator) continue;
            var isCommon = false;
            for (var c = 0; c < common.length; c++) {
                if (common[c].field === bf) { isCommon = true; break; }
            }
            if (isCommon) continue;
            params.push(describeControl(bProps[bf], bf, vocabulary, branchValues[i]));
        }
        var vocab = vocabulary;
        branches.push({
            value: branchValues[i],
            label: valueLabel(branchValues[i], vocab),
            params: params,
        });
    }

    var branchMap = {};
    for (i = 0; i < branches.length; i++) branchMap[branches[i].value] = branches[i];

    return {
        ok: true,
        discriminator: discriminator,
        common: common,
        branches: branches,
        branchMap: branchMap,
    };
}

/**
 * 字段节点 → 完整描述（一步到位，供面板直接用）。
 *
 * 找不到规则表属性时返回 { ok:false, reason:'not_rule_array' }，
 * 由面板决定降级显示，不要在这里抛错——字段可能是旧版数据。
 *
 * @param {Object} fieldSpec
 * @param {Object} [vocabulary]
 */
function fromFieldSpec(fieldSpec, vocabulary) {
    var found = findRulesProperty(fieldSpec);
    if (!found) return { ok: false, reason: 'not_rule_array' };
    var desc = buildDescriptor(found.node, vocabulary);
    if (desc.ok) {
        desc.rulesKey = found.key;
        desc.ambiguous = !!found.ambiguous;
    }
    return desc;
}

/** 按判别值取分支，未知返回 null */
function branchOf(desc, value) {
    if (!desc || !desc.ok || !desc.branchMap) return null;
    return hasOwn(desc.branchMap, value) ? desc.branchMap[value] : null;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        DEFAULT_VOCABULARY: DEFAULT_VOCABULARY,
        findRulesProperty: findRulesProperty,
        isRuleArrayNode: isRuleArrayNode,
        buildDescriptor: buildDescriptor,
        fromFieldSpec: fromFieldSpec,
        branchOf: branchOf,
        valueLabel: valueLabel,
    };
}
