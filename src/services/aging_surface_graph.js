'use strict';

var MAX_EDGE_PAIR_CHECKS = 8000000;
var MAX_EDGE_CANDIDATE_PAIRS = 250000;
var MAX_EDGE_MATCHES = 150000;
var MAX_SEAM_LINKS = 1000000;
// Model units; the tiny slack keeps nominal 0.01 offsets inclusive after transforms.
var CROSS_CUBE_EDGE_ALIGNMENT_TOLERANCE = 0.01 + 1e-9;
var MAX_RIDGE_SPEED_BONUS = 2;
var NEIGHBOR_DIRECTION_COUNT = 4;

function distance3(a, b) {
    var x = a[0] - b[0];
    var y = a[1] - b[1];
    var z = a[2] - b[2];
    return Math.sqrt(x * x + y * y + z * z);
}

function dot3(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function subtract3(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(a, amount) {
    return [a[0] * amount, a[1] * amount, a[2] * amount];
}

function nodePosition(surface, nodeId) {
    if (surface.nodePositions) {
        var offset = nodeId * 3;
        return [surface.nodePositions[offset], surface.nodePositions[offset + 1], surface.nodePositions[offset + 2]];
    }
    var patch = surface.patches[surface.nodePatch[nodeId]];
    var local = nodeId - patch.nodeStart;
    var x = local % patch.width;
    var y = Math.floor(local / patch.width);
    return [
        patch.origin[0] + patch.stepU[0] * x + patch.stepV[0] * y,
        patch.origin[1] + patch.stepU[1] * x + patch.stepV[1] * y,
        patch.origin[2] + patch.stepU[2] * x + patch.stepV[2] * y,
    ];
}

function nodeDistance(surface, a, b) {
    if (surface.nodePositions) {
        var aOffset = a * 3;
        var bOffset = b * 3;
        var dx = surface.nodePositions[aOffset] - surface.nodePositions[bOffset];
        var dy = surface.nodePositions[aOffset + 1] - surface.nodePositions[bOffset + 1];
        var dz = surface.nodePositions[aOffset + 2] - surface.nodePositions[bOffset + 2];
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    var patchA = surface.patches[surface.nodePatch[a]];
    var patchB = surface.patches[surface.nodePatch[b]];
    if (patchA === patchB) {
        var localA = a - patchA.nodeStart;
        var localB = b - patchA.nodeStart;
        var deltaX = (localA % patchA.width) - (localB % patchA.width);
        var deltaY = Math.floor(localA / patchA.width) - Math.floor(localB / patchA.width);
        var step = [
            patchA.stepU[0] * deltaX + patchA.stepV[0] * deltaY,
            patchA.stepU[1] * deltaX + patchA.stepV[1] * deltaY,
            patchA.stepU[2] * deltaX + patchA.stepV[2] * deltaY,
        ];
        return Math.sqrt(dot3(step, step));
    }
    return distance3(nodePosition(surface, a), nodePosition(surface, b));
}

function patchEligible(patch) {
    return patch.eligible !== false;
}

function modelTolerance(surface) {
    var min = surface.bounds.min;
    var max = surface.bounds.max;
    var scale = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1);
    return Math.max(1e-5, scale * 1e-5);
}

function edgeBounds(edge) {
    return {
        min: [Math.min(edge.a[0], edge.b[0]), Math.min(edge.a[1], edge.b[1]), Math.min(edge.a[2], edge.b[2])],
        max: [Math.max(edge.a[0], edge.b[0]), Math.max(edge.a[1], edge.b[1]), Math.max(edge.a[2], edge.b[2])],
    };
}

function edgeCenter(edge, axis) {
    return (edge.bounds.min[axis] + edge.bounds.max[axis]) * 0.5;
}

function edgeSplitAxis(edges, start, end) {
    var bestAxis = 0;
    var bestSpan = -1;
    for (var axis = 0; axis < 3; axis++) {
        var min = Infinity;
        var max = -Infinity;
        for (var i = start; i < end; i++) {
            var center = edgeCenter(edges[i], axis);
            min = Math.min(min, center);
            max = Math.max(max, center);
        }
        if (max - min > bestSpan) {
            bestSpan = max - min;
            bestAxis = axis;
        }
    }
    return bestAxis;
}

function buildEdgeIndex(edges, start, end) {
    var count = end - start;
    if (count === 1) {
        var edge = edges[start];
        return { bounds: edge.bounds, count: count, edge: edge, cubeIndex: edge.patch.cubeIndex };
    }
    // Median splits stay balanced even when many edges have identical centers.
    var axis = edgeSplitAxis(edges, start, end);
    var sorted = edges.slice(start, end).sort(function (a, b) { return edgeCenter(a, axis) - edgeCenter(b, axis); });
    for (var i = 0; i < count; i++) edges[start + i] = sorted[i];
    var mid = start + (count >> 1);
    var left = buildEdgeIndex(edges, start, mid);
    var right = buildEdgeIndex(edges, mid, end);
    var min = [];
    var max = [];
    for (i = 0; i < 3; i++) {
        min[i] = Math.min(left.bounds.min[i], right.bounds.min[i]);
        max[i] = Math.max(left.bounds.max[i], right.bounds.max[i]);
    }
    return {
        bounds: { min: min, max: max }, count: count, left: left, right: right,
        cubeIndex: left.cubeIndex === right.cubeIndex ? left.cubeIndex : undefined,
    };
}

function boundsOverlap(a, b, tolerance) {
    for (var axis = 0; axis < 3; axis++) {
        if (a.max[axis] < b.min[axis] - tolerance || b.max[axis] < a.min[axis] - tolerance) return false;
    }
    return true;
}

function edgeParameter(point, origin, direction, length) {
    return dot3(subtract3(point, origin), direction);
}

function pointLineDistance(point, origin, direction, length) {
    var along = edgeParameter(point, origin, direction, length);
    return distance3(point, [
        origin[0] + direction[0] * along,
        origin[1] + direction[1] * along,
        origin[2] + direction[2] * along,
    ]);
}

function faceCreaseAngle(edge, other, tangent) {
    var midpoint = scale3([edge.a[0] + edge.b[0], edge.a[1] + edge.b[1], edge.a[2] + edge.b[2]], 0.5);
    var inward = subtract3(edge.patch.center, midpoint);
    if (dot3(cross3(tangent, inward), edge.patch.normal) < 0) tangent = scale3(tangent, -1);
    var crossNormals = cross3(edge.patch.normal, other.patch.normal);
    return Math.atan2(dot3(tangent, crossNormals), dot3(edge.patch.normal, other.patch.normal));
}

function edgeSamples(edge, surface, lineOrigin, lineDirection, lineLength, low, high, tolerance) {
    var samples = [];
    for (var i = 0; i < edge.nodes.length; i++) {
        var nodeId = edge.nodes[i];
        if (nodeId < 0) continue;
        var position = nodePosition(surface, nodeId);
        var parameter = edgeParameter(position, lineOrigin, lineDirection, lineLength);
        if (parameter < low - tolerance || parameter > high + tolerance) continue;
        samples.push({
            nodeId: nodeId,
            parameter: parameter,
            distance: pointLineDistance(position, lineOrigin, lineDirection, lineLength),
        });
    }
    samples.sort(function (a, b) { return a.parameter - b.parameter || a.nodeId - b.nodeId; });
    return samples;
}

function nearestSample(samples, parameter, cursor) {
    while (cursor.index + 1 < samples.length && samples[cursor.index + 1].parameter < parameter) cursor.index++;
    var best = samples[cursor.index];
    if (cursor.index + 1 < samples.length) {
        var next = samples[cursor.index + 1];
        if (Math.abs(next.parameter - parameter) < Math.abs(best.parameter - parameter)) best = next;
    }
    return best;
}

function makeEdgeMatch(a, b, tolerance) {
    var lengthA = a.length;
    var directionA = a.direction;
    if (pointLineDistance(b.a, a.a, directionA, lengthA) > CROSS_CUBE_EDGE_ALIGNMENT_TOLERANCE
        || pointLineDistance(b.b, a.a, directionA, lengthA) > CROSS_CUBE_EDGE_ALIGNMENT_TOLERANCE) return null;

    var b0 = edgeParameter(b.a, a.a, directionA, lengthA);
    var b1 = edgeParameter(b.b, a.a, directionA, lengthA);
    var low = Math.max(0, Math.min(b0, b1));
    var high = Math.min(lengthA, Math.max(b0, b1));
    if (high - low <= tolerance) return null;
    return seamMatch(a, b, low, high, tolerance);
}

function seamMatch(a, b, low, high, tolerance) {
    var normalDot = dot3(a.patch.normal, b.patch.normal);
    var nearFlat = Math.abs(normalDot) > 0.995;
    var convex = !nearFlat && faceCreaseAngle(a, b, a.direction) > 0;
    var risk = nearFlat ? 0.2 : (convex ? 0.82 : 0.12);
    if (patchEligible(a.patch) !== patchEligible(b.patch)) {
        risk = 0.12;
    }

    return {
        edgeA: a,
        edgeB: b,
        intervalA: { low: low, high: high },
        risk: risk,
        convex: convex,
        sameFacing: normalDot > 0.995,
        tolerance: tolerance,
    };
}

function appendSeamLinks(match, surface, links) {
    if (!patchEligible(match.edgeA.patch) || !patchEligible(match.edgeB.patch)) return;
    var length = match.edgeA.length;
    var direction = match.edgeA.direction;
    var samplesA = edgeSamples(match.edgeA, surface, match.edgeA.a, direction, length,
        match.intervalA.low, match.intervalA.high, match.tolerance);
    var samplesB = edgeSamples(match.edgeB, surface, match.edgeA.a, direction, length,
        match.intervalA.low, match.intervalA.high, match.tolerance);
    if (!samplesA.length || !samplesB.length) return;

    function appendNearest(source, target) {
        var cursor = { index: 0 };
        source.forEach(function (sample) {
            var other = nearestSample(target, sample.parameter, cursor);
            links.push({
                a: sample.nodeId,
                b: other.nodeId,
                cost: sample.distance + Math.abs(sample.parameter - other.parameter) + other.distance,
            });
            if (links.length > MAX_SEAM_LINKS) {
                throw new Error('模型表面接缝连接超过首版上限 ' + MAX_SEAM_LINKS.toLocaleString()
                    + '；请减少极小 Cube 的数量或 UV 重叠。');
            }
        });
    }

    appendNearest(samplesA, samplesB);
    appendNearest(samplesB, samplesA);
}

function projectInterval(low, high, from, to) {
    var offset = dot3(subtract3(from.a, to.a), to.direction);
    var slope = dot3(from.direction, to.direction);
    var x = offset + low * slope;
    var y = offset + high * slope;
    return [Math.max(0, Math.min(x, y)), Math.min(to.length, Math.max(x, y))];
}

function addInterval(map, edge, low, high) {
    if (high <= low) return;
    var intervals = map.get(edge);
    if (!intervals) map.set(edge, intervals = []);
    intervals.push([low, high]);
}

function mergeIntervals(map) {
    map.forEach(function (intervals) {
        intervals.sort(function (a, b) { return a[0] - b[0]; });
        var count = 1;
        for (var i = 1; i < intervals.length; i++) {
            var previous = intervals[count - 1];
            var next = intervals[i];
            if (next[0] > previous[1]) intervals[count++] = next;
            else previous[1] = Math.max(previous[1], next[1]);
        }
        intervals.length = count;
    });
}

function firstIntervalAtOrAfter(intervals, parameter) {
    var low = 0;
    var high = intervals.length;
    while (low < high) {
        var mid = (low + high) >> 1;
        if (intervals[mid][1] < parameter) low = mid + 1;
        else high = mid;
    }
    return low;
}

function forEachUncoveredInterval(low, high, covered, visit) {
    if (covered) {
        for (var i = firstIntervalAtOrAfter(covered, low); i < covered.length && covered[i][0] < high; i++) {
            if (low < covered[i][0]) visit(low, covered[i][0]);
            low = Math.max(low, covered[i][1]);
            if (low >= high) return;
        }
    }
    if (low < high) visit(low, high);
}

function buildRidgeIntervals(matches) {
    var flat = new Map();
    var ridges = new Map();
    matches.forEach(function (match) {
        if (!match.sameFacing) return;
        var a = match.edgeA;
        var b = match.edgeB;
        var across = cross3(a.patch.normal, a.direction);
        // A flat patch must continue on the other side, not just overlap the first patch.
        var sideA = dot3(subtract3(a.patch.center, a.a), across);
        var sideB = dot3(subtract3(b.patch.center, b.a), across);
        if (sideA * sideB >= 0) return;
        var low = match.intervalA.low;
        var high = match.intervalA.high;
        var projected = projectInterval(low, high, a, b);
        addInterval(flat, a, low, high);
        addInterval(flat, b, projected[0], projected[1]);
    });
    mergeIntervals(flat);
    matches.forEach(function (match) {
        var a = match.edgeA;
        var b = match.edgeB;
        if (!match.convex || !patchEligible(a.patch) || !patchEligible(b.patch)) return;
        // Suppress both sides of a buried ridge where either face has a flat continuation.
        forEachUncoveredInterval(match.intervalA.low, match.intervalA.high, flat.get(a), function (lowA, highA) {
            var projected = projectInterval(lowA, highA, a, b);
            forEachUncoveredInterval(projected[0], projected[1], flat.get(b), function (lowB, highB) {
                var restored = projectInterval(lowB, highB, b, a);
                addInterval(ridges, a, Math.max(lowA, restored[0]), Math.min(highA, restored[1]));
                addInterval(ridges, b, lowB, highB);
            });
        });
    });
    mergeIntervals(ridges);
    return ridges;
}

function neighborDirections(patch) {
    var u = patch.stepU;
    var v = patch.stepV;
    return [u, v, [u[0] + v[0], u[1] + v[1], u[2] + v[2]], subtract3(u, v)];
}

function buildSeamLinks(surface, ridgeBandWidth) {
    var tolerance = modelTolerance(surface);
    var edges = [];
    var cubeFaces = new Map();
    surface.patches.forEach(function (patch) {
        if (patch.cubeIndex !== undefined) {
            var faces = cubeFaces.get(patch.cubeIndex);
            if (!faces) cubeFaces.set(patch.cubeIndex, faces = Object.create(null));
            faces[patch.faceKey] = patch;
        }
        patch.edges.forEach(function (edge) {
            edge.patch = patch;
            edge.risk = 0.25;
            edge.id = edges.length;
            edge.bounds = edgeBounds(edge);
            var vector = subtract3(edge.b, edge.a);
            edge.length = Math.sqrt(dot3(vector, vector));
            edge.direction = edge.length > 0 ? scale3(vector, 1 / edge.length) : null;
            edges.push(edge);
        });
    });

    var axis = edgeSplitAxis(edges, 0, edges.length);
    function compareSweepOrder(a, b) {
        return a.bounds.min[axis] - b.bounds.min[axis] || a.id - b.id;
    }
    var matches = [];
    var candidatePairCount = 0;
    var pairCheckCount = 0;

    function addMatch(match) {
        if (!match) return;
        if (matches.length >= MAX_EDGE_MATCHES) {
            throw new Error('几何接缝超过上限 ' + MAX_EDGE_MATCHES.toLocaleString()
                + '；请检查模型中是否存在大量重叠或非流形边界。');
        }
        matches.push(match);
    }

    // On a Cube the two half-edges are known from the face and UV orientation.
    edges.forEach(function (edge) {
        if (!edge.direction || !edge.neighborFace) return;
        var faces = cubeFaces.get(edge.patch.cubeIndex);
        var neighbor = faces && faces[edge.neighborFace];
        if (!neighbor) return;
        var other = neighbor.edges.find(function (candidate) { return candidate.neighborFace === edge.patch.faceKey; });
        if (!other || !other.direction || compareSweepOrder(edge, other) >= 0) return;
        addMatch(seamMatch(edge, other, 0, edge.length, tolerance));
    });

    function visitPair(a, b) {
        if (a.cubeIndex !== undefined && a.cubeIndex === b.cubeIndex) return;
        if (a === b) {
            if (a.edge) return;
            visitPair(a.left, a.left);
            visitPair(a.left, a.right);
            visitPair(a.right, a.right);
            return;
        }
        if (++pairCheckCount > MAX_EDGE_PAIR_CHECKS) {
            throw new Error('模型三维边界索引检查超过上限 ' + MAX_EDGE_PAIR_CHECKS.toLocaleString()
                + '；请检查高度重叠或超长边界。');
        }
        if (!boundsOverlap(a.bounds, b.bounds, CROSS_CUBE_EDGE_ALIGNMENT_TOLERANCE)) return;
        if (a.edge && b.edge) {
            var edgeA = a.edge;
            var edgeB = b.edge;
            if (edgeA.patch === edgeB.patch || Math.abs(dot3(edgeA.direction, edgeB.direction)) < 0.9999) return;
            if (++candidatePairCount > MAX_EDGE_CANDIDATE_PAIRS) {
                throw new Error('模型边界平行候选配对超过上限 ' + MAX_EDGE_CANDIDATE_PAIRS.toLocaleString()
                    + '；几何重叠过多，无法在交互预算内可靠构图。');
            }
            // Keep the previous sweep orientation for near-collinear edges and crease risk.
            addMatch(compareSweepOrder(edgeA, edgeB) < 0
                ? makeEdgeMatch(edgeA, edgeB, tolerance) : makeEdgeMatch(edgeB, edgeA, tolerance));
        } else if (a.count >= b.count) {
            visitPair(a.left, b);
            visitPair(a.right, b);
        } else {
            visitPair(a, b.left);
            visitPair(a, b.right);
        }
    }
    var indexed = edges.filter(function (edge) { return edge.length > tolerance; });
    if (indexed.length) {
        var root = buildEdgeIndex(indexed, 0, indexed.length);
        visitPair(root, root);
    }
    // Preserve which cost wins when several geometric edges give the same pixel link.
    matches.sort(function (a, b) {
        return compareSweepOrder(a.edgeB, b.edgeB) || compareSweepOrder(a.edgeA, b.edgeA);
    });

    var links = [];
    var linkKeys = Object.create(null);
    matches.forEach(function (match) {
        match.edgeA.risk = Math.max(match.edgeA.risk === 0.25 ? 0 : match.edgeA.risk, match.risk);
        match.edgeB.risk = Math.max(match.edgeB.risk === 0.25 ? 0 : match.edgeB.risk, match.risk);
        var matchLinks = [];
        appendSeamLinks(match, surface, matchLinks);
        matchLinks.forEach(function (link) {
            var low = Math.min(link.a, link.b);
            var high = Math.max(link.a, link.b);
            var key = low + ':' + high;
            if (low === high || linkKeys[key]) return;
            linkKeys[key] = true;
            if (links.length >= MAX_SEAM_LINKS) {
                throw new Error('模型表面接缝连接超过首版上限 ' + MAX_SEAM_LINKS.toLocaleString()
                    + '；请减少极小 Cube 的数量或 UV 重叠。');
            }
            links.push(link);
        });
    });

    var risk = new Float32Array(surface.nodeCount);
    var ridgeIntervals = ridgeBandWidth > 0 ? buildRidgeIntervals(matches) : null;
    // Four undirected UV grid steps; store the reduction in squared step length.
    var ridgeCostReduction = ridgeIntervals && ridgeIntervals.size
        ? new Float32Array(surface.nodeCount * NEIGHBOR_DIRECTION_COUNT) : null;
    var radius = Math.max(1e-4, 3 / Math.max(Number(surface.medianPixelDensity) || 1, 1e-4));
    surface.patches.forEach(function (patch) {
        if (!patch.grid) return;
        var ridgeAxes;
        if (ridgeCostReduction && patch.edges.some(function (edge) { return ridgeIntervals.has(edge); })) {
            var directions = neighborDirections(patch);
            ridgeAxes = patch.edges.map(function (edge) {
                var intervals = ridgeIntervals.get(edge);
                if (!intervals) return null;
                return {
                    intervals: intervals,
                    alongSquared: directions.map(function (direction) {
                        var lengthSquared = dot3(direction, direction);
                        var along = dot3(direction, edge.direction);
                        return lengthSquared > 0 ? Math.min(1, along * along / lengthSquared) : 0;
                    }),
                };
            });
        }
        for (var y = 0; y < patch.height; y++) {
            for (var x = 0; x < patch.width; x++) {
                var nodeId = patch.grid[y * patch.width + x];
                if (nodeId < 0) continue;
                var point = nodePosition(surface, nodeId);
                var value = 0;
                patch.edges.forEach(function (edge, edgeIndex) {
                    var direction = subtract3(edge.b, edge.a);
                    var lengthSquared = dot3(direction, direction);
                    if (!lengthSquared) return;
                    var projection = dot3(subtract3(point, edge.a), direction) / lengthSquared;
                    var t = Math.max(0, Math.min(1, projection));
                    var nearest = [
                        edge.a[0] + direction[0] * t,
                        edge.a[1] + direction[1] * t,
                        edge.a[2] + direction[2] * t,
                    ];
                    var distance = distance3(point, nearest);
                    value = Math.max(value, edge.risk * Math.exp(-distance / radius));
                    var ridge = ridgeAxes && ridgeAxes[edgeIndex];
                    if (!ridge || distance >= ridgeBandWidth) return;
                    var parameter = projection * edge.length;
                    var interval = ridge.intervals[firstIntervalAtOrAfter(ridge.intervals, parameter)];
                    if (!interval || parameter < interval[0]) return;
                    // Shorten only the component parallel to the ridge, never the transverse component.
                    var alongScale = 1 / (1 + MAX_RIDGE_SPEED_BONUS * (1 - distance / ridgeBandWidth));
                    var reduction = 1 - alongScale * alongScale;
                    var offset = nodeId * NEIGHBOR_DIRECTION_COUNT;
                    for (var i = 0; i < NEIGHBOR_DIRECTION_COUNT; i++) {
                        var weight = reduction * ridge.alongSquared[i];
                        if (weight > ridgeCostReduction[offset + i]) ridgeCostReduction[offset + i] = weight;
                    }
                });
                risk[nodeId] = value;
            }
        }
    });

    return {
        edges: edges,
        links: links,
        edgeRisk: risk,
        ridgeCostReduction: ridgeCostReduction,
        matchedEdgePairs: matches.length,
        candidatePairCount: candidatePairCount,
        pairCheckCount: pairCheckCount,
        occlusionChecked: false,
    };
}

function buildAdjacency(surface, seamLinks) {
    var count = surface.nodeCount;
    var degree = new Uint32Array(count);
    seamLinks.forEach(function (link) {
        degree[link.a]++;
        degree[link.b]++;
    });
    var offsets = new Uint32Array(count + 1);
    for (var i = 0; i < count; i++) offsets[i + 1] = offsets[i] + degree[i];
    var cursor = offsets.slice(0, count);
    var neighbors = new Uint32Array(offsets[count]);
    var costs = new Float32Array(offsets[count]);
    seamLinks.forEach(function (link) {
        var aOffset = cursor[link.a]++;
        var bOffset = cursor[link.b]++;
        neighbors[aOffset] = link.b;
        costs[aOffset] = link.cost;
        neighbors[bOffset] = link.a;
        costs[bOffset] = link.cost;
    });
    return { offsets: offsets, neighbors: neighbors, costs: costs };
}

function MinHeap() {
    this.nodes = [];
    this.values = [];
}

MinHeap.prototype.push = function (node, value) {
    var index = this.nodes.length;
    this.nodes.push(node);
    this.values.push(value);
    while (index > 0) {
        var parent = (index - 1) >> 1;
        if (this.values[parent] < value || (this.values[parent] === value && this.nodes[parent] <= node)) break;
        this.nodes[index] = this.nodes[parent];
        this.values[index] = this.values[parent];
        index = parent;
    }
    this.nodes[index] = node;
    this.values[index] = value;
};

MinHeap.prototype.pop = function () {
    if (!this.nodes.length) return null;
    var result = { node: this.nodes[0], value: this.values[0] };
    var lastNode = this.nodes.pop();
    var lastValue = this.values.pop();
    if (!this.nodes.length) return result;
    var index = 0;
    while (true) {
        var left = index * 2 + 1;
        var right = left + 1;
        if (left >= this.nodes.length) break;
        var child = right < this.nodes.length
            && (this.values[right] < this.values[left]
                || (this.values[right] === this.values[left] && this.nodes[right] < this.nodes[left])) ? right : left;
        if (this.values[child] > lastValue || (this.values[child] === lastValue && this.nodes[child] >= lastNode)) break;
        this.nodes[index] = this.nodes[child];
        this.values[index] = this.values[child];
        index = child;
    }
    this.nodes[index] = lastNode;
    this.values[index] = lastValue;
    return result;
};

function relax(arrival, heap, from, to, cost, spreadRate, maxArrival, traversable) {
    if (traversable && !traversable[to]) return;
    var next = arrival[from] + cost / spreadRate;
    var storedNext = Math.fround(next);
    if (storedNext < arrival[to] && storedNext <= maxArrival + 1e-6) {
        arrival[to] = Math.min(storedNext, maxArrival);
        heap.push(to, arrival[to]);
    }
}

function visitNeighbors(surface, graph, arrival, heap, nodeId, spreadRate, traversable, expansionLimit, ridgeCostReduction) {
    var patch = surface.patches[surface.nodePatch[nodeId]];
    var local = nodeId - patch.nodeStart;
    var x = local % patch.width;
    var y = Math.floor(local / patch.width);
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            var nx = x + dx;
            var ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= patch.width || ny >= patch.height) continue;
            var neighbor = patch.grid[ny * patch.width + nx];
            if (neighbor < 0) continue;
            if (dx && dy && (patch.grid[y * patch.width + nx] < 0 || patch.grid[ny * patch.width + x] < 0)) continue;
            var cost = nodeDistance(surface, nodeId, neighbor);
            if (ridgeCostReduction) {
                // Axes are unsigned; use the weaker endpoint for the same cost in both directions.
                var axis = dy === 0 ? 0 : (dx === 0 ? 1 : (dx === dy ? 2 : 3));
                var reduction = Math.min(ridgeCostReduction[nodeId * NEIGHBOR_DIRECTION_COUNT + axis],
                    ridgeCostReduction[neighbor * NEIGHBOR_DIRECTION_COUNT + axis]);
                if (reduction > 0) cost *= Math.sqrt(1 - reduction);
            }
            relax(arrival, heap, nodeId, neighbor, cost, spreadRate, expansionLimit, traversable);
        }
    }
    for (var edge = graph.adjacency.offsets[nodeId]; edge < graph.adjacency.offsets[nodeId + 1]; edge++) {
        relax(arrival, heap, nodeId, graph.adjacency.neighbors[edge], graph.adjacency.costs[edge], spreadRate, expansionLimit, traversable);
    }
}

function initialArrival(seedStart, traversable) {
    var arrival = new Float32Array(seedStart.length);
    arrival.fill(Infinity);
    var heap = new MinHeap();
    for (var i = 0; i < seedStart.length; i++) {
        if (seedStart[i] < 0 || seedStart[i] > 1 || (traversable && !traversable[i])) continue;
        arrival[i] = seedStart[i];
        heap.push(i, arrival[i]);
    }
    return { arrival: arrival, heap: heap };
}

function computeArrivalTimes(surface, graph, seedStart, spreadRate, traversable, maxArrival, alongRidges) {
    var state = initialArrival(seedStart, traversable);
    var arrival = state.arrival;
    var heap = state.heap;
    var expansionLimit = maxArrival == null ? 1 : Math.min(1, maxArrival);
    var ridgeCostReduction = alongRidges ? graph.ridgeCostReduction : null;
    if (!(spreadRate > 0)) return arrival;
    var entry;
    while ((entry = heap.pop())) {
        if (entry.value !== arrival[entry.node]) continue;
        if (traversable && !traversable[entry.node]) continue;
        visitNeighbors(surface, graph, arrival, heap, entry.node, spreadRate, traversable, expansionLimit, ridgeCostReduction);
    }
    return arrival;
}

async function computeArrivalTimesAsync(surface, graph, seedStart, spreadRate, traversable, onProgress, maxArrival, shouldCancel, alongRidges) {
    var state = initialArrival(seedStart, traversable);
    var arrival = state.arrival;
    var heap = state.heap;
    var expansionLimit = maxArrival == null ? 1 : Math.min(1, maxArrival);
    var ridgeCostReduction = alongRidges ? graph.ridgeCostReduction : null;
    if (!(spreadRate > 0)) return arrival;
    var processed = 0;
    var total = seedStart.length;
    var entry;
    while ((entry = heap.pop())) {
        if (processed % 4096 === 0 && shouldCancel && shouldCancel()) throw new Error('做旧贴图生成已取消');
        if (entry.value !== arrival[entry.node]) continue;
        if (traversable && !traversable[entry.node]) continue;
        visitNeighbors(surface, graph, arrival, heap, entry.node, spreadRate, traversable, expansionLimit, ridgeCostReduction);
        processed++;
        if (processed % 4096 === 0) {
            if (typeof onProgress === 'function') onProgress(Math.min(processed / Math.max(total, 1), 0.99));
            await new Promise(function (resolve) { setTimeout(resolve, 0); });
        }
    }
    if (typeof onProgress === 'function') onProgress(1);
    return arrival;
}

function buildSurfaceGraph(surface, ridgeBandWidth) {
    var seamData = buildSeamLinks(surface, ridgeBandWidth);
    return {
        adjacency: buildAdjacency(surface, seamData.links),
        edgeRisk: seamData.edgeRisk,
        ridgeCostReduction: seamData.ridgeCostReduction,
        matchedEdgePairs: seamData.matchedEdgePairs,
        seamLinkCount: seamData.links.length,
        candidatePairCount: seamData.candidatePairCount,
        pairCheckCount: seamData.pairCheckCount,
        occlusionChecked: seamData.occlusionChecked,
    };
}

module.exports = {
    buildSurfaceGraph: buildSurfaceGraph,
    computeArrivalTimes: computeArrivalTimes,
    computeArrivalTimesAsync: computeArrivalTimesAsync,
    _internals: {
        edgeSamples: edgeSamples,
        MinHeap: MinHeap,
        distance3: distance3,
        modelTolerance: modelTolerance,
    },
    nodePosition: nodePosition,
};
