'use strict';

function createLayer(texture, name, data, width, height) {
    if (typeof TextureLayer === 'undefined') throw new Error('当前 Blockbench 版本没有贴图图层 API');
    var layer = new TextureLayer({ name: name, offset: [0, 0], scale: [1, 1] }, texture);
    layer.name = name;
    layer.offset[0] = 0;
    layer.offset[1] = 0;
    layer.scale[0] = 1;
    layer.scale[1] = 1;
    layer.opacity = 100;
    layer.visible = true;
    layer.blend_mode = 'default';
    layer.setSize(width, height);
    var image = layer.ctx.createImageData(width, height);
    image.data.set(data);
    layer.ctx.putImageData(image, 0, 0);
    return layer;
}

function snapshotTexture(texture) {
    if (!texture || !texture.canvas || !texture.ctx || typeof texture.ctx.getImageData !== 'function') {
        throw new Error('无法读取源涂装画布');
    }
    if (!Array.isArray(texture.layers) || typeof texture.updateLayerChanges !== 'function') {
        throw new Error('源涂装不支持 Blockbench 原生图层预览');
    }
    var width = texture.canvas.width;
    var height = texture.canvas.height;
    return {
        texture: texture,
        width: width,
        height: height,
        pixels: texture.ctx.getImageData(0, 0, width, height),
        layersRef: texture.layers,
        layers: texture.layers.slice(),
        layersEnabled: texture.layers_enabled,
        selectedLayer: texture.selected_layer,
        saved: texture.saved,
    };
}

function restoreTexture(snapshot) {
    var texture = snapshot.texture;
    snapshot.layersRef.length = 0;
    snapshot.layers.forEach(function (layer) { snapshot.layersRef.push(layer); });
    texture.layers = snapshot.layersRef;
    texture.layers_enabled = snapshot.layersEnabled;
    texture.selected_layer = snapshot.selectedLayer;
    texture.canvas.width = snapshot.width;
    texture.canvas.height = snapshot.height;
    texture.ctx.putImageData(snapshot.pixels, 0, 0);
    texture.saved = snapshot.saved;
    if (typeof texture.getOwnMaterial === 'function') {
        var material = texture.getOwnMaterial();
        if (material && material.map) material.map.needsUpdate = true;
    }
    if (typeof UVEditor !== 'undefined' && UVEditor.vue && UVEditor.vue.texture === texture
        && typeof UVEditor.updateOverlayCanvas === 'function') {
        UVEditor.updateOverlayCanvas();
    }
}

function withOnlyPreviewTexture(texture, render) {
    // The single-texture viewport may already be displaying other layered stage textures.
    var material = typeof Canvas !== 'undefined' && Canvas && Canvas.layered_material;
    var uniforms = material && material.uniforms;
    if (!uniforms || !uniforms.t0 || !uniforms.t1 || !uniforms.t2 || !texture.getOwnMaterial) return render();
    var map = texture.getOwnMaterial().map;
    if (!map) return render();
    var slots = [uniforms.t0, uniforms.t1, uniforms.t2];
    var old = slots.map(function (slot) { return slot.value; });
    try {
        slots[0].value = map;
        slots[1].value = slots[2].value = null;
        return render();
    } finally {
        slots.forEach(function (slot, index) { slot.value = old[index]; });
    }
}

function withOverlayLayers(overlays, render) {
    var list = Array.isArray(overlays) ? overlays.filter(Boolean) : [];
    if (!list.length) throw new Error('没有可用于模型预览的源涂装');
    if (typeof render !== 'function') throw new Error('缺少模型截图回调');

    var snapshots = [];
    var operationError = null;
    try {
        list.forEach(function (overlay) {
            var texture = overlay.texture;
            var width = Number(overlay.width);
            var height = Number(overlay.height);
            if (!Number.isInteger(width) || !Number.isInteger(height)
                || width !== texture.canvas.width || height !== texture.canvas.height
                || (!overlay.data && !overlay.baseData)
                || (overlay.data && overlay.data.length !== width * height * 4)
                || (overlay.baseData && overlay.baseData.length !== width * height * 4)) {
                throw new Error('做旧阶段尺寸与源涂装不一致');
            }

            var snapshot = snapshotTexture(texture);
            snapshots.push(snapshot);
            if (overlay.baseData || !snapshot.layersEnabled) {
                if (overlay.baseData) texture.layers = [];
                var baseLayer = createLayer(texture, '预览底图', overlay.baseData || snapshot.pixels.data, width, height);
                texture.layers.push(baseLayer);
                texture.layers_enabled = true;
            }
            if (overlay.data) texture.layers.push(createLayer(texture, '做旧模型预览', overlay.data, width, height));
            texture.updateLayerChanges();
            if (typeof texture.getOwnMaterial === 'function') {
                var material = texture.getOwnMaterial();
                if (material && material.map) material.map.needsUpdate = true;
            }
        });
        return render();
    } catch (error) {
        operationError = error;
        throw error;
    } finally {
        var restoreError = null;
        for (var i = snapshots.length - 1; i >= 0; i--) {
            try {
                restoreTexture(snapshots[i]);
            } catch (error) {
                if (!restoreError) restoreError = error;
            }
        }
        if (restoreError && !operationError) throw restoreError;
    }
}

module.exports = {
    withOverlayLayers: withOverlayLayers,
    withOnlyPreviewTexture: withOnlyPreviewTexture,
};
