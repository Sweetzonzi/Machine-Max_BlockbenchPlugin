'use strict';

var fs = require('fs');
var path = require('path');
var projectService = require('./aging_texture_project.js');

var RESOURCE_SEGMENT_RE = /^[a-z0-9_.-]+$/;
var WINDOWS_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function safeSegments(value, label) {
    var text = String(value || '').replace(/\\/g, '/');
    if (!text) return [];
    if (text.charAt(0) === '/' || /^[a-z]:/i.test(text)) throw new Error(label + ' 不能是绝对路径');
    var segments = text.split('/');
    segments.forEach(function (segment) {
        if (!segment || segment === '.' || segment === '..' || !RESOURCE_SEGMENT_RE.test(segment)) {
            throw new Error(label + ' 含有不安全的路径段: ' + segment);
        }
    });
    return segments;
}

function assertContained(root, target) {
    var relative = path.relative(root, target);
    if (!relative || relative === '.') return;
    if (relative === '..' || relative.indexOf('..' + path.sep) === 0 || path.isAbsolute(relative)) {
        throw new Error('导出路径越出所选目录');
    }
}

function pngBuffer(texture) {
    var dataUrl = texture.canvas.toDataURL('image/png');
    var match = /^data:image\/png;base64,([a-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) throw new Error('无法将贴图编码为 PNG: ' + texture.name);
    return Buffer.from(match[1], 'base64');
}

function planExport(rootDirectory, sources) {
    if (!rootDirectory || typeof rootDirectory !== 'string') throw new Error('请选择 PNG 导出目录');
    var root = path.resolve(rootDirectory);
    var files = [];
    var targetMap = {};
    var alphaWarnings = [];

    (sources || []).forEach(function (source) {
        var folders = safeSegments(source.sourceFolder, '纹理文件夹');
        for (var stage = 1; stage <= projectService.STAGE_COUNT; stage++) {
            var record = projectService.inspectOutput(source, stage);
            if (!record) throw new Error('阶段 ' + stage + ' 的生成纹理缺失: ' + source.sourceName);
            var fileStem = String(record.output.name || record.texture.name || '').replace(/\.[^.]+$/, '');
            if (!fileStem || !RESOURCE_SEGMENT_RE.test(fileStem) || WINDOWS_DEVICE_RE.test(fileStem)) {
                throw new Error('阶段贴图名称不符合资源路径规则: ' + fileStem);
            }
            var width = record.texture.canvas.width;
            var height = record.texture.canvas.height;
            if (width !== Number(record.output.width) || height !== Number(record.output.height)) {
                throw new Error('阶段贴图尺寸已变化，不能按生成记录导出: ' + record.texture.name);
            }
            var image = record.texture.ctx.getImageData(0, 0, width, height);
            var nonBinary = 0;
            for (var i = 3; i < image.data.length; i += 4) {
                if (image.data[i] !== 0 && image.data[i] !== 255) nonBinary++;
            }
            if (nonBinary) alphaWarnings.push({ texture: record.texture.name, pixels: nonBinary });

            var target = path.resolve(root, folders.join(path.sep), fileStem + '.png');
            assertContained(root, target);
            var targetKey = path.sep === '\\' ? target.toLowerCase() : target;
            if (targetMap[targetKey]) throw new Error('多个阶段贴图会写入同一路径: ' + target);
            targetMap[targetKey] = true;
            files.push({
                sourceUuid: source.sourceUuid,
                sourceName: source.sourceName,
                stage: stage,
                texture: record.texture,
                target: target,
                exists: fs.existsSync(target),
                content: pngBuffer(record.texture),
            });
        }
    });

    if (alphaWarnings.length) {
        var detail = alphaWarnings.slice(0, 5).map(function (item) {
            return item.texture + ' (' + item.pixels + ' 个半透明像素)';
        }).join('、');
        throw new Error('做旧阶段贴图必须使用二值 alpha。请在 Paint 模式修复：' + detail);
    }
    return {
        root: root,
        files: files,
        overwriteCount: files.filter(function (file) { return file.exists; }).length,
        newCount: files.filter(function (file) { return !file.exists; }).length,
    };
}

function writePlan(plan) {
    if (!plan || !Array.isArray(plan.files) || !plan.root) throw new Error('导出计划无效');
    var token = Date.now().toString(36) + '-' + Math.floor(Math.random() * 0x1000000).toString(36);
    var staged = [];
    var committed = [];

    try {
        plan.files.forEach(function (file, index) {
            fs.mkdirSync(path.dirname(file.target), { recursive: true });
            if (!file.exists && fs.existsSync(file.target)) {
                throw new Error('导出期间出现同名文件，已停止以避免未经确认覆盖: ' + file.target);
            }
            var temp = file.target + '.mm-aging-' + token + '-' + index + '.tmp';
            fs.writeFileSync(temp, file.content);
            staged.push({ file: file, temp: temp, backup: '', hadOriginal: fs.existsSync(file.target) });
        });

        staged.forEach(function (entry, index) {
            if (entry.hadOriginal) {
                entry.backup = entry.file.target + '.mm-aging-' + token + '-' + index + '.bak';
                fs.renameSync(entry.file.target, entry.backup);
            }
            fs.renameSync(entry.temp, entry.file.target);
            committed.push(entry);
        });
    } catch (e) {
        for (var i = committed.length - 1; i >= 0; i--) {
            var entry = committed[i];
            if (fs.existsSync(entry.file.target)) fs.unlinkSync(entry.file.target);
            if (entry.backup && fs.existsSync(entry.backup)) fs.renameSync(entry.backup, entry.file.target);
        }
        staged.forEach(function (entry) {
            if (fs.existsSync(entry.temp)) fs.unlinkSync(entry.temp);
            if (entry.backup && fs.existsSync(entry.backup) && !fs.existsSync(entry.file.target)) {
                fs.renameSync(entry.backup, entry.file.target);
            }
        });
        throw e;
    }

    staged.forEach(function (entry) {
        if (entry.backup && fs.existsSync(entry.backup)) fs.unlinkSync(entry.backup);
    });
    return staged.map(function (entry) { return entry.file.target; });
}

module.exports = {
    planExport: planExport,
    writePlan: writePlan,
    _internals: {
        safeSegments: safeSegments,
        assertContained: assertContained,
        pngBuffer: pngBuffer,
    },
};
