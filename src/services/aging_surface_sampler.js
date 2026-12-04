'use strict';

var DIRECTIONS = {
    north: [0, 0, -1],
    south: [0, 0, 1],
    east: [1, 0, 0],
    west: [-1, 0, 0],
    up: [0, 1, 0],
    down: [0, -1, 0],
};
// Adjacent faces on the u0, u1, v0, v1 edges of CubeFace.UVToLocal before UV rotation.
var CUBE_FACE_NEIGHBORS = {
    north: ['east', 'west', 'up', 'down'],
    south: ['west', 'east', 'up', 'down'],
    east: ['south', 'north', 'up', 'down'],
    west: ['north', 'south', 'up', 'down'],
    up: ['west', 'east', 'north', 'south'],
    down: ['west', 'east', 'south', 'north'],
};
var MAX_SURFACE_NODE_COUNT = 1048576;

function cubeFaceNeighbors(key, rotation) {
    var neighbors = CUBE_FACE_NEIGHBORS[key];
    if (!neighbors) return [];
    // UVToLocal maps (u, v) to (1 - v, u) per quarter turn. Mirroring changes
    // which pixels lie on u0/u1/v0/v1, not the physical edge associated with it.
    var turns = Math.ceil(Math.max(0, Number(rotation) || 0) / 90) % 4;
    for (var i = 0; i < turns; i++) neighbors = [neighbors[2], neighbors[3], neighbors[1], neighbors[0]];
    return neighbors;
}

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

function isElementVisible(element) {
    if (!element || element.visibility === false) return false;
    for (var mesh = element.mesh; mesh; mesh = mesh.parent) {
        if (mesh.visible === false) return false;
    }
    return true;
}

function captureVisibleCubes() {
    return new Set((typeof Cube !== 'undefined' && Array.isArray(Cube.all) ? Cube.all : []).filter(isElementVisible));
}

function collectUnsupportedSelectedFaces(sourceIds, visibleOnly) {
    var unsupported = [];
    var elements = (typeof Outliner !== 'undefined' && Array.isArray(Outliner.elements)) ? Outliner.elements : [];
    elements.forEach(function (element) {
        if (!element || element.type === 'cube' || !element.faces || typeof element.faces !== 'object'
            || (visibleOnly && !isElementVisible(element))) return;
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

function buildSurfaceMap(sourceTextures, excludedMaterials, visibleCubes) {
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
    var unsupported = collectUnsupportedSelectedFaces(sourceIds, !!visibleCubes);
    if (unsupported.length) {
        throw new Error('所选贴图也用于非 Cube 几何，首版无法可靠采样：' + unsupported.slice(0, 5).join('、'));
    }

    var excluded = {};
    (excludedMaterials || []).forEach(function (name) { excluded[String(name)] = true; });
    var cubeList = (typeof Cube !== 'undefined' && Array.isArray(Cube.all)) ? Cube.all : [];
    var faceRecords = [];
    var eligibleFaceCount = 0;
    var mappedSourceIds = {};
    cubeList.forEach(function (cube, cubeIndex) {
        var inScope = !visibleCubes || visibleCubes.has(cube);
        Object.keys(cube.faces || {}).forEach(function (key) {
            var face = cube.faces[key];
            if (!face || face.enabled === false) return;
            var faceTexture = textureOf(face);
            var faceTextureId = textureUuid(faceTexture);
            if (typeof face.UVToLocal !== 'function' || !Array.isArray(face.uv) || face.uv.length < 4) {
                if (inScope && sourceIds[faceTextureId]) {
                    throw new Error('Cube 面缺少 UV 到模型坐标的映射接口: ' + (cube.name || '?') + ' / ' + key);
                }
                return;
            }
            var isExcluded = !!excluded[String(face.material_name || '').trim()];
            var selected = !!sourceIds[faceTextureId];
            if (selected && !isExcluded && inScope) {
                mappedSourceIds[faceTextureId] = true;
                eligibleFaceCount++;
            }
            faceRecords.push({
                cube: cube,
                cubeIndex: cubeIndex,
                face: face,
                texture: faceTexture,
                key: key,
                selected: selected,
                excluded: isExcluded,
                inScope: inScope,
                eligible: selected && !isExcluded && inScope,
            });
        });
    });

    if (!eligibleFaceCount) {
        if (visibleCubes) throw new Error('没有可见且参与做旧的 Cube 面，请检查模型树显隐、贴图和材质排除。');
        throw new Error('没有找到绑定到所选源涂装的 Cube 面。至少选择一张当前用于模型面的贴图；其余替换涂装可以尚未绑定。');
    }

    var count = width * height;
    var plans = [];
    var nodeCount = 0;
    var updatedCubes = typeof WeakSet === 'function' ? new WeakSet() : null;
    faceRecords.forEach(function (record) {
        var texture = record.texture;
        var face = record.face;
        var uv = face.uv.map(Number);
        var du = uv[2] - uv[0];
        var dv = uv[3] - uv[1];
        if (!isFinite(du) || !isFinite(dv) || Math.abs(du) < 1e-8 || Math.abs(dv) < 1e-8) return;

        var xSamples = [];
        var ySamples = [];
        var xScale = 0;
        var yScale = 0;
        if (record.selected) {
            var uvWidth = uvResolution(texture, 'x');
            var uvHeight = uvResolution(texture, 'y');
            xScale = width / uvWidth;
            yScale = height / uvHeight;
            var xStart = Math.max(0, Math.floor(Math.min(uv[0], uv[2]) * xScale));
            var xEnd = Math.min(width, Math.ceil(Math.max(uv[0], uv[2]) * xScale));
            var yStart = Math.max(0, Math.floor(Math.min(uv[1], uv[3]) * yScale));
            var yEnd = Math.min(height, Math.ceil(Math.max(uv[1], uv[3]) * yScale));
            for (var x = xStart; x < xEnd; x++) {
                var u = ((x + 0.5) / xScale - uv[0]) / du;
                if (u >= 0 && u <= 1) xSamples.push({ pixel: x, coordinate: u });
            }
            for (var y = yStart; y < yEnd; y++) {
                var v = ((y + 0.5) / yScale - uv[1]) / dv;
                if (v >= 0 && v <= 1) ySamples.push({ pixel: y, coordinate: v });
            }
            if (!xSamples.length || !ySamples.length) return;
        }

        var plan = {
            record: record,
            uv: uv,
            du: du,
            dv: dv,
            xSamples: xSamples,
            ySamples: ySamples,
            width: xSamples.length,
            height: ySamples.length,
            xScale: xScale,
            yScale: yScale,
        };

        var cube = record.cube;
        if (!updatedCubes || !updatedCubes.has(cube)) {
            if (cube.mesh && typeof cube.mesh.updateWorldMatrix === 'function') cube.mesh.updateWorldMatrix(true, false);
            else if (cube.mesh && typeof cube.mesh.updateMatrixWorld === 'function') cube.mesh.updateMatrixWorld(true);
            if (updatedCubes) updatedCubes.add(cube);
        }
        // Blockbench takes atlas UVs, not normalized face coordinates.
        var corners = [
            localPointToWorld(cube, face.UVToLocal([uv[0], uv[1]])),
            localPointToWorld(cube, face.UVToLocal([uv[2], uv[1]])),
            localPointToWorld(cube, face.UVToLocal([uv[2], uv[3]])),
            localPointToWorld(cube, face.UVToLocal([uv[0], uv[3]])),
        ];
        var center = [0, 1, 2].map(function (axis) {
            return (corners[0][axis] + corners[1][axis] + corners[2][axis] + corners[3][axis]) / 4;
        });
        var faceWidth = vectorDistance(corners[0], corners[1]);
        var faceHeight = vectorDistance(corners[0], corners[3]);
        var densityU = record.selected ? Math.abs(du) * xScale / faceWidth : 0;
        var densityV = record.selected ? Math.abs(dv) * yScale / faceHeight : 0;
        plan.normal = worldNormal(cube, face.direction);
        plan.corners = corners;
        plan.center = center;
        plan.faceWidth = faceWidth;
        plan.faceHeight = faceHeight;
        var alongU = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
        var alongV = [corners[3][0] - corners[0][0], corners[3][1] - corners[0][1], corners[3][2] - corners[0][2]];
        var firstU = xSamples.length ? xSamples[0].coordinate : 0;
        var firstV = ySamples.length ? ySamples[0].coordinate : 0;
        plan.origin = [0, 1, 2].map(function (axis) {
            return corners[0][axis] + alongU[axis] * firstU + alongV[axis] * firstV;
        });
        plan.stepU = record.selected ? alongU.map(function (value) { return value / (du * xScale); }) : [0, 0, 0];
        plan.stepV = record.selected ? alongV.map(function (value) { return value / (dv * yScale); }) : [0, 0, 0];
        plan.pixelDensity = isFinite(densityU) && densityU > 0 && isFinite(densityV) && densityV > 0
            ? Math.sqrt(densityU * densityV) : 0;
        if (record.eligible) {
            nodeCount += plan.width * plan.height;
            if (nodeCount > MAX_SURFACE_NODE_COUNT) {
                throw new Error('模型表面像素实例超过首版 ' + MAX_SURFACE_NODE_COUNT.toLocaleString()
                    + ' 上限；当前 UV incidence 至少达到 ' + nodeCount.toLocaleString()
                    + '。请减少重叠 UV 面或降低贴图分辨率。');
            }
        }
        plans.push(plan);
    });

    var mask = new Uint8Array(count);
    var positions = new Float32Array(count * 3);
    var normals = new Float32Array(count * 3);
    var edgeDistance = new Float32Array(count);
    var pixelDensity = new Float32Array(count);
    var outputWinnerNode = new Int32Array(count);
    outputWinnerNode.fill(-1);
    var nodePixelIndex = new Uint32Array(nodeCount);
    var nodePatch = new Uint32Array(nodeCount);
    var patches = [];
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    var mappedTexels = 0;
    var duplicateTexels = 0;
    var overlapTexels = 0;
    var visibilityOverlapTexels = 0;
    var densityStride = Math.max(1, Math.ceil(count / 65536));
    var referenceDensity = visibleCubes ? new Float64Array(Math.ceil(count / densityStride)) : null;
    var nextNode = 0;
    var plansByTexture = Object.create(null);
    plans.forEach(function (plan) {
        if (!plan.record.selected) return;
        var textureId = textureUuid(plan.record.texture);
        if (!plansByTexture[textureId]) plansByTexture[textureId] = [];
        plansByTexture[textureId].push(plan);
    });
    Object.keys(plansByTexture).forEach(function (textureId) {
        var seenFaceMask = new Uint8Array(count);
        plansByTexture[textureId].forEach(function (plan) {
            plan.ySamples.forEach(function (ySample) {
                plan.xSamples.forEach(function (xSample) {
                    var pixel = ySample.pixel * width + xSample.pixel;
                    var seen = seenFaceMask[pixel];
                    if ((seen & 3) === 1) {
                        overlapTexels++;
                    }
                    var side = plan.record.eligible ? 4 : (!plan.record.inScope ? 8 : 0);
                    if (side && (seen & 12) !== 12 && ((seen | side) & 12) === 12) visibilityOverlapTexels++;
                    seenFaceMask[pixel] = Math.min(2, (seen & 3) + 1) | (seen & 12) | side;
                    if (referenceDensity && !plan.record.excluded && pixel % densityStride === 0) {
                        referenceDensity[pixel / densityStride] = plan.pixelDensity;
                    }
                });
            });
        });
    });

    plans.forEach(function (plan) {
        var record = plan.record;
        if (visibleCubes && record.selected && !record.excluded) {
            // The extremal texel centers of an affine face are among its four corners.
            [0, plan.width - 1].forEach(function (x) {
                [0, plan.height - 1].forEach(function (y) {
                    for (var axis = 0; axis < 3; axis++) {
                        var coordinate = plan.origin[axis] + plan.stepU[axis] * x + plan.stepV[axis] * y;
                        min[axis] = Math.min(min[axis], coordinate);
                        max[axis] = Math.max(max[axis], coordinate);
                    }
                });
            });
        }
        var grid = null;
        var nodeStart = -1;
        if (record.eligible) {
            grid = new Int32Array(plan.width * plan.height);
            grid.fill(-1);
            nodeStart = nextNode;
        }
        var patch = {
            cubeIndex: record.cubeIndex,
            faceKey: record.key,
            nodeStart: nodeStart,
            nodeCount: record.eligible ? plan.width * plan.height : 0,
            width: plan.width,
            height: plan.height,
            grid: grid,
            eligible: record.eligible,
            selected: record.selected,
            excluded: record.excluded,
            center: plan.center,
            normal: plan.normal,
            pixelDensity: plan.pixelDensity,
            corners: plan.corners,
            origin: plan.origin,
            stepU: plan.stepU,
            stepV: plan.stepV,
            edges: [],
            label: (record.cube.name || '?') + ' / ' + record.key,
        };
        var patchIndex = patches.length;
        patches.push(patch);

        if (record.eligible) plan.ySamples.forEach(function (ySample, localY) {
            plan.xSamples.forEach(function (xSample, localX) {
                var index = ySample.pixel * width + xSample.pixel;

                var point = [
                    patch.origin[0] + patch.stepU[0] * localX + patch.stepV[0] * localY,
                    patch.origin[1] + patch.stepU[1] * localX + patch.stepV[1] * localY,
                    patch.origin[2] + patch.stepU[2] * localX + patch.stepV[2] * localY,
                ];
                if (mask[index]) {
                    var previousNode = outputWinnerNode[index];
                    var previousPatch = patches[nodePatch[previousNode]];
                    var previousLocal = previousNode - previousPatch.nodeStart;
                    var previousX = previousLocal % previousPatch.width;
                    var previousY = Math.floor(previousLocal / previousPatch.width);
                    var previousPoint = [
                        previousPatch.origin[0] + previousPatch.stepU[0] * previousX + previousPatch.stepV[0] * previousY,
                        previousPatch.origin[1] + previousPatch.stepU[1] * previousX + previousPatch.stepV[1] * previousY,
                        previousPatch.origin[2] + previousPatch.stepU[2] * previousX + previousPatch.stepV[2] * previousY,
                    ];
                    var previousNormal = previousPatch.normal;
                    var normalDot = previousNormal[0] * patch.normal[0] + previousNormal[1] * patch.normal[1] + previousNormal[2] * patch.normal[2];
                    if (vectorDistance(previousPoint, point) <= 0.05 && normalDot >= 0.98) duplicateTexels++;
                } else {
                    mappedTexels++;
                }

                var nodeId = nextNode++;
                patch.grid[localY * patch.width + localX] = nodeId;
                nodePatch[nodeId] = patchIndex;
                nodePixelIndex[nodeId] = index;
                outputWinnerNode[index] = nodeId;

                mask[index] = 1;
                var pixelOffset = index * 3;
                positions[pixelOffset] = point[0];
                positions[pixelOffset + 1] = point[1];
                positions[pixelOffset + 2] = point[2];
                normals[pixelOffset] = patch.normal[0];
                normals[pixelOffset + 1] = patch.normal[1];
                normals[pixelOffset + 2] = patch.normal[2];
                edgeDistance[index] = Math.min(
                    xSample.coordinate * plan.faceWidth,
                    (1 - xSample.coordinate) * plan.faceWidth,
                    ySample.coordinate * plan.faceHeight,
                    (1 - ySample.coordinate) * plan.faceHeight,
                );
                pixelDensity[index] = patch.pixelDensity;
                for (var axis = 0; !visibleCubes && axis < 3; axis++) {
                    min[axis] = Math.min(min[axis], point[axis]);
                    max[axis] = Math.max(max[axis], point[axis]);
                }
            });
        });

        {
            var corners = patch.corners;
            var neighbors = cubeFaceNeighbors(record.key, record.face.rotation);
            var u0X = plan.du > 0 ? 0 : Math.max(0, patch.width - 1);
            var u1X = plan.du > 0 ? Math.max(0, patch.width - 1) : 0;
            var v0Y = plan.dv > 0 ? 0 : Math.max(0, patch.height - 1);
            var v1Y = plan.dv > 0 ? Math.max(0, patch.height - 1) : 0;
            function nodesAtX(x) {
                var values = [];
                if (!patch.grid) return values;
                for (var y = 0; y < patch.height; y++) values.push(patch.grid[y * patch.width + x]);
                return values;
            }
            function nodesAtY(y) {
                var values = [];
                if (!patch.grid) return values;
                for (var x = 0; x < patch.width; x++) values.push(patch.grid[y * patch.width + x]);
                return values;
            }
            patch.edges = [
                { a: corners[0], b: corners[3], nodes: nodesAtX(u0X), neighborFace: neighbors[0] },
                { a: corners[1], b: corners[2], nodes: nodesAtX(u1X), neighborFace: neighbors[1] },
                { a: corners[0], b: corners[1], nodes: nodesAtY(v0Y), neighborFace: neighbors[2] },
                { a: corners[3], b: corners[2], nodes: nodesAtY(v1Y), neighborFace: neighbors[3] },
            ];
        }
    });

    if (!mappedTexels) throw new Error('所选面没有落在源涂装画布范围内的 UV 像素');
    if (!isFinite(min[0])) throw new Error('无法计算模型表面范围');

    var densitySamples = [];
    for (var densityIndex = 0; densityIndex < count; densityIndex += densityStride) {
        if (referenceDensity) {
            if (referenceDensity[densityIndex / densityStride] > 0) densitySamples.push(referenceDensity[densityIndex / densityStride]);
            continue;
        }
        var winnerNode = outputWinnerNode[densityIndex];
        if (winnerNode >= 0) {
            var winnerPatch = patches[nodePatch[winnerNode]];
            if (winnerPatch.pixelDensity > 0) densitySamples.push(winnerPatch.pixelDensity);
        }
    }

    return {
        width: width,
        height: height,
        nodeCount: nodeCount,
        nodePixelIndex: nodePixelIndex,
        nodePatch: nodePatch,
        outputWinnerNode: outputWinnerNode,
        patches: patches,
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
        visibilityOverlapTexels: visibilityOverlapTexels,
        faceCount: eligibleFaceCount,
        referenceTextureIds: Object.keys(mappedSourceIds),
        occlusionChecked: false,
        surfaceNodeLimit: MAX_SURFACE_NODE_COUNT,
    };
}

module.exports = {
    inspectProjectTextures: inspectProjectTextures,
    captureVisibleCubes: captureVisibleCubes,
    buildSurfaceMap: buildSurfaceMap,
    _internals: {
        textureOf: textureOf,
        textureUuid: textureUuid,
        vectorDistance: vectorDistance,
        uvResolution: uvResolution,
    },
};
