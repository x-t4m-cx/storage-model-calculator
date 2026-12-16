import {
    CROSSING_PRESET, DEFAULT_DISTURBANCE_POLYNOMIALS, INDICATORS, createCoefficients, simulate
} from './model.js';
import { drawRadar, nearestIndex } from './charts.js';

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 5 });
const labels = INDICATORS.map(({ id, short }) => ({
    code: 'X' + String(id).replace(/\d/g, digit => '₀₁₂₃₄₅₆₇₈₉'[digit]),
    short
}));

function calculateResult() {
    return simulate({
        ...CROSSING_PRESET,
        start: 0,
        end: 1,
        outputStep: 0.05,
        normalizers: INDICATORS.map(() => 1),
        coefficients: createCoefficients('calibrated'),
        disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS,
        scaling: 'independent'
    });
}

function renderTable({ values, upperLimits }) {
    const exceeded = [];
    const rows = labels.map(({ code, short }, index) => {
        const row = document.createElement('tr');
        const heading = document.createElement('th');
        heading.scope = 'row';
        const symbol = document.createElement('span');
        symbol.textContent = code;
        heading.append(symbol, short);
        row.append(heading);
        const value = row.insertCell();
        value.textContent = format.format(values[index]);
        if (values[index] > upperLimits[index]) {
            exceeded.push(code);
            value.className = 'above-limit';
            value.append(' ↑');
        }
        row.insertCell().textContent = format.format(upperLimits[index]);
        return row;
    });
    document.getElementById('state-rows').replaceChildren(...rows);
    document.getElementById('state-status').textContent = exceeded.length
        ? `Выше максимума — ${exceeded.join(', ')}` : 'Все показатели в пределах';
}

function renderChart({ values, upperLimits }) {
    const canvas = document.getElementById('state-chart');
    const series = [
        { values: upperLimits, color: '#dc2626', markers: true },
        { values, color: '#1d4ed8', markers: true }
    ];
    drawRadar(canvas, labels, series, 'auto');
}

function configureTime({ times, states, upperLimits }) {
    const slider = document.getElementById('state-index');
    const output = document.getElementById('state-time');
    const points = document.getElementById('time-points');
    slider.max = times.length - 1;
    const current = () => ({ values: states[slider.valueAsNumber], upperLimits });
    function selectTime(index) {
        slider.value = index;
        output.textContent = `t = ${format.format(times[index])}`;
        slider.setAttribute('aria-valuetext', output.textContent);
        for (const button of points.children) {
            button.setAttribute('aria-pressed', Number(button.value) === index);
        }
        renderTable(current());
        renderChart(current());
    }
    for (const fraction of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
        const index = nearestIndex(times, times[0] + fraction * (times.at(-1) - times[0]));
        const button = document.createElement('button');
        button.value = index;
        button.textContent = format.format(times[index]);
        button.addEventListener('click', () => selectTime(index));
        points.append(button);
    }
    slider.addEventListener('input', () => selectTime(slider.valueAsNumber));
    document.getElementById('time-control').hidden = false;
    selectTime(times.length - 1);
    new ResizeObserver(() => renderChart(current())).observe(document.querySelector('.chart'));
}

try {
    const result = calculateResult();
    document.getElementById('result').hidden = false;
    configureTime(result);
} catch (error) {
    document.getElementById('state-status').textContent = `Ошибка расчёта. ${error.message}`;
}
