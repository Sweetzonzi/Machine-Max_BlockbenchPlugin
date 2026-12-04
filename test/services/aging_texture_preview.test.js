'use strict';

const { afterEach, describe, expect, test } = require('bun:test');
const preview = require('../../src/services/aging_texture_preview.js');

function makeRaster(width, height, pixels) {
    const canvas = { width, height };
    let data = new Uint8ClampedArray(pixels || width * height * 4);
    const ctx = {
        createImageData(nextWidth, nextHeight) {
            return {
                width: nextWidth,
                height: nextHeight,
                data: new Uint8ClampedArray(nextWidth * nextHeight * 4),
            };
        },
        getImageData() {
            return { width: canvas.width, height: canvas.height, data: data.slice() };
        },
        putImageData(image) {
            data = image.data.slice();
        },
        get pixels() { return data; },
    };
    return { canvas, ctx };
}

class FakeTextureLayer {
    constructor(options, texture) {
        this.texture = texture;
        this.name = options.name;
        this.offset = options.offset.slice();
        this.scale = options.scale.slice();
        this.opacity = 100;
        this.visible = true;
        this.blend_mode = 'default';
        this.raster = makeRaster(0, 0);
        this.canvas = this.raster.canvas;
        this.ctx = this.raster.ctx;
    }
    setSize(width, height) {
        this.raster = makeRaster(width, height);
        this.canvas = this.raster.canvas;
        this.ctx = this.raster.ctx;
    }
}

function makeTexture({ layered = false } = {}) {
    const pixels = new Uint8ClampedArray([10, 20, 30, 255]);
    const raster = makeRaster(1, 1, pixels);
    const originalLayer = { name: 'hand-painted base' };
    const layers = layered ? [originalLayer] : [];
    const map = { needsUpdate: false };
    const texture = {
        canvas: raster.canvas,
        ctx: raster.ctx,
        layers,
        layers_enabled: layered,
        selected_layer: layered ? originalLayer : null,
        saved: true,
        updateLayerChanges() {
            const lastLayer = this.layers[this.layers.length - 1];
            if (lastLayer) this.ctx.putImageData(lastLayer.ctx.getImageData());
        },
        getOwnMaterial() { return { map }; },
    };
    return { texture, originalLayer, map, pixels };
}

afterEach(() => {
    delete global.TextureLayer;
    delete global.Canvas;
});

describe('services/aging_texture_preview', () => {
    test('截图排除其他可见的阶段叠层，并在异常后恢复', () => {
        const { texture, map } = makeTexture();
        const uniforms = { t0: { value: 'old-wear' }, t1: { value: 'old-paint' }, t2: { value: null } };
        global.Canvas = { layered_material: { uniforms } };
        expect(() => preview.withOnlyPreviewTexture(texture, () => {
            expect([uniforms.t0.value, uniforms.t1.value, uniforms.t2.value]).toEqual([map, null, null]);
            throw new Error('render failed');
        })).toThrow('render failed');
        expect([uniforms.t0.value, uniforms.t1.value, uniforms.t2.value]).toEqual(['old-wear', 'old-paint', null]);
    });
    test('未绑定替换涂装可用独立底色预览，截图后恢复实际贴图', () => {
        global.TextureLayer = FakeTextureLayer;
        const { texture, originalLayer, pixels } = makeTexture({ layered: true });
        const layers = texture.layers;
        const baseData = new Uint8ClampedArray([0, 0, 0, 0]);
        preview.withOverlayLayers([{ texture, baseData, width: 1, height: 1 }], () => {
            expect(texture.layers).toHaveLength(1);
            expect(texture.layers[0]).not.toBe(originalLayer);
            expect(texture.ctx.pixels).toEqual(baseData);
        });
        expect(texture.layers).toBe(layers);
        expect(texture.layers).toEqual([originalLayer]);
        expect(texture.ctx.pixels).toEqual(pixels);
    });
    test('未启用图层时临时建立底图与做旧层，截图后恢复画布和图层状态', () => {
        global.TextureLayer = FakeTextureLayer;
        const { texture, map, pixels } = makeTexture();
        const layers = texture.layers;
        const overlayPixels = new Uint8ClampedArray([200, 80, 30, 255]);

        const result = preview.withOverlayLayers([{
            texture,
            data: overlayPixels,
            width: 1,
            height: 1,
        }], () => {
            expect(texture.layers_enabled).toBe(true);
            expect(texture.layers).toHaveLength(2);
            expect(Array.from(texture.ctx.pixels)).toEqual(Array.from(overlayPixels));
            return 'vehicle screenshot';
        });

        expect(result).toBe('vehicle screenshot');
        expect(texture.layers).toBe(layers);
        expect(texture.layers).toHaveLength(0);
        expect(texture.layers_enabled).toBe(false);
        expect(Array.from(texture.ctx.pixels)).toEqual(Array.from(pixels));
        expect(texture.saved).toBe(true);
        expect(map.needsUpdate).toBe(true);
    });

    test('已有手绘图层在截图异常后也完整恢复', () => {
        global.TextureLayer = FakeTextureLayer;
        const { texture, originalLayer, map, pixels } = makeTexture({ layered: true });
        const layers = texture.layers;

        expect(() => preview.withOverlayLayers([{
            texture,
            data: new Uint8ClampedArray([200, 80, 30, 255]),
            width: 1,
            height: 1,
        }], () => {
            expect(texture.layers).toHaveLength(2);
            throw new Error('render failed');
        })).toThrow('render failed');

        expect(texture.layers).toBe(layers);
        expect(texture.layers).toEqual([originalLayer]);
        expect(texture.layers_enabled).toBe(true);
        expect(texture.selected_layer).toBe(originalLayer);
        expect(Array.from(texture.ctx.pixels)).toEqual(Array.from(pixels));
        expect(map.needsUpdate).toBe(true);
    });
});
