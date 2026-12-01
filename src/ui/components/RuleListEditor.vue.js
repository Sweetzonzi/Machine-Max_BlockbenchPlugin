/**
 * RuleListEditor.vue.js — 有序判别式规则表编辑器（共享）
 *
 * 用在「数组 + items.oneOf」这类字段上（当前是 basic_ai 的 orient.target_relations）：
 * 每行一条规则，列由 schema 派生——判别值一列、各支公共列（relation）一列、
 * 本支参数一列。作者不再需要知道每种 type 带哪些键、枚举怎么拼、行序即优先级。
 *
 * 使用方式:
 *   <mm-rule-list-editor
 *       :rules="getRuleList(field.field)"
 *       :spec="ruleSpecFor(field.field)"
 *       :configured="ruleListConfigured(field.field)"
 *       :issue-base="ruleListIssueBase(field.field)"
 *       :issue-list="issueList"
 *       @change="onRuleListChange(field.field, $event)"
 *       @enable="enableRuleList(field.field)"
 *       @reset="resetRuleList(field.field)" />
 *
 * 约定:
 *   - 只吃数组、只吐数组，容器（orient 之类）由面板负责包，组件不碰 config
 *   - 所有数组操作走 lib/rule_edit.js 的纯函数，组件内不就地修改 props
 *   - 行级校验只标红，不显示原因（与 field_issues 的约定一致）
 *   - 列与枚举来自 field_specs 派生的 spec，上游新增判别值时即使词表没跟上
 *     也能渲染（回落显示原值）
 */

var ruleEdit = require('../../lib/rule_edit.js');
var validationTypes = require('../../core/validation_types.js');
var { RULE_RELATION_COLORS } = require('../../core/constants.js');
var fieldIssues = require('./field_issues.js');

Vue.component('mm-rule-list-editor', {
    mixins: [fieldIssues.mixin],
    template: [
        '<div class="mm-rule-list-editor">',
            // 规则表结构本身无法识别：给唯一的出口，不退回 JSON 手填
            '<div v-if="!specOk" class="mm-rule-problem">',
                '规则表结构无法识别（内容包 schema 可能已更新），当前数据不能可视化编辑。',
                '<div style="margin-top:4px">',
                    '<button class="mm-btn mm-btn-sm" @click="onReset">清除此字段</button>',
                '</div>',
            '</div>',
            '<template v-else>',
                // 未配置：与「空表」语义相反，必须分开显示
                '<div v-if="!configured" class="mm-rule-unset">',
                    '<div>未配置 — 沿用旧行为：普通敌对生物自动成为目标。</div>',
                    '<button class="mm-btn mm-btn-sm" style="margin-top:4px" @click="onEnable">启用目标关系表</button>',
                '</div>',
                '<template v-else>',
                    '<div class="mm-rule-hint">自上而下逐条匹配，先命中先决定</div>',
                    '<div v-for="(row, ri) in rows" :key="ri" class="mm-rule-row" :class="rowClass(ri)">',
                        '<span class="mm-rule-index">{{ ri + 1 }}</span>',
                        '<template v-if="row.known">',
                            '<select class="mm-select mm-rule-type" :value="row.value" @change="onBranchChange(ri, $event.target.value)">',
                                '<option v-for="b in spec.branches" :key="b.value" :value="b.value">{{ b.label }}</option>',
                            '</select>',
                            '<select v-for="c in spec.common" :key="c.field" class="mm-select mm-rule-common"',
                                ' :style="commonStyle(c, row.raw[c.field])"',
                                ' :value="row.raw[c.field]" @change="onFieldChange(ri, c.field, $event.target.value)">',
                                '<option v-for="o in c.options" :key="o.value" :value="o.value"',
                                    ' :style="commonStyle(c, o.value)">{{ o.label }}</option>',
                            '</select>',
                            '<span v-for="p in row.params" :key="p.field" class="mm-rule-param-wrap">',
                                '<select v-if="p.control === \'select\'" class="mm-select mm-rule-param"',
                                    ' :value="row.raw[p.field]" @change="onFieldChange(ri, p.field, $event.target.value)">',
                                    '<option v-for="o in p.options" :key="o.value" :value="o.value">{{ o.label }}</option>',
                                '</select>',
                                '<input v-else-if="p.control === \'number\'" type="number"',
                                    ' class="mm-input mm-rule-param" :value="row.raw[p.field]"',
                                    ' @change="onNumberChange(ri, p, $event.target.value)" />',
                                '<input v-else type="text" class="mm-input mm-rule-param"',
                                    ' :value="row.raw[p.field]" :placeholder="p.hint || p.label"',
                                    ' @change="onFieldChange(ri, p.field, $event.target.value)" />',
                            '</span>',
                        '</template>',
                        '<template v-else>',
                            '<span class="mm-rule-broken" title="该行不会被上游匹配，建议删除">{{ row.brokenText }}</span>',
                            '<code class="mm-rule-raw" :title="row.text">{{ row.text }}</code>',
                        '</template>',
                        '<span class="mm-rule-actions">',
                            '<button class="mm-btn mm-btn-sm" :disabled="ri === 0" title="上移（优先级提高）" @click="onMove(ri, -1)">↑</button>',
                            '<button class="mm-btn mm-btn-sm" :disabled="ri === rows.length - 1" title="下移（优先级降低）" @click="onMove(ri, 1)">↓</button>',
                            '<button class="mm-btn mm-btn-sm mm-btn-danger-light" title="删除该规则" @click="onRemove(ri)">×</button>',
                        '</span>',
                    '</div>',
                    '<div v-if="rows.length === 0" class="mm-rule-warn">',
                        '规则表为空：该 AI 不会锁定任何目标（与「未配置」的旧行为相反）',
                    '</div>',
                    '<div class="mm-rule-toolbar">',
                        '<button class="mm-btn" style="font-size:11px" @click="onAdd">+ 添加规则</button>',
                        '<button v-if="rows.length === 0" class="mm-btn" style="font-size:11px" @click="onReset">恢复为未配置</button>',
                    '</div>',
                '</template>',
            '</template>',
        '</div>',
    ].join(''),
    props: {
        /** 当前规则数组（面板从 config 里取，可能不是数组） */
        rules: { type: Array, default: function () { return []; } },
        /** doc/rule_spec.js 派生的描述 */
        spec: { type: Object, default: function () { return { ok: false, reason: 'not_rule_array' }; } },
        /** 字段里是否真的存在规则数组（区分「未配置」与「空表」） */
        configured: { type: Boolean, default: false },
        /** 行级校验的路径前缀：field + '.' + rulesKey */
        issueBase: { type: String, default: '' },
    },
    computed: {
        specOk: function () {
            return !!(this.spec && this.spec.ok);
        },
        /** 渲染行：可识别的带上分支参数与摘要，坏的保留原文 */
        rows: function () {
            var desc = this.spec;
            var list = Array.isArray(this.rules) ? this.rules : [];
            var out = [];
            for (var i = 0; i < list.length; i++) {
                var rule = list[i];
                var known = ruleEdit.isKnownRule(desc, rule);
                var branch = known ? ruleEdit.branchForRule(desc, rule) : null;
                out.push({
                    known: known,
                    raw: rule,
                    value: known ? rule[desc.discriminator] : '',
                    params: branch ? branch.params : [],
                    brokenText: known ? '' : ruleEdit.summarize(desc, rule).text,
                    text: this.rawText(rule),
                });
            }
            return out;
        },
    },
    methods: {
        /** 提交新数组（rule_edit 的纯函数已经深拷贝，这里再兜一层防止 props 泄漏） */
        _emit: function (rules) {
            this.$emit('change', JSON.parse(JSON.stringify(rules)));
        },
        onBranchChange: function (index, value) {
            this._emit(ruleEdit.rebuildForBranch(this.spec, this.rules[index], value));
        },
        onFieldChange: function (index, field, value) {
            this._emit(ruleEdit.setField(this.rules, index, field, value));
        },
        onNumberChange: function (index, control, raw) {
            var num = control.integer ? parseInt(raw, 10) : parseFloat(raw);
            if (!isFinite(num)) num = 0;
            this._emit(ruleEdit.setField(this.rules, index, control.field, num));
        },
        onAdd: function () {
            this._emit(ruleEdit.addRule(this.rules, this.spec));
        },
        onRemove: function (index) {
            this._emit(ruleEdit.removeRule(this.rules, index));
        },
        onMove: function (index, delta) {
            this._emit(ruleEdit.moveRule(this.rules, index, delta));
        },
        onEnable: function () {
            this.$emit('enable');
        },
        onReset: function () {
            this.$emit('reset');
        },
        /** 行级红框：问题路径形如 orient.target_relations.2.relation */
        rowClass: function (index) {
            if (!this.issueBase) return '';
            var issues = this.fieldIssues(this.issueBase + '.' + index);
            var level = validationTypes.resolveIssueLevel(issues);
            return level === 'none' ? '' : 'mm-rule-row-' + level;
        },
        /**
         * 关系列着色：选中值与其各个 <option> 同色（hostile 红 / friendly 绿 /
         * neutral 琥珀 / unknown 灰）。下拉展开后每个选项各用自己的颜色，
         * 而不是继承选中值的颜色。非关系列返回 null，不染色。
         */
        commonStyle: function (control, value) {
            if (!control || control.field !== this._relationField()) return null;
            return { color: RULE_RELATION_COLORS[ruleEdit.relationLevel(value)] };
        },
        /** 描述里取「目标关系」公共列（没有就取第一列） */
        _relationField: function () {
            var common = (this.spec && this.spec.common) || [];
            for (var i = 0; i < common.length; i++) {
                if (common[i].field === 'relation') return 'relation';
            }
            return common.length > 0 ? common[0].field : '';
        },
        rawText: function (rule) {
            try {
                var text = JSON.stringify(rule);
                if (typeof text !== 'string') text = String(rule);
                return text.length > 80 ? text.substring(0, 80) + '…' : text;
            } catch (_e) {
                return String(rule);
            }
        },
    },
});

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {};
}
