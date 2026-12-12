export const COLORS = [
    '#5744c4', '#087967', '#b64a20', '#2561a9', '#a33174', '#776419', '#8e3c4c',
    '#197294', '#71448b', '#4b6935', '#884821', '#3b5194', '#8f2f28', '#476179'
];

const LABEL_COLOR = '#56617d';
const GRID_COLOR = '#e7eaf3';
const AXIS_COLOR = '#b7c0d5';
const SERIES_LABEL_FONT = '700 14px system-ui, sans-serif';
const SERIES_LABEL_GAP = 19;
const axisFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });

function axisLabel(value) {
    if (Math.abs(value) >= 1e5 || (value !== 0 && Math.abs(value) < 1e-4)) {
        return value.toExponential(1).replace('.', ',');
    }
    return axisFormat.format(value);
}

function surface(canvas) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) {
        return null;
    }
    const pixelRatio = globalThis.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    const context = canvas.getContext('2d');
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.font = '12px system-ui, sans-serif';
    context.lineJoin = 'round';
    return { context, width, height };
}

function line(context, fromX, fromY, toX, toY, color) {
    context.beginPath();
    context.strokeStyle = color;
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
}

function seriesExtent(series) {
    let min = Infinity;
    let max = -Infinity;
    series.forEach(({ values }) => values.forEach(value => {
        min = Math.min(min, value);
        max = Math.max(max, value);
    }));
    return [min, max];
}

function lineRange(series) {
    const [min, max] = seriesExtent(series);
    const margin = Math.max((max - min) * 0.1, 0.005);
    return [min - margin, max + margin];
}

function roundedStep(target) {
    const magnitude = 10 ** Math.floor(Math.log10(target));
    return [1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= target) * magnitude;
}

function valueTicks([min, max]) {
    const step = roundedStep((max - min) / 5);
    if (!Number.isFinite(step) || step === 0) {
        return [min, max];
    }
    const first = Math.ceil(min / step);
    const last = Math.floor(max / step);
    return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

function disturbanceAxis(series, zoomY) {
    const [min, max] = seriesExtent(series);
    const margin = Math.max(0.002, (max - min) * 0.08);
    const lower = zoomY ? Math.max(0, min - margin) : 0;
    const upper = Math.min(1, zoomY ? max + margin : Math.max(0.01, max * 1.08));
    const step = roundedStep((upper - lower) / 10);
    const first = Math.floor(lower / step + 1e-10);
    const last = Math.ceil(upper / step - 1e-10);
    const ticks = Array.from({ length: last - first + 1 }, (_, index) => Math.min(1, (first + index) * step));
    return { range: [ticks[0], ticks.at(-1)], ticks };
}

function drawTimeTicks(context, { bounds, firstTime, lastTime, unitGrid }) {
    const { left, top, right, bottom } = bounds;
    const width = right - left;
    const divisions = unitGrid
        ? [20, 10, 5, 2].find(count => width / count >= 46) ?? 2
        : Math.max(2, Math.min(5, Math.floor(width / 58)));
    const tilted = unitGrid && divisions >= 10;
    context.textAlign = 'center';
    for (let tick = 0; tick <= divisions; tick++) {
        const ratio = tick / divisions;
        const x = left + ratio * width;
        const label = axisLabel(firstTime + ratio * (lastTime - firstTime));
        line(context, x, top, x, bottom, GRID_COLOR);
        if (tilted) {
            context.save();
            context.translate(x, bottom + 12);
            context.rotate(-Math.PI / 4);
            context.textAlign = 'right';
            context.fillText(label, 0, 0);
            context.restore();
        } else {
            context.fillText(label, x, bottom + 16);
        }
    }
}

function drawAxes(context, { bounds, range, firstTime, lastTime, ticks, unitGrid }) {
    const { left, top, right, bottom } = bounds;
    context.fillStyle = LABEL_COLOR;
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    ticks.forEach(value => {
        const ratio = (value - range[0]) / (range[1] - range[0]);
        const y = bottom - ratio * (bottom - top);
        line(context, left, y, right, y, value === 0 ? AXIS_COLOR : GRID_COLOR);
        context.fillText(axisLabel(value), left - 8, y);
    });
    drawTimeTicks(context, { bounds, firstTime, lastTime, unitGrid });
    line(context, left, top, left, bottom, AXIS_COLOR);
    line(context, left, bottom, right, bottom, AXIS_COLOR);
    if (unitGrid) {
        context.textAlign = 'center';
        context.fillText('Время', (left + right) / 2, bottom + 47);
        context.save();
        context.translate(12, (top + bottom) / 2);
        context.rotate(-Math.PI / 2);
        context.fillText('Значение ζ', 0, 0);
        context.restore();
        return;
    }
    context.textAlign = 'right';
    context.fillText('Время t', right, bottom + 33);
}

function drawSeries(context, series, times, scaleX, scaleY) {
    const stride = Math.max(1, Math.ceil(times.length / 1200));
    const last = times.length - 1;
    series.forEach(({ color, values, dash = [] }) => {
        context.beginPath();
        context.strokeStyle = color;
        context.lineWidth = 2;
        context.setLineDash(dash);
        context.moveTo(scaleX(times[0]), scaleY(values[0]));
        for (let point = stride; point < last; point += stride) {
            context.lineTo(scaleX(times[point]), scaleY(values[point]));
        }
        context.lineTo(scaleX(times[last]), scaleY(values[last]));
        context.stroke();
    });
    context.setLineDash([]);
    context.lineWidth = 1;
}

function positionSeriesLabels(series, scaleY, top, bottom) {
    const labels = series.map(({ label, color, values }) => ({ label, color, anchor: scaleY(values.at(-1)) }));
    labels.sort((first, second) => first.anchor - second.anchor);
    const gap = Math.min(SERIES_LABEL_GAP, (bottom - top) / Math.max(1, labels.length - 1));
    labels.forEach((entry, index) => {
        const min = index === 0 ? top : labels[index - 1].y + gap;
        const max = bottom - (labels.length - index - 1) * gap;
        entry.y = Math.min(max, Math.max(min, entry.anchor - 9));
    });
    return labels;
}

function drawSeriesLabels(context, series, bounds, scaleY) {
    const { top, right, bottom } = bounds;
    const labels = positionSeriesLabels(series, scaleY, top, bottom - 4);
    context.font = SERIES_LABEL_FONT;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    labels.forEach(({ label, color, anchor, y }) => {
        line(context, right, anchor, right + 15, y + 3, color);
        context.fillStyle = color;
        context.fillText(label, right + 19, y);
    });
}

export function drawLineChart(canvas, times, series, options = {}) {
    const { cursor = null, labelSeries = false, unitGrid = false, zoomY = false } = options;
    const drawing = surface(canvas);
    if (!drawing) {
        return null;
    }
    const { context, width, height } = drawing;
    if (!series.length || times.length < 2) {
        context.fillStyle = LABEL_COLOR;
        context.textAlign = 'center';
        const prompt = unitGrid ? 'Выберите возмущения для графика.' : 'Выберите показатели для графика.';
        context.fillText(prompt, width / 2, height / 2);
        return null;
    }
    const stateRange = unitGrid ? null : lineRange(series);
    const { range, ticks } = unitGrid
        ? disturbanceAxis(series, zoomY)
        : { range: stateRange, ticks: valueTicks(stateRange) };
    const axisWidth = Math.max(...ticks.map(value => context.measureText(axisLabel(value)).width));
    const left = axisWidth + (unitGrid ? 36 : 18);
    let labelSpace = 25;
    if (labelSeries) {
        context.save();
        context.font = SERIES_LABEL_FONT;
        labelSpace = Math.ceil(Math.max(...series.map(({ label }) => context.measureText(label).width))) + 24;
        context.restore();
    }
    const bounds = { left, right: width - labelSpace, top: 16, bottom: height - (unitGrid ? 60 : 46) };
    const scaleX = value => left + (value - times[0]) / (times.at(-1) - times[0]) * (bounds.right - left);
    const scaleY = value => bounds.bottom
        - ((value - range[0]) / (range[1] - range[0])) * (bounds.bottom - bounds.top);
    drawAxes(context, { bounds, range, firstTime: times[0], lastTime: times.at(-1), ticks, unitGrid });
    drawSeries(context, series, times, scaleX, scaleY);
    if (cursor !== null) {
        const x = scaleX(times[cursor]);
        line(context, x, bounds.top, x, bounds.bottom, '#8a94b1');
        series.forEach(({ color, values }) => {
            context.fillStyle = color;
            context.beginPath();
            context.arc(x, scaleY(values[cursor]), 3.25, 0, Math.PI * 2);
            context.fill();
        });
    }
    if (labelSeries) {
        drawSeriesLabels(context, series, bounds, scaleY);
    }
    return bounds;
}

function radarPath(context, count, point) {
    context.beginPath();
    for (let index = 0; index < count; index++) {
        const [x, y] = point(index);
        if (index === 0) {
            context.moveTo(x, y);
        } else {
            context.lineTo(x, y);
        }
    }
    context.closePath();
}

function radarScale(series) {
    const [lowest, highest] = seriesExtent(series);
    const min = Math.min(0, lowest);
    const max = Math.max(1, highest);
    const logarithmic = Math.max(-min, max) > 3;
    const transform = logarithmic ? Math.asinh : value => value;
    const lower = transform(min);
    const span = transform(max) - lower;
    const fraction = value => (transform(value) - lower) / span;
    const ticks = Array.from({ length: 5 }, (_, index) => {
        const ratio = index / 4;
        const position = lower + span * ratio;
        const value = logarithmic ? Math.sinh(position) : position;
        return { ratio, value: index === 4 ? max : index === 0 ? min : value };
    });
    if (min < 0) {
        const zero = fraction(0);
        const index = ticks.findIndex(tick => tick.ratio > 0 && tick.ratio < 1 && Math.abs(tick.ratio - zero) < 0.06);
        const tick = { ratio: zero, value: 0 };
        if (index >= 0) ticks[index] = tick;
        else ticks.push(tick);
    }
    return { fraction, ticks, logarithmic };
}

function drawRadarGrid(context, labels, position, ticks) {
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = LABEL_COLOR;
    labels.forEach((label, index) => {
        const [centerX, centerY] = position(index, 0);
        const [x, y] = position(index, 1);
        line(context, centerX, centerY, x, y, GRID_COLOR);
        context.fillText(label, ...position(index, 1.14));
    });
    context.textAlign = 'left';
    for (const { ratio, value } of ticks) {
        if (ratio > 0) {
            radarPath(context, labels.length, index => position(index, ratio));
            context.strokeStyle = value === 0 ? AXIS_COLOR : GRID_COLOR;
            context.stroke();
        }
        const [x, y] = position(0, ratio);
        if (value === 0 && ratio > 0 && (ratio < 0.06 || ratio > 0.94)) {
            context.textAlign = 'right';
            context.fillText(axisLabel(value), x - 5, y + 8);
            context.textAlign = 'left';
        } else {
            context.fillText(axisLabel(value), x + 5, y + 8);
        }
    }
}

export function drawRadar(canvas, labels, series) {
    const drawing = surface(canvas);
    if (!drawing) {
        return;
    }
    const { context, width, height } = drawing;
    const { fraction, ticks, logarithmic } = radarScale(series);
    const radius = Math.max(1, Math.min(width, height) / 2 - 35);
    const position = (index, fraction) => {
        const angle = 2 * Math.PI * index / labels.length - Math.PI / 2;
        return [width / 2 + fraction * radius * Math.cos(angle), height / 2 + fraction * radius * Math.sin(angle)];
    };
    drawRadarGrid(context, labels, position, ticks);
    series.forEach(({ values: current, color, dash = [], fill }) => {
        radarPath(context, labels.length, index => position(index, fraction(current[index])));
        if (fill) {
            context.fillStyle = fill;
            context.fill();
        }
        context.strokeStyle = color;
        context.lineWidth = 2;
        context.setLineDash(dash);
        context.stroke();
    });
    return { logarithmic };
}

export function nearestIndex(sorted, value) {
    let left = 0;
    let right = sorted.length - 1;
    while (right - left > 1) {
        const middle = Math.floor((left + right) / 2);
        if (sorted[middle] < value) {
            left = middle;
        } else {
            right = middle;
        }
    }
    return value - sorted[left] <= sorted[right] - value ? left : right;
}
