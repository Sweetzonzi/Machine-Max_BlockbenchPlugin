/**
 * MachineMax Blockbench 插件 — 构建脚本
 *
 * 将 src/ 目录下的多文件项目打包为单一 .js 文件，
 * 供 Blockbench 插件系统加载（Blockbench 仅支持单文件或 URL 加载）。
 *
 * 技术原理：
 * - 使用 esbuild 将分散的模块打包为 IIFE（立即执行函数表达式）
 * - 内部 require('./xxx') 在构建时由 esbuild 解析合并
 * - require('fs') / require('path') 标记为 external，运行时由 Blockbench 的 scoped_require 处理
 * - module.exports 模式被 esbuild 转换为 IIFE 闭包内的变量引用
 */

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST, 'machine_max_bb_plugin.js');

/** 从 package.json 读取版本号，作为单一版本源 */
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')).version;

const isWatch = process.argv.includes('--watch');

/** 读取 CSS 文件内容，转换为 JS 字符串字面量 */
function loadCSS(cssFilePath) {
    if (!fs.existsSync(cssFilePath)) return '';
    const css = fs.readFileSync(cssFilePath, 'utf-8').trim();
    return JSON.stringify(css);
}

/** 读取 HTML 模板文件，转换为 JS 字符串字面量 */
function loadHTML(htmlFilePath) {
    if (!fs.existsSync(htmlFilePath)) return '';
    const html = fs.readFileSync(htmlFilePath, 'utf-8').trim();
    return JSON.stringify(html);
}

/**
 * 批量加载 ui/panels/ 目录下的全部 HTML 模板文件，
 * 每个文件生成一个独立的 TEMPLATE_XXX 常量。
 * 主模板 part_definition_panel.html → TEMPLATE_PART_PANEL（保持兼容）
 * 其他子模板如 sub_part_panel.html → TEMPLATE_SUB_PART_PANEL
 */
function loadAllHTMLTemplates(panelsDir) {
    const result = {};
    if (!fs.existsSync(panelsDir)) return result;
    const files = fs.readdirSync(panelsDir).filter(f => f.endsWith('.html') && f !== 'part_definition_panel.html');
    // 先加载主模板（保持现有常量名 TEMPLATE_PART_PANEL）
    const mainPath = path.join(panelsDir, 'part_definition_panel.html');
    if (fs.existsSync(mainPath)) {
        result['TEMPLATE_PART_PANEL'] = JSON.stringify(fs.readFileSync(mainPath, 'utf-8').trim());
    }
    // 加载子模板：sub_part_panel.html → TEMPLATE_SUB_PART_PANEL
    for (const file of files) {
        const basename = path.basename(file, '.html');
        const constName = 'TEMPLATE_' + basename.toUpperCase();
        result[constName] = JSON.stringify(fs.readFileSync(path.join(panelsDir, file), 'utf-8').trim());
    }
    return result;
}

/**
 * 递归收集指定目录下所有 .json 文件，返回 { filename: content } 映射。
 * filename 是相对于 baseDir 的路径（使用 / 分隔），content 是文件原始内容。
 */
function collectJSONFiles(dir, baseDir) {
    const result = {};
    if (!fs.existsSync(dir)) return result;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            // 递归子目录，合并结果
            const sub = collectJSONFiles(fullPath, baseDir);
            Object.assign(result, sub);
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
            const relative = path.relative(baseDir, fullPath).replace(/\\/g, '/');
            result[relative] = fs.readFileSync(fullPath, 'utf-8').trim();
        }
    }
    return result;
}

/**
 * 递归收集指定目录下所有文件，返回 { filename: content } 映射。
 * filename 是相对于 baseDir 的路径（使用 / 分隔），content 是文件原始内容。
 * 与 collectJSONFiles 不同，不限制扩展名。
 */
function collectAllFiles(dir, baseDir) {
    const result = {};
    if (!fs.existsSync(dir)) return result;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const sub = collectAllFiles(fullPath, baseDir);
            Object.assign(result, sub);
        } else if (entry.isFile()) {
            const relative = path.relative(baseDir, fullPath).replace(/\\/g, '/');
            result[relative] = fs.readFileSync(fullPath, 'utf-8').trim();
        }
    }
    return result;
}

/**
 * 剥离 JSON 内容中的 // 单行注释（支持 inline 和独立行注释）。
 *
 * 通过跟踪双引号的奇偶性来判断 // 是否出现在字符串字面量内部，
 * 避免误删 URL（如 "http://example.com"）中的 //。
 *
 * @param {string} content - 包含 // 注释的类 JSON 文本
 * @returns {string} 剥离注释后的纯 JSON 文本
 */
function stripJsonComments(content) {
    const lines = content.split('\n');
    const result = [];

    for (const line of lines) {
        let inString = false;
        let commentStart = -1;

        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"' && (i === 0 || line[i - 1] !== '\\')) {
                inString = !inString;
            } else if (ch === '/' && line[i + 1] === '/' && !inString) {
                commentStart = i;
                break;
            }
        }

        if (commentStart >= 0) {
            const stripped = line.substring(0, commentStart);
            // 保留非空白行（可能是注释行，去掉注释后为空则跳过）
            if (stripped.trim().length > 0) {
                result.push(stripped);
            }
        } else {
            result.push(line);
        }
    }

    return result.join('\n');
}

/**
 * 将 collectJSONFiles 产出的原始映射规范化为与 content_pack.readAllDefs() 一致的格式。
 *
 * collectJSONFiles 产出格式：
 *   { "subdir/file.json": "{\"key\":\"value\"}" }
 *
 * 规范化后格式：
 *   { "file": { key: "value } }
 *
 * 操作：(1) 去除键的 .json 扩展名 (2) 去除键的子目录前缀 (3) 剥离注释后 JSON.parse 为对象
 *
 * @param {Object<string, string>} raw - collectJSONFiles 返回的原始映射
 * @returns {Object<string, Object>} 规范化后的映射
 */
function normalizeDefFiles(raw) {
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
        // 去除 .json 扩展名
        let defId = key.endsWith('.json') ? key.slice(0, -5) : key;
        // 去除子目录前缀（仅保留文件名）
        const lastSlash = defId.lastIndexOf('/');
        if (lastSlash >= 0) {
            defId = defId.substring(lastSlash + 1);
        }
        // 剥离注释后解析 JSON 字符串为对象
        let parsedValue = value;
        if (typeof value === 'string') {
            try {
                const stripped = stripJsonComments(value);
                parsedValue = JSON.parse(stripped);
            } catch (e) {
                console.warn('normalizeDefFiles: JSON 解析失败，保留原值 ' + key + ': ' + e.message);
            }
        }
        result[defId] = parsedValue;
    }
    return result;
}

/**
 * 加载内置基础内容包（src/builtin/builtin/），即 machine_max:builtin。
 * 返回 esbuild define 常量映射。
 * 抛出清晰错误如果目录不存在。
 *
 * 内置包提供通用连接点（6方向 fixed、轻/中/重三级轮毂与 X/Y 轴通用铰链）、
 * 子系统模板（按型号名索引，数量随包增长）和基础材料。
 * 这些是所有内容包共享的基类定义，由 Mod 自动提供。
 *
 * 规范化后的 define 常量值为 JSON 对象字符串，
 * 格式与 content_pack.readAllDefs() 输出一致。
 */
function loadBuiltinPack() {
    const packDir = path.join(SRC, 'builtin', 'builtin');
    if (!fs.existsSync(packDir)) {
        throw new Error(
            '内置基础内容包目录不存在: ' + packDir + '\n' +
            '请确保 src/builtin/builtin/ 已正确复制。'
        );
    }

    // 读取 meta.json
    const metaPath = path.join(packDir, 'meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));

    // 递归收集 materials / connectors / subsystems / control_groups / projectiles 并规范化
    const machineMaxDir = path.join(packDir, 'machine_max');
    const materialsRaw = collectJSONFiles(path.join(machineMaxDir, 'materials'), path.join(machineMaxDir, 'materials'));
    const connectorsRaw = collectJSONFiles(path.join(machineMaxDir, 'connectors'), path.join(machineMaxDir, 'connectors'));
    const subsystemsRaw = collectJSONFiles(path.join(machineMaxDir, 'subsystems'), path.join(machineMaxDir, 'subsystems'));
    const controlGroupsRaw = collectJSONFiles(path.join(machineMaxDir, 'control_groups'), path.join(machineMaxDir, 'control_groups'));
    const projectilesRaw = collectJSONFiles(path.join(machineMaxDir, 'projectiles'), path.join(machineMaxDir, 'projectiles'));

    const materials = normalizeDefFiles(materialsRaw);
    const connectors = normalizeDefFiles(connectorsRaw);
    const subsystems = normalizeDefFiles(subsystemsRaw);
    const controlGroups = normalizeDefFiles(controlGroupsRaw);
    const projectiles = normalizeDefFiles(projectilesRaw);

    return {
        '__BUILTIN_PACK_META__': JSON.stringify(meta),
        '__BUILTIN_MATERIALS__': JSON.stringify(materials),
        '__BUILTIN_CONNECTORS__': JSON.stringify(connectors),
        '__BUILTIN_SUBSYSTEMS__': JSON.stringify(subsystems),
        '__BUILTIN_CONTROL_GROUPS__': JSON.stringify(controlGroups),
        '__BUILTIN_PROJECTILES__': JSON.stringify(projectiles),
        '__BUILTIN_LANG__': JSON.stringify(loadBuiltinLang(machineMaxDir)),
        _packStats: { materials: Object.keys(materials).length, connectors: Object.keys(connectors).length, subsystems: Object.keys(subsystems).length, controlGroups: Object.keys(controlGroups).length, projectiles: Object.keys(projectiles).length },
    };
}

/**
 * 读取内置包的 lang/*.json（`{ zh_cn: {key: value}, en_us: {...} }`）。
 *
 * 用途是让 lang 生成器知道哪些 `machine_max` 共享词条已经由内置包提供：
 * 作者新建的连接点/子系统键默认落这个命名空间，这些词条不该被插件用
 * `_toDisplayName` 生成的名字覆盖掉。
 */
function loadBuiltinLang(machineMaxDir) {
    const langDir = path.join(machineMaxDir, 'lang');
    const result = {};
    if (!fs.existsSync(langDir)) return result;
    for (const name of fs.readdirSync(langDir)) {
        if (!name.endsWith('.json')) continue;
        const locale = name.slice(0, -5);
        const file = path.join(langDir, name);
        try {
            result[locale] = JSON.parse(stripJsonComments(fs.readFileSync(file, 'utf-8')));
        } catch (e) {
            console.warn('loadBuiltinLang: 解析失败 ' + file + ': ' + e.message);
        }
    }
    return result;
}

/**
 * 加载内置内容包 docs/ 目录的中英文 schema 文件。
 * 文件使用 locale 前缀（en_us/、zh_cn/）组织在键中，
 * 直接完整路径相对于 docs/，如 "en_us/schemas/base/axis.schema.json"。
 * 返回 esbuild define 常量映射。
 */
function loadSchemas() {
    const schemasDir = path.join(SRC, 'builtin', 'builtin', 'machine_max', 'docs');
    if (!fs.existsSync(schemasDir)) {
        throw new Error('内置内容包 docs 目录不存在: ' + schemasDir);
    }
    const files = collectAllFiles(schemasDir, schemasDir);
    const fileCount = Object.keys(files).length;
    console.log(`📐 Schema 文件: ${fileCount} 个`);
    return {
        '__SCHEMAS__': JSON.stringify(files),
    };
}

/** esbuild 构建配置 */
function getConfig() {
    const cssLiteral = loadCSS(path.join(SRC, 'styles', 'mm_mode.css'));
    const templates = loadAllHTMLTemplates(path.join(SRC, 'ui', 'panels'));
    const packDefines = loadBuiltinPack();
    const schemaDefines = loadSchemas();
    const packStats = packDefines._packStats;
    delete packDefines._packStats;
    const defines = Object.assign({
        'CSS_MM_MODE': cssLiteral || '""',
        '__DEBUG_ENABLED__': 'true',
        '__PLUGIN_VERSION__': JSON.stringify(PLUGIN_VERSION),
    }, templates, packDefines, schemaDefines);

    return {
        entryPoints: [path.join(SRC, 'plugin.js')],
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: ['es2020'],
        outfile: OUT_FILE,
        external: ['fs', 'path', 'zlib'],
        legalComments: 'none',
        define: defines,
        _packStats: packStats,
        banner: {
            js: [
                '// ============================================================',
                '// MachineMax Blockbench Plugin v' + PLUGIN_VERSION,
                '// 打包文件 — 由 scripts/build.js 自动生成',
                '// 源文件在 src/ 目录，修改后运行 npm run build 重新生成',
                '// ============================================================',
                '',
            ].join('\n'),
        },
    };
}

/** 输出文件大小 */
function formatSize(filePath) {
    try {
        const bytes = fs.statSync(filePath).size;
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    } catch {
        return '?';
    }
}

/**
 * 构建产物断言：确认已移除的历史噪音没有回流。
 *
 * - `require("electron")`：插件的 scoped require 白名单不含 electron，必然抛错；
 * - `read_mode:`：Blockbench 的选项名是 `readtype`（`read_mode` 是笔误，曾静默无效）。
 *
 * 注意：不要断言 `readtype` 不存在 —— 拖拽处理器注册本来就合法使用它。
 */
const FORBIDDEN_PATTERNS = [
    {
        pattern: /__require\(\s*["']electron["']\s*\)|\brequire\(\s*["']electron["']\s*\)/,
        label: 'require("electron")（scoped require 白名单不含 electron）',
    },
    {
        pattern: /\bread_mode\s*:/,
        label: 'read_mode（Blockbench 的选项名是 readtype）',
    },
];

/**
 * 检查一段文本是否含禁止模式，返回问题描述数组（空数组 = 通过）。
 * dist 内嵌了约 1.9 MB 的内置 docs/schema 文本，因此源码也要单独断言。
 */
function findForbiddenPatterns(text, label) {
    const problems = [];
    for (const item of FORBIDDEN_PATTERNS) {
        if (item.pattern.test(text)) problems.push(`${label} 仍含 ${item.label}`);
    }
    return problems;
}

/** 执行一次构建 */
async function buildOnce() {
    console.log('\n🔨 构建 MachineMax Blockbench 插件...');

    const tmpFile = OUT_FILE + '.tmp';

    try {
        if (!fs.existsSync(DIST)) {
            fs.mkdirSync(DIST, { recursive: true });
        }

        const config = getConfig();
        const packStats = config._packStats;
        delete config._packStats;

        // 先写临时文件：断言通过后才落盘，避免坏产物覆盖 dist
        config.outfile = tmpFile;
        const result = await esbuild.build(config);
        const warnings = result.warnings || [];

        // 构建断言：dist 产物 + 菜单源码（dist 内嵌 docs 文本，源码断言兜底）
        const problems = []
            .concat(findForbiddenPatterns(fs.readFileSync(tmpFile, 'utf-8'), 'dist'))
            .concat(findForbiddenPatterns(
                fs.readFileSync(path.join(SRC, 'ui', 'menu.js'), 'utf-8'),
                'src/ui/menu.js'
            ));
        if (problems.length > 0) {
            console.error('❌ 构建断言失败：');
            problems.forEach((p) => console.error('   ' + p));
            fs.unlinkSync(tmpFile);
            return false;
        }
        fs.renameSync(tmpFile, OUT_FILE);

        // 输出内置包统计
        if (packStats) {
            console.log(`📦 内置基础包 (machine_max:builtin): ${packStats.materials} materials, ${packStats.connectors} connectors, ${packStats.subsystems} subsystems, ${packStats.controlGroups} control_groups, ${packStats.projectiles} projectiles`);
        }

        if (warnings.length > 0) {
            console.warn('⚠️  构建警告:');
            warnings.forEach(w => console.warn(`   ${w.text}`));
        }

        console.log(`✅ 构建成功 → ${OUT_FILE}`);
        console.log(`   大小: ${formatSize(OUT_FILE)}`);

        // 同步 bbplugin.json 版本号，使其与 package.json 保持一致
        const bbpluginPath = path.join(ROOT, 'bbplugin.json');
        if (fs.existsSync(bbpluginPath)) {
            const bbplugin = JSON.parse(fs.readFileSync(bbpluginPath, 'utf-8'));
            if (bbplugin.version !== PLUGIN_VERSION) {
                bbplugin.version = PLUGIN_VERSION;
                fs.writeFileSync(bbpluginPath, JSON.stringify(bbplugin, null, 4) + '\n', 'utf-8');
                console.log(`   bbplugin.json 版本已同步 → v${PLUGIN_VERSION}`);
            }
        }

        return true;
    } catch (e) {
        if (fs.existsSync(tmpFile)) {
            try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
        }
        console.error('❌ 构建失败:', e.message);
        if (e.errors) {
            e.errors.forEach(err => {
                console.error(`   ${err.text} (${err.location?.file}:${err.location?.line})`);
            });
        }
        return false;
    }
}

/** 监听模式 */
async function watch() {
    console.log('\n👀 监听模式启动中...');

    try {
        if (!fs.existsSync(DIST)) {
            fs.mkdirSync(DIST, { recursive: true });
        }

        const ctx = await esbuild.context(getConfig());
        await ctx.watch();
        console.log('👀 监听中... 文件变更后自动重新构建');
        console.log('   按 Ctrl+C 停止\n');
    } catch (e) {
        console.error('❌ 监听模式启动失败:', e.message);
        process.exit(1);
    }
}

/** 主流程 */
async function main() {
    if (isWatch) {
        await watch();
    } else {
        const ok = await buildOnce();
        if (!ok) process.exit(1);
    }
}

main();
