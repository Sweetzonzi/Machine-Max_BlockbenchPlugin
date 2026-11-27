'use strict';

var CHECKERBOARD = 'repeating-conic-gradient(rgba(127,127,127,.17) 0% 25%, transparent 0% 50%)';

function stageLabel(stage, lastStage) {
    return stage === 0 ? '原始涂装' : '阶段 ' + String(stage).padStart(2, '0') + ' / ' + lastStage;
}

// The frames are already captured; navigation never touches Blockbench textures or the renderer.
function buildStageViewer(frames) {
    var lastStage = frames.length - 1;
    var root = document.createElement('section');
    root.className = 'mm-aging-stage-viewer';
    root.setAttribute('aria-label', '载具做旧阶段预览');

    var image = document.createElement('img');
    image.className = 'mm-aging-stage-image';
    image.draggable = false;
    Object.assign(image.style, {
        display: 'block', width: '100%', height: 'clamp(112px, 39vh, 512px)', objectFit: 'contain',
        backgroundColor: 'var(--color-back, #232528)', backgroundImage: CHECKERBOARD,
        backgroundSize: '16px 16px', borderRadius: '4px',
    });
    root.appendChild(image);

    var timeline = document.createElement('label');
    Object.assign(timeline.style, { display: 'flex', alignItems: 'center', gap: '12px', margin: '6px 0 4px' });
    var label = document.createElement('span');
    Object.assign(label.style, { flex: '0 0 108px', fontVariantNumeric: 'tabular-nums' });
    var slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = String(lastStage);
    slider.step = '1';
    slider.setAttribute('aria-label', '侵蚀阶段');
    Object.assign(slider.style, { flex: '1 1 0', minWidth: '0' });
    timeline.append(label, slider);
    root.appendChild(timeline);

    var strip = document.createElement('div');
    strip.className = 'mm-aging-stage-thumbnails';
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', '阶段缩略图');
    Object.assign(strip.style, {
        display: 'flex', gap: '6px', position: 'relative', overflowX: 'auto', padding: '3px 2px 6px',
    });
    var buttons = frames.map(function (frame, stage) {
        var button = document.createElement('button');
        button.type = 'button';
        button.title = stageLabel(stage, lastStage);
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-pressed', 'false');
        Object.assign(button.style, {
            display: 'grid', justifyItems: 'center', flex: '0 0 68px', minWidth: '0', padding: '3px', height: 'auto',
            border: '1px solid transparent', borderRadius: '4px', cursor: 'pointer', fontSize: '12px',
        });
        var thumb = document.createElement('img');
        thumb.src = frame;
        thumb.alt = '';
        thumb.draggable = false;
        thumb.width = 58;
        thumb.height = 44;
        Object.assign(thumb.style, {
            objectFit: 'contain', backgroundImage: CHECKERBOARD,
            backgroundSize: '16px 16px', backgroundColor: 'var(--color-back, #232528)',
        });
        var number = document.createElement('span');
        number.textContent = stage === 0 ? '原始' : String(stage).padStart(2, '0');
        number.style.color = 'var(--color-text, #eee)';
        button.append(thumb, number);
        button.addEventListener('click', function () { selectStage(stage); });
        strip.appendChild(button);
        return button;
    });
    root.appendChild(strip);

    var active = -1;
    function selectStage(stage) {
        if (stage === active || !Number.isInteger(stage) || stage < 0 || stage > lastStage) return;
        if (active !== -1) setSelected(buttons[active], false);
        active = stage;
        var text = stageLabel(stage, lastStage);
        label.textContent = text;
        slider.value = String(stage);
        slider.setAttribute('aria-valuetext', text);
        image.alt = '载具做旧预览：' + text;
        image.src = frames[stage];
        var button = buttons[stage];
        setSelected(button, true);
        // Scroll only the strip; scrubbing should not move the large image or dialog.
        var start = button.offsetLeft - 3;
        var end = button.offsetLeft + button.offsetWidth + 3;
        if (start < strip.scrollLeft) strip.scrollLeft = start;
        else if (end > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = end - strip.clientWidth;
    }
    function setSelected(button, selected) {
        button.setAttribute('aria-pressed', String(selected));
        button.style.borderColor = selected ? 'var(--color-accent, #529beb)' : 'transparent';
        button.style.backgroundColor = selected
            ? 'var(--color-selected, #404850)' : 'var(--color-button, #393939)';
    }

    // Let controls handle their own activation instead of triggering the dialog's global confirm.
    root.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    slider.addEventListener('input', function () { selectStage(Number(slider.value)); });
    selectStage(0);
    return root;
}

module.exports = { buildStageViewer: buildStageViewer };
