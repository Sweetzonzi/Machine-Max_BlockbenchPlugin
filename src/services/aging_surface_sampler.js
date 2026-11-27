'use strict';

var DIRECTIONS = {
    north: [0, 0, -1],
    south: [0, 0, 1],
    east: [1, 0, 0],
    west: [-1, 0, 0],
    up: [0, 1, 0],
    down: [0, -1, 0],
};

function textureOf(face) {
    try {
        return face && typeof face.getTexture === 'function' ? face.getTexture() : null;
    } catch (e) {
        return null;
    }
}

function textureUuid(texture) {
    return texture && typeof texture.uuid === 'string' ? texture.uuid : '';
}

function inspectProjectTextures() {
    var textures = (Project && Project !== 0 && Array.isArray(Project.textures)) ? Project.textures : [];
    var cubeList = (typeof Cube !== 'undefined' && Array.isArray(Cube.all)) ? Cube.all : [];
    var counts = {};
    var materials = {};
    textures.forEach(function (texture) {
        if (texture && texture.uuid) counts[texture.uuid] = 0;
    });

    cubeList.forEach(function (cube) {
        Object.keys(cube.faces || {}).forEach(function (key) {
            var face = cube.faces[key];
            var texture = textureOf(face);
            var uuid = textureUuid(texture);
            if (uuid && Object.prototype.hasOwnProperty.call(counts, uuid)) counts[uuid]++;
            var material = String(face && face.material_name || '').trim();
            if (uuid && material) {
                if (!materials[uuid]) materials[uuid] = {};
                materials[uuid][material] = true;
            }
        });
    });

    return {
        faceCounts: counts,
        materialNames: Object.keys(materials).reduce(function (all, uuid) {
            Object.keys(materials[uuid]).forEach(function (name) { all[name] = true; });
            return all;
        }, {}),
    };
}

function vectorDistance(a, b) {
    var x = a[0] - b[0];
    var y = a[1] - b[1];
    var z = a[2] - b[2];
    return Math.sqrt(x * x + y * y + z * z);
}

function median(values) {
    if (!values.length) return 1;
    values.sort(function (a, b) { return a - b; });
    var middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function localPointToWorld(cube, local) {
    if (!cube.mesh || !cube.mesh.matrixWorld || typeof local.applyMatrix4 !== 'function') {
        throw new Error('方块「' + (cube.name || '?') + '」尚未建立 Blockbench 几何');
    }
    // CubeFace.UVToLocal already returns mesh-local coordinates relative to cube.origin.
    local.applyMatrix4(cube.mesh.matrixWorld);
    return [local.x, local.y, local.z];
}

function worldNormal(cube, direction) {
    if (typeof THREE === 'undefined' || !cube.mesh || !cube.mesh.matrixWorld) {
        throw new Error('Blockbench 的 3D 变换接口不可用');
    }
    var vector = new THREE.Vector3().fromArray(DIRECTIONS[direction] || [0, 1, 0]);
    var normalMatrix = new THREE.Matrix3().getNormalMatrix(cube.mesh.matrixWorld);
    vector.applyNormalMatrix(normalMatrix).normalize();
    return [vector.x, vector.y, vector.z];
}

function uvResolution(texture, axis) {
    var method = axis === 'x' ? 'getUVWidth' : 'getUVHeight';
    var fallback = axis === 'x' ? Project.texture_width : Project.texture_height;
    var value = texture && typeof texture[method] === 'function' ? Number(texture[method]()) : Number(fallback);
    return isFinite(value) && value > 0 ? value : 16;
}

function collectUnsupportedSelectedFaces(sourceIds) {
    var unsupported = [];
    var elements = (typeof Outliner !== 'undefined' && Array.isArray(Outliner.elements)) ? Outliner.elements : [];
    elements.forEach(function (element) {
        if (!element || element.type === 'cube' || !element.faces || typeof element.faces !== 'object') return;
        Object.keys(element.faces).forEach(function (key) {
            var face = element.faces[key];
            var texture = textureOf(face);
            if (sourceIds[textureUuid(texture)]) {
                unsupported.push((element.name || element.type || '未知几何') + ' / ' + key);
            }
        });
    });
    return unsupported;
}

function buildSurfaceMap(sourceTextures, excludedMaterials) {
    var sources = Array.isArray(sourceTextures) ? sourceTextures.filter(Boolean) : [];
    if (!sources.length) throw new Error('请至少选择一张源涂装');
    var width = Number(sources[0].width || (sources[0].canvas && sources[0].canvas.width));
    var height = Number(sources[0].height || (sources[0].canvas && sources[0].canvas.height));
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new Error('源涂装尺寸无效');
    }
    if (width * height > 4194304) throw new Error('单张源涂装超过 2048×2048 像素的首版处理上限');
    sources.forEach(function (texture) {
        var textureWidth = Number(texture.width || (texture.canvas && texture.canvas.width));
        var textureHeight = Number(texture.height || (texture.canvas && texture.canvas.height));
        if (textureWidth !== width || textureHeight !== height) {
            throw new Error('所选源涂装尺寸必须一致');
        }
    });

    var blockSize = typeof Format !== 'undefined' && Number(Format.block_size) > 0
        ? Number(Format.block_size) : 16;
    var textureResolutionScale = median(sources.map(function (texture) {
        var textureWidth = Number(texture.width || (texture.canvas && texture.canvas.width) || width);
        var textureHeight = Number(texture.height || (texture.canvas && texture.canvas.height) || height);
        var scaleX = textureWidth / uvResolution(texture, 'x') * blockSize;
        var scaleY = textureHeight / uvResolution(texture, 'y') * blockSize;
        return Math.sqrt(scaleX * scaleY);
    }).filter(function (value) { return isFinite(value) && value > 0; }));

    var sourceIds = {};
    sources.forEach(function (texture) { sourceIds[texture.uuid] = true; });
    var unsupported = collectUnsupportedSelectedFaces(sourceIds);
    if (unsupported.length) {
        throw new Error('所选贴图也用于非 Cube 几何，首版无法可靠采样：' + unsupported.slice(0, 5).join('、'));
    }

    var excluded = {};
    (excludedMaterials || []).forEach(function (name) { excluded[String(name)] = true; });
    var cubeList = (typeof Cube !== 'undefined' && Array.isArray(Cube.all)) ? Cube.all : [];
    var faceRecords = [];
    var eligibleFaceCount = 0;
    var mappedSourceIds = {};
    cubeList.forEach(function (cube) {
        Object.keys(cube.faces || {}).forEach(function (key) {
            var face = cube.faces[key];
            if (!face || face.enabled === false) return;
            var faceTexture = textureOf(face);
            var faceTextureId = textureUuid(faceTexture);
            if (!sourceIds[faceTextureId]) return;
            if (typeof face.UVToLocal !== 'function' || !Array.isArray(face.uv) || face.uv.length < 4) {
                throw new Error('Cube 面缺少 UV 到模型坐标的映射接口: ' + (cube.name || '?') + ' / ' + key);
            }
            var isExcluded = !!excluded[String(face.material_name || '').trim()];
            if (!isExcluded) {
                mappedSourceIds[faceTextureId] = true;
                eligibleFaceCount++;
            }
            faceRecords.push({ cube: cube, face: face, texture: faceTexture, key: key, excluded: isExcluded });
        });
    });

    if (!eligibleFaceCount) {
        throw new Error('没有找到绑定到所选源涂装的 Cube 面。至少选择一张当前用于模型面的贴图；其余替换涂装可以尚未绑定。');
    }

    var count = width * height;
    var mask = new Uint8Array(count);
    var seenFaceMasks = Object.create(null);
    var positions = new Float32Array(count * 3);
    var normals = new Float32Array(count * 3);
    var edgeDistance = new Float32Array(count);
    var pixelDensity = new Float32Array(count);
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    var mappedTexels = 0;
    var duplicateTexels = 0;
    var overlapTexels = 0;

    faceRecords.forEach(function (record) {
        var cube = record.cube;
        var face = record.face;
        var texture = record.texture;
        var textureId = textureUuid(texture);
        if (!seenFaceMasks[textureId]) seenFaceMasks[textureId] = new Uint8Array(count);
        var seenFaceMask = seenFaceMasks[textureId];
        var uvWidth = uvResolution(texture, 'x');
        var uvHeight = uvResolution(texture, 'y');
        var uv = face.uv.map(Number);
        var du = uv[2] - uv[0];
        var dv = uv[3] - uv[1];
        if (!isFinite(du) || !isFinite(dv) || Math.abs(du) < 1e-8 || Math.abs(dv) < 1e-8) return;

        var xScale = width / uvWidth;
        var yScale = height / uvHeight;
        var xStart = Math.max(0, Math.floor(Math.min(uv[0], uv[2]) * xScale));
        var xEnd = Math.min(width, Math.ceil(Math.max(uv[0], uv[2]) * xScale));
        var yStart = Math.max(0, Math.floor(Math.min(uv[1], uv[3]) * yScale));
        var yEnd = Math.min(height, Math.ceil(Math.max(uv[1], uv[3]) * yScale));
        if (xStart >= xEnd || yStart >= yEnd) return;

        var normal = null;
        var faceWidth = 0;
        var faceHeight = 0;
        var facePixelDensity = 0;
        if (!record.excluded) {
            if (cube.mesh && typeof cube.mesh.updateWorldMatrix === 'function') cube.mesh.updateWorldMatrix(true, false);
            else if (cube.mesh && typeof cube.mesh.updateMatrixWorld === 'function') cube.mesh.updateMatrixWorld(true);
            normal = worldNormal(cube, face.direction);
            var corner00 = localPointToWorld(cube, face.UVToLocal([0, 0]));
            var corner10 = localPointToWorld(cube, face.UVToLocal([1, 0]));
            var corner01 = localPointToWorld(cube, face.UVToLocal([0, 1]));
            faceWidth = vectorDistance(corner00, corner10);
            faceHeight = vectorDistance(corner00, corner01);
            var densityU = Math.abs(du) * xScale / faceWidth;
            var densityV = Math.abs(dv) * yScale / faceHeight;
            if (isFinite(densityU) && densityU > 0 && isFinite(densityV) && densityV > 0) {
                facePixelDensity = Math.sqrt(densityU * densityV);
            }
        }

        for (var y = yStart; y < yEnd; y++) {
            var uvY = (y + 0.5) / yScale;
            var v = (uvY - uv[1]) / dv;
            if (v < 0 || v > 1) continue;
            for (var x = xStart; x < xEnd; x++) {
                var uvX = (x + 0.5) / xScale;
                var u = (uvX - uv[0]) / du;
                if (u < 0 || u > 1) continue;
                var index = y * width + x;
                if (seenFaceMask[index] === 1) {
                    overlapTexels++;
                    seenFaceMask[index] = 2;
                } else if (!seenFaceMask[index]) {
                    seenFaceMask[index] = 1;
                }
                if (record.excluded) continue;

                var point = localPointToWorld(cube, face.UVToLocal([u, v]));
                if (mask[index]) {
                    var previousOffset = index * 3;
                    var previousPoint = [positions[previousOffset], positions[previousOffset + 1], positions[previousOffset + 2]];
                    var previousNormal = [normals[previousOffset], normals[previousOffset + 1], normals[previousOffset + 2]];
                    var normalDot = previousNormal[0] * normal[0] + previousNormal[1] * normal[1] + previousNormal[2] * normal[2];
                    if (vectorDistance(previousPoint, point) <= 0.05 && normalDot >= 0.98) duplicateTexels++;
                } else {
                    mappedTexels++;
                }
                mask[index] = 1;
                var offset = index * 3;
                positions[offset] = point[0];
                positions[offset + 1] = point[1];
                positions[offset + 2] = point[2];
                normals[offset] = normal[0];
                normals[offset + 1] = normal[1];
                normals[offset + 2] = normal[2];
                edgeDistance[index] = Math.min(u * faceWidth, (1 - u) * faceWidth, v * faceHeight, (1 - v) * faceHeight);
                pixelDensity[index] = facePixelDensity;
                for (var axis = 0; axis < 3; axis++) {
                    min[axis] = Math.min(min[axis], point[axis]);
                    max[axis] = Math.max(max[axis], point[axis]);
                }
            }
        }
    });

    if (!mappedTexels) throw new Error('所选面没有落在源涂装画布范围内的 UV 像素');
    if (!isFinite(min[0])) throw new Error('无法计算模型表面范围');

    var densitySamples = [];
    for (var densityIndex = 0; densityIndex < count; densityIndex++) {
        if (mask[densityIndex] && pixelDensity[densityIndex] > 0) densitySamples.push(pixelDensity[densityIndex]);
    }

    return {
        width: width,
        height: height,
        mask: mask,
        positions: positions,
        normals: normals,
        edgeDistance: edgeDistance,
        pixelDensity: pixelDensity,
        medianPixelDensity: median(densitySamples),
        textureResolutionScale: textureResolutionScale,
        blockSize: blockSize,
        bounds: { min: min, max: max },
        mappedTexels: mappedTexels,
        duplicateTexels: duplicateTexels,
        overlapTexels: overlapTexels,
        faceCount: eligibleFaceCount,
        referenceTextureIds: Object.keys(mappedSourceIds),
    };
}

module.exports = {
    inspectProjectTextures: inspectProjectTextures,
    buildSurfaceMap: buildSurfaceMap,
    _internals: {
        textureOf: textureOf,
        textureUuid: textureUuid,
        vectorDistance: vectorDistance,
        uvResolution: uvResolution,
    },
};
