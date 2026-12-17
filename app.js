import {
    COEFFICIENTS, DEFAULT_DISTURBANCES, DEFAULT_DISTURBANCE_POLYNOMIALS, DEFAULT_UPPER_LIMITS,
    DISTURBANCES, DISTURBANCE_LEVELS, CROSSING_PRESET,
    EQUATIONS, FIXED_FUNCTIONS, INDICATORS, PRESETS, createCoefficients, createDisturbanceEvaluator,
    defaultCoefficients, disturbanceValue, simulate
} from './model.js';
import { COLORS, drawLineChart, drawRadar, nearestIndex } from './charts.js';
import { generateScenario } from './generator.js';
import { describeSystem, formulaNumber, profileExpression, symbol } from './system.js';

const byId = id => document.getElementById(id);
const standardFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 5 });
const timeFormat = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 12 });
const make = (tag, content, className) => {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = content;
    if (className) element.className = className;
    return element;
};

const dynamics = {
    canvas: byId('dynamics-chart'), readout: byId('dynamics-readout'), cursor: null, labelSeries: true
};
const LINE_PATTERNS = [[], [6, 3], [2, 3], [8, 3, 2, 3]];
const disturbances = {
    canvas: byId('disturbance-chart'), readout: byId('disturbance-readout'),
    cursor: null, labelSeries: true, unitGrid: true, zoomY: false
};
const visibleDisturbances = new Set(DISTURBANCES.keys());
const DISTURBANCE_STYLES = [
    { color: '#181818', dash: [] },
    { color: '#181818', dash: [7, 4] },
    { color: '#181818', dash: [2, 3] },
    { color: '#626262', dash: [] },
    { color: '#626262', dash: [7, 4] }
];
const stateCanvas = byId('state-chart');
const stateSlider = byId('state-index');
const selected = new Set(INDICATORS.keys());
const coefficientRows = byId('coefficient-rows');
const equationSelect = byId('equation-select');
const disturbanceMode = byId('disturbance-mode');
const disturbanceScaling = byId('disturbance-scaling');
const profile = byId('profile');
let baseProfile = profile.value;
let coefficients = createCoefficients(baseProfile);
let result = null;
let stateIndex = 0;
let revision = 0;
let pending;

function numberInput(value, label, min, max) {
    const input = make('input');
    input.type = 'number';
    input.step = 'any';
    input.value = Number.isFinite(value) ? String(value) : '';
    input.setAttribute('aria-label', label);
    if (min !== undefined) input.min = String(min);
    if (max !== undefined) input.max = String(max);
    return input;
}

function rowHeading(tag, label) {
    const cell = make('th');
    cell.scope = 'row';
    cell.append(make('span', tag, 'symbol'), label);
    return cell;
}

function inputCell(input) {
    const cell = make('td');
    cell.append(input);
    return cell;
}

function option(value, text) {
    const item = make('option', text);
    item.value = value;
    return item;
}

function legendEntry(text, color) {
    const swatch = make('i', '', 'swatch');
    swatch.style.backgroundColor = color;
    swatch.setAttribute('aria-hidden', 'true');
    const entry = make('span');
    entry.append(swatch, text);
    return entry;
}

function status(text, kind = '') {
    byId('run-status').textContent = text;
    byId('run-status').dataset.kind = kind;
}

function markChanged() {
    revision++;
    clearTimeout(pending);
    status('Пересчёт…');
    byId('state-stale').hidden = !result;
    byId('state-stale').textContent = 'Параметры изменены. Пока показан предыдущий расчёт.';
    pending = setTimeout(recalculate, 250);
}

function renderInitialInputs() {
    const rows = INDICATORS.map(({ id, description }, index) => {
        const name = symbol('X', id);
        const row = make('tr');
        const initial = numberInput(CROSSING_PRESET.initial[index], `Начальное значение ${name}`, 0, 1);
        const upperLimit = numberInput(CROSSING_PRESET.upperLimits[index], `Максимум ${name}`, 0, 1);
        for (const input of [initial, upperLimit]) {
            input.addEventListener('input', () => { byId('preset').value = 'custom'; });
        }
        row.append(rowHeading(name, description), inputCell(initial), inputCell(upperLimit));
        byId('initial-rows').append(row);
        return { initial, upperLimit };
    });
    const choice = byId('preset');
    PRESETS.forEach(({ name }, index) => choice.append(option(index, `Демо · ${name}`)));
    choice.value = String(PRESETS.indexOf(CROSSING_PRESET));
    choice.addEventListener('change', () => {
        const preset = PRESETS[Number(choice.value)];
        rows.forEach(({ initial, upperLimit }, index) => {
            initial.value = preset.initial[index];
            upperLimit.value = (preset.upperLimits ?? DEFAULT_UPPER_LIMITS)[index];
        });
        markChanged();
    });
    return rows;
}

function disturbanceBound(name, bound, value) {
    const choice = make('select');
    choice.setAttribute('aria-label', `Оценка для ${bound} границы ${name}`);
    choice.append(option('number', 'Число'));
    DISTURBANCE_LEVELS.forEach(({ id, label }) => {
        choice.append(option(id, `${label} · ${standardFormat.format(disturbanceValue(id))}`));
    });
    choice.value = 'number';
    const input = numberInput(value, `Значение ${bound} границы ${name}`, 0, 1);
    choice.addEventListener('input', () => { input.hidden = choice.value !== 'number'; });
    const controls = make('div', undefined, 'disturbance-input');
    controls.append(choice, input);
    return { controls, choice, input };
}

function renderDisturbanceInputs() {
    return DISTURBANCES.map(({ description, shapeFormula }, index) => {
        const id = index + 1;
        const name = symbol('ζ', id);
        const row = make('tr');
        const bounds = DEFAULT_DISTURBANCES[index].map((value, bound) =>
            disturbanceBound(name, bound === 0 ? 'нижней' : 'верхней', value));
        const heading = rowHeading(name, description);
        const formula = make('span', undefined, 'disturbance-formula');
        heading.append(formula);
        row.append(heading, ...bounds.map(({ controls }) => inputCell(controls)));
        byId('disturbance-rows').append(row);
        return { name, bounds, shapeFormula, formula };
    });
}

const initialInputs = renderInitialInputs();
const disturbanceInputs = renderDisturbanceInputs();

function readDisturbanceProfiles() {
    return disturbanceInputs.map(({ bounds }) =>
        bounds.map(({ choice, input }) => choice.value === 'number' ? input.valueAsNumber : choice.value));
}

function updateDisturbanceFormulas(assessments) {
    disturbanceInputs.forEach(({ name, shapeFormula, formula }, index) => {
        try {
            const expression = profileExpression(assessments[index], shapeFormula);
            formula.textContent = `${name}(t) = ${expression}`;
        } catch (error) {
            formula.textContent = `${name}(t) — ${error.message}`;
        }
    });
}

function factorsOf(equation) {
    return [...equation.gain.factors, ...equation.losses.flatMap(term => term.factors)];
}

function formatTerm({ factors, disturbances: indices }) {
    const functions = factors.map(({ id, variable }) => `${symbol('f', id)}(${symbol('X', variable)})`);
    const terms = indices.map(id => symbol('ζ', id));
    if (terms.length) {
        const sum = terms.join(' + ');
        functions.push(terms.length > 1 ? `(${sum})` : sum);
    }
    return functions.join(' · ');
}

function formula(equation) {
    const { id, gain, losses, normalizeLoss } = equation;
    const positive = formatTerm(gain);
    const negative = losses.map(formatTerm).join(' − ');
    const numerator = normalizeLoss ? `[${positive} − ${negative}]` : positive;
    const tail = normalizeLoss ? '' : ` − ${negative}`;
    return `d${symbol('X', id)}/dt = (1 / max ${symbol('X', id)}*) · ${numerator}${tail}`;
}

const EQUATION_NOTES = new Map([
    [7, 'Коэффициенты f₇₆–f₇₈ общие с X₈.'],
    [8, 'Коэффициенты f₇₆–f₇₈ общие с X₇.']
]);

function appendPolynomialTerms({ row, name, argument, values, onInput }) {
    return COEFFICIENTS.map((power, index) => {
        const label = power === 0 ? 'Свободный член' : `Коэффициент при ${argument} в степени ${power}`;
        const input = numberInput(values[index], `${label} для ${name}`);
        if (onInput) input.addEventListener('input', () => onInput(index, input.valueAsNumber));

        const term = make('span', undefined, 'polynomial-term');
        if (index > 0) term.append(make('span', '+'));
        term.append(input);
        if (power > 0) {
            const suffix = make('span', argument, 'polynomial-power');
            if (power > 1) suffix.append(make('sup', power));
            suffix.setAttribute('aria-hidden', 'true');
            term.append(suffix);
        }
        row.append(term);
        return input;
    });
}

function renderPolynomial({ id, variable }) {
    const argument = symbol('X', variable);
    const name = `${symbol('f', id)}(${argument})`;
    const row = make('li', undefined, 'polynomial');
    row.append(make('strong', `${name} =`, 'polynomial-name'));
    if (FIXED_FUNCTIONS.has(id)) {
        row.append(make('span', '1'));
        return row;
    }

    appendPolynomialTerms({
        row, name, argument, values: coefficients[id],
        onInput(index, value) {
            coefficients[id][index] = value;
            profile.value = 'edited';
            markChanged();
        }
    });
    return row;
}

function renderDisturbancePolynomials() {
    const list = byId('disturbance-polynomials');
    const argument = 't';
    return DISTURBANCES.map(({ description }, index) => {
        const name = `${symbol('ζ', index + 1)}(${argument})`;
        const row = make('li', undefined, 'polynomial');
        row.append(make('span', description, 'disturbance-polynomial-label'));
        const heading = make('strong', `${name} =`, 'polynomial-name');
        row.append(heading);
        list.append(row);
        const inputs = appendPolynomialTerms({
            row, name, argument, values: DEFAULT_DISTURBANCE_POLYNOMIALS[index]
        });
        const note = make('span', undefined, 'disturbance-polynomial-label');
        note.hidden = true;
        row.append(note);
        return { inputs, heading, name, note };
    });
}

const disturbancePolynomialInputs = renderDisturbancePolynomials();

function readDisturbanceOptions() {
    if (disturbanceMode.value === 'profile') {
        return { disturbanceProfiles: readDisturbanceProfiles() };
    }
    return {
        scaling: disturbanceScaling.value,
        disturbancePolynomials: disturbancePolynomialInputs.map(({ inputs }) =>
            inputs.map(input => input.valueAsNumber))
    };
}

function renderEquation() {
    const equation = EQUATIONS[Number(equationSelect.value) - 1];
    byId('equation-text').textContent = formula(equation);
    const note = byId('equation-note');
    note.textContent = EQUATION_NOTES.get(equation.id) ?? '';
    note.hidden = !note.textContent;
    coefficientRows.replaceChildren(...factorsOf(equation).map(renderPolynomial));
}

function exploreCoefficients(action) {
    action();
    renderEquation();
    markChanged();
}

function configureEquations() {
    profile.addEventListener('change', () => exploreCoefficients(() => {
        baseProfile = profile.value;
        coefficients = createCoefficients(baseProfile);
        byId('generation-status').textContent = 'При успешном подборе изменятся все редактируемые функции.';
    }));
    INDICATORS.forEach(({ id, short }) => equationSelect.append(option(id, `${symbol('X', id)} · ${short}`)));
    equationSelect.addEventListener('change', renderEquation);
    byId('reset-equation').addEventListener('click', () => exploreCoefficients(() => {
        factorsOf(EQUATIONS[Number(equationSelect.value) - 1]).forEach(({ id }) => {
            coefficients[id] = defaultCoefficients(id, baseProfile);
        });
        if (profile.value === 'generated') profile.value = 'edited';
    }));
    byId('reset-coefficients').addEventListener('click', () => exploreCoefficients(() => {
        profile.value = baseProfile;
        coefficients = createCoefficients(baseProfile);
        byId('generation-status').textContent = 'Восстановлены функции выбранного набора.';
    }));
    byId('randomize-coefficients').addEventListener('click', generateFunctions);
    renderEquation();
}

async function generateFunctions() {
    const message = byId('generation-status');
    const goal = byId('generation-goal');
    const button = byId('randomize-coefficients');
    clearTimeout(pending);
    const version = revision;
    button.disabled = goal.disabled = byId('run').disabled = true;
    message.textContent = 'Проверяем траектории…';
    try {
        const generated = await generateScenario(readOptions(), goal.value);
        if (revision !== version) throw new Error('Параметры изменились. Повторите подбор.');
        coefficients = generated.coefficients;
        profile.value = 'generated';
        applyResult(generated.result);
        renderEquation();

        message.textContent = `Кубические функции подобраны. Попыток — ${generated.attempt}.`;
        activateTab(byId('state-tab'), true);
    } catch (error) {
        message.textContent = error.message;
        if (version === revision) recalculate();
    } finally {
        button.disabled = goal.disabled = byId('run').disabled = false;
    }
}

function renderLine(graph) {
    if (!graph.data) return;
    const { times, series } = graph.data;
    graph.bounds = drawLineChart(graph.canvas, times, series, {
        cursor: graph.cursor, labelSeries: graph.labelSeries, unitGrid: graph.unitGrid, zoomY: graph.zoomY
    });
    graph.readout.textContent = graph.cursor === null ? '' : [
        `t = ${timeFormat.format(times[graph.cursor])}`,
        ...series.map(({ label, values }) => `${label}: ${standardFormat.format(values[graph.cursor])}`)
    ].join('   ·   ');
}

function connectLine(graph) {
    graph.canvas.addEventListener('pointermove', event => {
        if (!graph.bounds) return;
        const { times } = graph.data;
        const { left, right } = graph.bounds;
        if (event.offsetX < left || event.offsetX > right) {
            if (graph.cursor !== null) {
                graph.cursor = null;
                renderLine(graph);
            }
            return;
        }
        const fraction = Math.max(0, Math.min(1, (event.offsetX - left) / (right - left)));
        const nearest = nearestIndex(times, times[0] + fraction * (times.at(-1) - times[0]));
        if (nearest === graph.cursor) return;
        graph.cursor = nearest;
        renderLine(graph);
    });
    graph.canvas.addEventListener('pointerleave', () => {
        graph.cursor = null;
        renderLine(graph);
    });
}

function refreshDynamics() {
    if (!result) return;
    dynamics.cursor = null;
    dynamics.data = {
        times: result.times,
        series: INDICATORS.flatMap(({ id }, index) => selected.has(index) ? [{
            label: symbol('X', id), color: COLORS[index], dash: LINE_PATTERNS[index % LINE_PATTERNS.length],
            values: result.states.map(row => row[index])
        }] : [])
    };
    renderLine(dynamics);
}

function clearDisturbanceChart(message) {
    disturbances.data = null;
    disturbances.bounds = null;
    disturbances.canvas.width = disturbances.canvas.width;
    disturbances.readout.textContent = message;
}

function renderDisturbanceProfiles(start, end, { evaluate, cuts }) {
    const samplesGrid = Array.from({ length: 101 }, (_, index) =>
        index === 100 ? end : start + (end - start) * (index / 100));
    const times = [...new Set([...samplesGrid, ...cuts])].sort((a, b) => a - b);
    const samples = times.map(evaluate);
    disturbances.data = {
        times,
        series: DISTURBANCES.flatMap((_, index) => visibleDisturbances.has(index) ? [{
            label: symbol('ζ', index + 1), ...DISTURBANCE_STYLES[index], values: samples.map(sample => sample[index])
        }] : [])
    };
    renderLine(disturbances);
}

function showDisturbanceScales({ scales = [], bounds = [] } = {}) {
    const independent = disturbanceScaling.value === 'independent';
    const hint = byId('scaling-note');
    hint.hidden = !bounds.length;
    hint.textContent = independent
        ? 'Каждый полином ограничен отдельно. Ниже 0 действует 0, выше 1 действует 1.'
        : 'Если один полином выходит за границы, пересчитываются все пять возмущений.';
    disturbancePolynomialInputs.forEach(({ heading, name, note }, index) => {
        const scale = scales[index];
        const polynomial = `${symbol('P', index + 1)}(t)`;
        const bound = bounds[index];
        const limited = independent && bound && (bound.lower < 0 || bound.upper > 1);
        heading.textContent = `${scale || limited ? polynomial : name} =`;
        note.hidden = !scale && !limited;
        if (limited) {
            note.textContent = `${name} = min(1, max(0, ${polynomial})). ` +
                `Диапазон полинома от ${timeFormat.format(bound.lower)} до ${timeFormat.format(bound.upper)}.`;
            return;
        }
        note.textContent = scale
            ? `${name} = (${polynomial} − m) / (U − L), m = ${timeFormat.format(scale.offset)}` +
                `, L = ${timeFormat.format(scale.lower)}, U = ${timeFormat.format(scale.upper)}`
            : '';
    });
}

function refreshDisturbances() {
    const start = byId('start').valueAsNumber;
    const end = byId('end').valueAsNumber;
    const options = readDisturbanceOptions();
    const timeFormula = byId('disturbance-time-formula');
    const useProfiles = Boolean(options.disturbanceProfiles);
    if (useProfiles) updateDisturbanceFormulas(options.disturbanceProfiles);
    disturbances.cursor = null;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        showDisturbanceScales();
        timeFormula.textContent = useProfiles ? 's(t) = (t − t₀) / (t₁ − t₀)' : 't ∈ [t₀, t₁]';
        clearDisturbanceChart('Укажите 0 ≤ t₀ < t₁.');
        return;
    }
    const lower = formulaNumber(start);
    const upper = formulaNumber(end);
    timeFormula.textContent = useProfiles
        ? `s(t) = (t − ${lower}) / (${upper} − ${lower})`
        : `t ∈ [${lower}; ${upper}]`;
    try {
        const evaluator = createDisturbanceEvaluator({ start, end, ...options });
        showDisturbanceScales(evaluator);
        renderDisturbanceProfiles(start, end, evaluator);
    } catch (error) {
        showDisturbanceScales();
        clearDisturbanceChart(error.message);
    }
}

function configureDisturbanceChart() {
    const controls = byId('disturbance-series');
    DISTURBANCES.forEach((_, index) => {
        const input = make('input');
        input.type = 'checkbox';
        input.checked = visibleDisturbances.has(index);
        const label = make('label');
        label.append(input, symbol('ζ', index + 1));
        controls.append(label);
        input.addEventListener('change', () => {
            if (input.checked) visibleDisturbances.add(index);
            else visibleDisturbances.delete(index);
            refreshDisturbances();
        });
    });
    const zoom = byId('disturbance-zoom');
    zoom.addEventListener('change', () => {
        disturbances.zoomY = zoom.checked;
        renderLine(disturbances);
    });
}

function configureSeries() {
    const list = byId('series-list');
    const toggle = byId('toggle-series');
    const update = () => {
        toggle.textContent = selected.size === INDICATORS.length ? 'Снять выбор' : 'Выбрать все';
        refreshDynamics();
    };
    const checks = INDICATORS.map(({ id, short }, index) => {
        const input = make('input');
        input.type = 'checkbox';
        input.checked = selected.has(index);
        const label = make('label');
        label.append(input, legendEntry(`${symbol('X', id)} · ${short}`, COLORS[index]));
        list.append(label);
        input.addEventListener('change', () => {
            if (input.checked) selected.add(index);
            else selected.delete(index);
            update();
        });
        return input;
    });
    toggle.addEventListener('click', () => {
        const checkAll = selected.size !== INDICATORS.length;
        selected.clear();
        checks.forEach((input, index) => {
            input.checked = checkAll;
            if (checkAll) selected.add(index);
        });
        update();
    });
}

const labels = INDICATORS.map(({ id, short }) => ({ code: symbol('X', id), short }));

function renderTable({ values, upperLimits }) {
    const exceeded = [];
    const negative = [];
    const rows = labels.map(({ code, short }, index) => {
        const row = document.createElement('tr');
        const heading = document.createElement('th');
        heading.scope = 'row';
        const symbol = document.createElement('span');
        symbol.textContent = code;
        heading.append(symbol, short);
        row.append(heading);
        const value = row.insertCell();
        value.textContent = standardFormat.format(values[index]);
        if (values[index] < 0) {
            negative.push(code);
            value.className = 'below-zero';
            value.append(' ↓');
        } else if (values[index] > upperLimits[index]) {
            exceeded.push(code);
            value.className = 'above-limit';
            value.append(' ↑');
        }
        row.insertCell().textContent = standardFormat.format(upperLimits[index]);
        return row;
    });
    document.getElementById('state-rows').replaceChildren(...rows);
    const warnings = [];
    if (exceeded.length) warnings.push(`Выше максимума — ${exceeded.join(', ')}`);
    if (negative.length) warnings.push(`Ниже нуля — ${negative.join(', ')}`);
    const panel = byId('state-status');
    panel.dataset.warning = String(warnings.length > 0);
    panel.textContent = warnings.join(' · ') || 'Все показатели в пределах';
}

function renderChart({ values, upperLimits }) {
    const series = [
        { values: upperLimits, color: '#dc2626', markers: true },
        { values, color: '#1d4ed8', markers: true }
    ];
    const scale = drawRadar(stateCanvas, labels, series, 'auto');
    if (!scale) return;
    const note = byId('scale-note');
    note.hidden = scale.min === 0 && scale.max === 1;
    note.textContent = `Центр — ${standardFormat.format(scale.min)} · Край — ${standardFormat.format(scale.max)}` +
        (scale.logarithmic ? ' · Шкала сжата' : '');
}

function currentState() {
    return { values: result.states[stateIndex], upperLimits: result.upperLimits };
}

function selectTime(index) {
    stateIndex = index;
    stateSlider.value = index;
    const label = `t = ${timeFormat.format(result.times[index])}`;
    byId('state-time').textContent = label;
    stateSlider.setAttribute('aria-valuetext', label);
    for (const button of byId('time-points').children) {
        button.setAttribute('aria-pressed', Number(button.value) === index);
    }
    const current = currentState();
    renderTable(current);
    renderChart(current);
}

function applyResult(next) {
    const { times } = next;
    const previousTime = result?.times[stateIndex] ?? times.at(-1);
    result = next;
    stateSlider.max = times.length - 1;
    const indices = new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map(fraction =>
        nearestIndex(times, times[0] + fraction * (times.at(-1) - times[0]))));
    const buttons = [...indices].map(index => {
        const button = make('button', timeFormat.format(times[index]));
        button.type = 'button';
        button.value = index;
        button.addEventListener('click', () => selectTime(index));
        return button;
    });
    byId('time-points').replaceChildren(...buttons);
    byId('time-control').hidden = false;
    byId('result').hidden = false;
    byId('state-stale').hidden = true;
    selectTime(nearestIndex(times, previousTime));
    refreshDynamics();
    showResult();
}

const tabs = document.querySelectorAll('.tabs [role="tab"]');

function activateTab(target, focus = false) {
    tabs.forEach(tab => {
        const active = tab === target;
        tab.setAttribute('aria-selected', active);
        tab.tabIndex = active ? 0 : -1;
        byId(tab.getAttribute('aria-controls')).hidden = !active;
    });
    const showingState = target.id === 'state-tab';
    byId('settings').hidden = showingState;
    byId('state-time').hidden = !showingState;
    if (target.id === 'parameters-tab') byId('parameter-panel').open = true;
    if (target.id === 'system-tab') renderSystem();
    if (showingState && result) renderChart(currentState());
    if (focus) target.focus();
}

function configureTabs() {
    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => activateTab(tab));
        tab.addEventListener('keydown', event => {
            const moveTo = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1
            }[event.key];
            if (moveTo === undefined) return;
            event.preventDefault();
            activateTab(tabs[moveTo], true);
        });
    });
}

function readOptions() {
    return {
        start: byId('start').valueAsNumber, end: byId('end').valueAsNumber, outputStep: Number(byId('step').value),
        initial: initialInputs.map(({ initial }) => initial.valueAsNumber),
        normalizers: INDICATORS.map(() => 1),
        upperLimits: initialInputs.map(({ upperLimit }) => upperLimit.valueAsNumber),
        ...readDisturbanceOptions(),
        coefficients
    };
}

function renderSystem() {
    const body = byId('system-body');
    const info = byId('system-info');
    try {
        const system = describeSystem(readOptions(), byId('expand-forcing').checked);
        info.textContent = system.interval;
        const fill = (id, lines) => byId(id).replaceChildren(...lines.map(line => make('div', line)));
        fill('system-initial', system.initial);
        fill('system-forcing', system.forcing);
        fill('system-rows', system.rows);
        body.hidden = false;
    } catch (error) {
        body.hidden = true;
        info.textContent = error.message;
    }
}

function showResult() {
    const outside = INDICATORS.filter(({ id }) => result.states.some(row => row[id - 1] < 0 || row[id - 1] > 1));
    const finalEfficiency = standardFormat.format(result.states.at(-1)[0]);
    const summary = `Расчёт готов. X₁(t₁) = ${finalEfficiency}.`;
    if (outside.length) {
        const labels = outside.map(({ id }) => symbol('X', id)).join(', ');
        status(`${summary} Выход за [0, 1]: ${labels}.`, 'warning');
    } else {
        status(summary, 'success');
    }
}

function recalculate() {
    clearTimeout(pending);
    if (!byId('system').hidden) renderSystem();
    try {
        applyResult(simulate(readOptions()));
        return true;
    } catch (error) {
        status(error.message, 'error');
        const warning = byId('state-stale');
        warning.hidden = false;
        warning.textContent = error.message + (result ? ' Показан предыдущий расчёт.' : '');
        if (!result) byId('state-status').textContent = '';
        return false;
    }
}

function configureInputs() {
    byId('expand-forcing').addEventListener('change', renderSystem);
    byId('parameters').addEventListener('input', markChanged);
    configureDisturbanceEditor();
    ['start', 'end'].forEach(id => byId(id).addEventListener('input', refreshDisturbances));
    stateSlider.addEventListener('input', () => selectTime(stateSlider.valueAsNumber));
    byId('run').addEventListener('click', () => {
        if (recalculate()) {
            activateTab(byId('state-tab'), true);
        }
    });
}

function resetDisturbanceEditor() {
    if (disturbanceMode.value === 'profile') {
        disturbanceInputs.forEach(({ bounds }, index) => {
            bounds.forEach(({ choice, input }, bound) => {
                choice.value = 'number';
                input.hidden = false;
                input.value = DEFAULT_DISTURBANCES[index][bound];
            });
        });
    } else {
        disturbancePolynomialInputs.forEach(({ inputs }, index) => {
            inputs.forEach((input, degree) => { input.value = DEFAULT_DISTURBANCE_POLYNOMIALS[index][degree]; });
        });
    }
}

function configureDisturbanceEditor() {
    const onChange = () => {
        markChanged();
        refreshDisturbances();
    };
    const syncMode = () => {
        const useProfiles = disturbanceMode.value === 'profile';
        byId('scaling-field').hidden = useProfiles;
        byId('disturbance-polynomials').hidden = useProfiles;
        byId('disturbance-profile-editor').hidden = !useProfiles;
        byId('disturbance-profile-formula').hidden = !useProfiles;
    };
    syncMode();
    disturbanceScaling.addEventListener('change', onChange);
    disturbanceMode.addEventListener('change', () => {
        syncMode();
        onChange();
    });
    byId('disturbance-rows').addEventListener('input', onChange);
    byId('disturbance-polynomials').addEventListener('input', onChange);
    byId('reset-disturbances').addEventListener('click', () => {
        resetDisturbanceEditor();
        onChange();
    });
}

configureEquations();
configureSeries();
configureDisturbanceChart();
configureTabs();
configureInputs();
for (const graph of [dynamics, disturbances]) connectLine(graph);
const resize = new ResizeObserver(entries => {
    for (const { target } of entries) {
        if (target === dynamics.canvas.parentElement) renderLine(dynamics);
        if (target === disturbances.canvas.parentElement) renderLine(disturbances);
        if (target === stateCanvas.parentElement && result) renderChart(currentState());
    }
});
for (const canvas of [dynamics.canvas, disturbances.canvas, stateCanvas]) resize.observe(canvas.parentElement);
refreshDisturbances();
recalculate();
