import assert from 'node:assert/strict';
import test from 'node:test';
import { describeSystem } from './system.js';
import { generateScenario } from './generator.js';
import { CROSSING_PRESET, STABLE_PRESET } from './model.js';
import {
    DEFAULT_DISTURBANCES, DEFAULT_DISTURBANCE_POLYNOMIALS, DEFAULT_UPPER_LIMITS, EQUATIONS, FIXED_FUNCTIONS, PRESETS,
    createCoefficients, createDisturbanceEvaluator, derivatives, disturbanceValue, disturbancesAt,
    resolveDisturbanceProfiles, simulate, UNIFORM_PRESET
} from './model.js';
import { drawLineChart, drawRadar, nearestIndex, radarScale } from './charts.js';

function options(overrides = {}) {
    return {
        start: 0,
        end: 1,
        outputStep: 0.05,
        initial: [...PRESETS[0].initial],
        normalizers: Array(14).fill(1),
        disturbanceProfiles: DEFAULT_DISTURBANCES,
        coefficients: createCoefficients(),
        ...overrides
    };
}

function closeTo(actual, expected, tolerance = 1e-10) {
    assert.ok(Math.abs(actual - expected) < tolerance, `Ожидалось ${expected}, получено ${actual}`);
}

test('Нумерация функций и нестандартные аргументы совпадают с Word', () => {
    const factors = EQUATIONS.flatMap(equation =>
        [equation.gain, ...equation.losses].flatMap(term => term.factors));
    const ids = [...new Set(factors.map(({ id }) => id))].sort((a, b) => a - b);
    assert.deepEqual(ids, Array.from({ length: 150 }, (_, index) => index + 1));
    assert.deepEqual(EQUATIONS[3].gain.factors.at(-1), { id: 56, variable: 1 });
    assert.deepEqual(EQUATIONS[6].gain.factors.map(({ variable }) => variable), [2, 4, 14]);
    assert.deepEqual(EQUATIONS[7].gain.factors.slice(0, 3).map(({ variable }) => variable), [1, 2, 3]);
    assert.deepEqual([...FIXED_FUNCTIONS], [1, 16, 67, 104]);
});

// Независимая запись правых частей по формулам Word. Здесь нет обхода EQUATIONS
// и не используются функции вычисления полиномов, производных или шагов RK4 из приложения.
function referenceRate(state, time, config) {
    const { coefficients, disturbancePolynomials, normalizers } = config;
    const poly = ([a, b, c, d], x) => a * x ** 3 + b * x ** 2 + c * x + d;
    const [a, b, c, d, e] = disturbancePolynomials.map(row => poly(row, time));
    const total = a + b + c + d + e;
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
    const product = (start, ids = all) => ids.reduce((value, id, i) =>
        value * poly(coefficients[start + i], state[id - 1]), 1);
    const reliability = product(43, [1, 2, 3, 4]) * product(49, [7, 8, 9, 10, 11, 12, 13, 1]);
    return [
        product(1) * (a + b + c) - d - e,
        product(15) * (a + b + c + d) - e,
        product(29) * (a + b + c + d) - e,
        reliability * e - (a + b + c + d + product(47, [5, 6])),
        product(57, [4, 6, 9, 10, 13]) * (a + b + d + e) - e,
        product(62) * (a + b) - e,
        product(76, [2, 4, 14]) - e,
        product(76, [1, 2, 3, 4, 6, 9, 10]) * (a + b + c) - a - b,
        product(83, [1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14]) * (d + e) - a - b - c,
        product(95, all.slice(0, 12)) * (a + b) / normalizers[9] - product(107, [13, 14]) * c,
        product(109, [1, 2, 3, 4, 8, 10, 12, 13, 14]) / normalizers[10] - product(118, [5, 6]) * total,
        product(120, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14]) * (a + d + e) - c,
        product(133, [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14]) - product(146, [9]) * total,
        product(147, [5, 7, 11, 13]) - total
    ].map((value, index) => index === 9 || index === 10 ? value : value / normalizers[index]);
}

// Метод Дормана — Принса пятого порядка на отдельной мелкой сетке.
function referenceStep(state, time, h, config) {
    const slopes = [];
    function stage(...weights) {
        return state.map((x, i) => x + h * weights.reduce((sum, w, j) => sum + w * slopes[j][i], 0));
    }
    const add = (fraction, ...weights) => slopes.push(referenceRate(stage(...weights), time + fraction * h, config));
    add(0);
    add(1 / 5, 1 / 5);
    add(3 / 10, 3 / 40, 9 / 40);
    add(4 / 5, 44 / 45, -56 / 15, 32 / 9);
    add(8 / 9, 19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729);
    add(1, 9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656);
    return stage(35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84);
}

test('Сверка 14 траекторий на всех шагах с независимым расчётом пятого порядка', t => {
    const defaults = DEFAULT_DISTURBANCE_POLYNOMIALS;
    const constant = v => Array(5).fill([0, 0, 0, v]);
    const cubic = a => [[a, 0.15, 0, 0.02], ...defaults.slice(1)];
    for (const disturbancePolynomials of [defaults, constant(0), constant(1), cubic(35), cubic(350)]) {
        const config = options({
            ...CROSSING_PRESET, coefficients: createCoefficients('calibrated'), disturbancePolynomials,
            end: disturbancePolynomials[0][0] === 350 ? 0.8 : 1
        });
        const { states } = simulate(config);
        let reference = config.initial;
        let error = 0;
        const steps = 4000;
        const stride = steps * config.outputStep;
        for (let i = 1; i <= steps * config.end; i++) {
            reference = referenceStep(reference, (i - 1) / steps, 1 / steps, config);
            if (i % stride !== 0) continue;
            const actual = states[i / stride];
            error = Math.max(error, ...reference.map((value, j) => Math.abs(value - actual[j])));
        }
        t.diagnostic(`Первый полином [${disturbancePolynomials[0]}], максимальное отклонение ${error}`);
        assert.ok(error < 2e-6);
    }
});

test('Индивидуальные кубические функции и нормировки совпадают с прямой записью всех уравнений', () => {
    const coefficients = createCoefficients().map((row, id) => FIXED_FUNCTIONS.has(id) ? row :
        [id / 2000, (id % 7) / 80, (id % 13) / 50, 0.73 + (id % 17) / 100]);
    const config = options({
        coefficients, disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS,
        normalizers: Array.from({ length: 14 }, (_, i) => 0.54 + 0.03 * i)
    });
    const state = Array.from({ length: 14 }, (_, i) => 0.14 + 0.05 * i);
    for (const time of [0, 0.19, 0.63, 1]) {
        const { evaluate } = createDisturbanceEvaluator(config);
        const actual = derivatives(state, evaluate(time), config.normalizers, coefficients);
        const expected = referenceRate(state, time, config);
        expected.forEach((value, i) => closeTo(actual[i], value, 1e-12));
    }
});

test('При сильных воздействиях шаг вывода не меняет траекторию в общих точках', () => {
    const config = options({
        ...CROSSING_PRESET, coefficients: createCoefficients('calibrated'),
        disturbancePolynomials: [35, 22, 10, 8, 70].map((a, i) => [a, ...DEFAULT_DISTURBANCE_POLYNOMIALS[i].slice(1)])
    });
    const fine = simulate({ ...config, outputStep: 0.01 });
    for (const outputStep of [0.02, 0.05, 0.1]) {
        const result = simulate({ ...config, outputStep });
        result.states.forEach((row, step) => {
            const index = Math.round(result.times[step] * 100);
            row.forEach((value, i) => closeTo(value, fine.states[index][i], 1e-8));
        });
    }
});

test('Каждое из пяти возмущений меняет результат, остальные входы сохраняются', () => {
    const config = options({
        ...CROSSING_PRESET, coefficients: createCoefficients('calibrated'),
        disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS
    });
    const baseline = simulate(config);
    for (let index = 0; index < 5; index++) {
        const disturbancePolynomials = config.disturbancePolynomials.map((row, i) =>
            i === index ? [35, ...row.slice(1)] : row);
        const result = simulate({ ...config, disturbancePolynomials });
        assert.deepEqual(result.states[0], baseline.states[0]);
        closeTo(result.disturbances.at(-1)[index], disturbancePolynomials[index].reduce((a, b) => a + b));
        result.disturbances.forEach((row, step) => row.forEach((value, j) => {
            if (j !== index) assert.equal(value, baseline.disturbances[step][j]);
        }));
        assert.ok(result.states.at(-1).some((value, j) => Math.abs(value - baseline.states.at(-1)[j]) > 0.1));
    }
});

test('Интеграл полинома учитывает и отрицательную часть внутри шага', () => {
    const disturbancePolynomials = [[0, -1e8, 6e5, -899], ...Array(4).fill([0, 0, 0, 0])];
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1]);
    const config = options({ disturbancePolynomials, coefficients, end: 0.01 });
    const result = simulate(config);
    assert.deepEqual(result.times, [0, 0.01]);
    closeTo(result.states[1][0] - config.initial[0], -100 / 3 + 30 - 8.99);
});

test('Автоматический масштаб различает выбросы с обеих сторон диапазона', () => {
    const ordinary = radarScale([{ values: [0.2, 0.8] }], 'auto');
    assert.equal(ordinary.ticks.length, 6);
    const scale = radarScale([{ values: [-4.38, -1, 1, 2.36] }], 'auto');
    assert.ok(scale.fraction(-4.38) < scale.fraction(-1));
    assert.ok(scale.fraction(1) < scale.fraction(2.36));
    assert.ok(scale.ticks.some(tick => tick.value === 0));
});

test('В модели сохранены знаки возмущений и область применения нормировки', () => {
    const constantFunctions = createCoefficients().map(() => [0, 0, 0, 1]);
    const disturbances = [0.11, 0.22, 0.33, 0.44, 0.55];
    const rates = derivatives(PRESETS[0].initial, disturbances, Array(14).fill(2), constantFunctions);
    const expected = [-0.165, 0.275, 0.275, -0.775, 0.385, -0.11, 0.225, 0.165, 0.165,
        -0.165, -1.15, 0.385, -0.325, -0.325];
    rates.forEach((value, index) => closeTo(value, expected[index]));
});

test('В X₅ эффект ζ₅ входит и в произведение, и как отдельное вычитание', () => {
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1]);
    coefficients[57] = [0, 0, 0, 0.25];
    const rates = derivatives(PRESETS[0].initial, [0, 0, 0, 0, 0.6], Array(14).fill(1), coefficients);
    closeTo(rates[4], 0.25 * 0.6 - 0.6);
});

test('Словесные и числовые оценки образуют общий числовой профиль', () => {
    for (const [level, value] of [['none', 0], ['low', 0.15], ['medium', 0.5], ['high', 0.85], ['maximum', 1]]) {
        closeTo(disturbanceValue(level), value);
    }
    const assessments = [['none', 'low'], [0.2, 'medium'], [0.05, 'high'], [0, 0.1], ['none', 'low']];
    const profiles = resolveDisturbanceProfiles(assessments);
    const mid = disturbancesAt(profiles, 0.5);
    closeTo(mid[0], 0.0375);
    const fromAssessments = simulate(options({ disturbanceProfiles: assessments }));
    const fromNumbers = simulate(options({ disturbanceProfiles: profiles }));
    assert.deepEqual(fromAssessments, fromNumbers);
    fromAssessments.disturbances[10].forEach((value, index) => closeTo(value, mid[index]));
});

function assertDemoTrajectories(states, name) {
    assert.ok(states.every(row => row.length === 14 && row.every(value => value >= 0 && value <= 1)),
        `Выход за [0, 1] в сценарии «${name}»`);
    const directions = [[1, -1], [2, 1], [4, -1], [5, 1]];
    for (const [id, direction] of directions) {
        assert.ok(states.slice(1).every((state, index) => direction * (state[id - 1] - states[index][id - 1]) > 0),
            `Нарушено направление X${id} в сценарии «${name}»`);
    }
}

test('Готовые профили сохраняют диапазон и разнонаправленную динамику во всех сценариях', () => {
    for (const { name, initial } of PRESETS) {
        const result = simulate(options({ initial, outputStep: 0.01 }));
        assert.equal(result.times.length, 101);
        assert.deepEqual(result.states[0], initial);
        assertDemoTrajectories(result.states, name);
        assert.deepEqual(result.disturbances, result.times.map(time => disturbancesAt(DEFAULT_DISTURBANCES, time)));
    }
});

test('Каждый из пяти профилей нелинеен и остаётся внутри заданных границ', () => {
    const samples = Array.from({ length: 181 }, (_, index) => disturbancesAt(DEFAULT_DISTURBANCES, index / 180));
    DEFAULT_DISTURBANCES.forEach(([minimum, maximum], index) => {
        const values = samples.map(sample => sample[index]);
        assert.ok(values.every(value => value >= minimum && value <= maximum));
        closeTo(Math.min(...values), minimum);
        closeTo(Math.max(...values), maximum);
        const change = values.at(-1) - values[0];
        assert.ok(values.some((value, sampleIndex) =>
            Math.abs(value - (values[0] + change * sampleIndex / (values.length - 1))) > 0.001));
    });
    const constantBounds = Array(5).fill([0.3, 0.3]);
    assert.deepEqual(disturbancesAt(constantBounds, 0.37), Array(5).fill(0.3));
});

test('Все пять стандартных возмущений положительны при t = 0 в обоих режимах', () => {
    for (const settings of [
        { disturbanceProfiles: DEFAULT_DISTURBANCES },
        { disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS }
    ]) {
        const { evaluate } = createDisturbanceEvaluator(settings);
        const initial = evaluate(0);
        assert.equal(initial.length, 5);
        assert.ok(initial.every(value => value > 0));
        closeTo(initial[3], 0.02);
        closeTo(evaluate(1)[3], 0.14);
    }
});

test('Стандартные полиномы сохраняют диапазон и разнонаправленную динамику во всех сценариях', () => {
    const disturbancePolynomials = DEFAULT_DISTURBANCE_POLYNOMIALS;
    const { evaluate } = createDisturbanceEvaluator({ disturbancePolynomials });
    for (const { initial, name } of PRESETS) {
        const result = simulate(options({ initial, disturbancePolynomials, outputStep: 0.01 }));
        assertDemoTrajectories(result.states, name);
        assert.deepEqual(result.disturbances, result.times.map(evaluate));
    }
});

test('Индивидуальные максимумы сохраняются и допускают превышение в рассчитанной траектории', () => {
    const config = options({ disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS });
    const baseline = simulate(config);
    assert.equal(new Set(baseline.upperLimits).size, 14);
    const index = 6;
    const peak = baseline.states[10][index];
    assert.ok(baseline.states[0][index] < DEFAULT_UPPER_LIMITS[index]);
    assert.ok(peak > DEFAULT_UPPER_LIMITS[index]);
    assert.ok(baseline.states.at(-1)[index] < DEFAULT_UPPER_LIMITS[index]);

    const upperLimits = [...DEFAULT_UPPER_LIMITS];
    upperLimits[index] = 0.6;
    const edited = simulate({ ...config, upperLimits });
    assert.deepEqual(edited.states, baseline.states);
    assert.equal(edited.upperLimits[index], 0.6);
    upperLimits[index] = 1.1;
    assert.equal(edited.upperLimits[index], 0.6);
    assert.throws(() => simulate({ ...config, upperLimits }), /14 максимальных значений от 0 до 1/);
});

test('Полином вычисляется по фактическому времени на промежуточных шагах RK4', () => {
    const disturbancePolynomials = [[0.05, 0, 0, 0], ...Array(4).fill([0, 0, 0, 0])];
    const start = 2;
    const end = 2.3;
    const { evaluate } = createDisturbanceEvaluator({ start, end, disturbancePolynomials });
    closeTo(evaluate(start)[0], 0.4);
    closeTo(evaluate(2.15)[0], 0.05 * 2.15 ** 3);
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1]);
    const result = simulate(options({ start, end, coefficients, disturbancePolynomials }));
    const integral = 0.05 * (end ** 4 - start ** 4) / 4;
    closeTo(result.states.at(-1)[13], result.states[0][13] + (end - start) - integral);
    assert.deepEqual(result.disturbances, result.times.map(evaluate));
    const extended = createDisturbanceEvaluator({ start, end: 3, disturbancePolynomials });
    closeTo(extended.evaluate(3)[0], 1.35);
});

test('Внутренние экстремумы полиномов сохраняются без изменения значений', () => {
    for (const polynomial of [[0, -4, 4, 0.1], [0.1, 4, -4, 0.8]]) {
        const disturbancePolynomials = [polynomial, ...Array(4).fill([0, 0, 0, 0])];
        const { evaluate, cuts } = createDisturbanceEvaluator({ disturbancePolynomials });
        assert.equal(cuts.length, 1);
        assert.ok(evaluate(cuts[0])[0] > 1 || evaluate(cuts[0])[0] < 0);
    }
    const disturbancePolynomials = [[0, 0, NaN, 0], ...Array(4).fill([0, 0, 0, 0])];
    assert.throws(() => createDisturbanceEvaluator({ disturbancePolynomials }), /четыре числовых коэффициента/);
});

test('Большие коэффициенты допускают полный расчёт с общими для графика и решателя значениями ζ', () => {
    const cubic = [35, 22, 10, 8];
    const disturbancePolynomials = DEFAULT_DISTURBANCE_POLYNOMIALS.map((row, i) =>
        i < cubic.length ? [cubic[i], ...row.slice(1)] : row);
    const { evaluate } = createDisturbanceEvaluator({ disturbancePolynomials });
    closeTo(evaluate(0.5)[0], 35 * 0.5 ** 3 + 0.15 * 0.5 ** 2 + 0.02);
    const atEnd = evaluate(1);
    closeTo(atEnd[0], 35.17);
    closeTo(atEnd[1], 21.58);
    assert.ok(atEnd[1] > atEnd[2] && atEnd[2] > atEnd[3] && atEnd[3] > atEnd[4]);
    const result = simulate(options({ disturbancePolynomials }));
    assert.equal(result.times.at(-1), 1);
    assert.deepEqual(result.disturbances, result.times.map(evaluate));
    assert.ok(result.states.every(row => row.every(Number.isFinite)));
});

test('Отрицательный полином сохраняет нулевые и неотрицательные возмущения без сдвига', () => {
    const disturbancePolynomials = [[0, 0, 4, -2], [0, 0, 0, 0.4], ...Array(3).fill([0, 0, 0, 0])];
    const { evaluate } = createDisturbanceEvaluator({ disturbancePolynomials });
    assert.deepEqual(evaluate(0), [-2, 0.4, 0, 0, 0]);
    assert.deepEqual(evaluate(1), [2, 0.4, 0, 0, 0]);
});

test('Нулевой множитель возмущения отключает слагаемое с большими коэффициентами', () => {
    const coefficients = createCoefficients();
    coefficients[2] = [0, 0, 0, 1e308];
    coefficients[3] = [0, 0, 0, 1e308];
    const rates = derivatives(PRESETS[0].initial, [0, 0, 0, 0.2, 0.3], Array(14).fill(1), coefficients);
    closeTo(rates[0], -0.5);
});

test('Решатель уменьшает шаг для быстрого затухания при больших коэффициентах', () => {
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1]);
    coefficients[144] = [0, 0, -1000, 0];
    const disturbancePolynomials = Array(5).fill([0, 0, 0, 0]);
    const result = simulate(options({ end: 0.01, coefficients, disturbancePolynomials }));
    closeTo(result.states.at(-1)[12], result.states[0][12] * Math.exp(-10), 1e-8);
});

test('На фиксированной шкале пять колец и только графические координаты ограничены единицей', () => {
    const values = [-0.3, 0.62, 1.4];
    const scale = radarScale([{ values }], 'fixed');
    assert.deepEqual(scale.ticks.map(tick => tick.value), [0, 0.2, 0.4, 0.6, 0.8, 1]);
    assert.deepEqual(values.map(scale.fraction), [0, 0.62, 1]);
    assert.deepEqual(values, [-0.3, 0.62, 1.4]);
});

test('Демонстрационные сценарии стартуют в пределах и расходятся по ходу расчёта', () => {
    for (const disturbancePolynomials of [undefined, DEFAULT_DISTURBANCE_POLYNOMIALS]) {
        const coefficients = createCoefficients('calibrated');
        const config = options({ coefficients, disturbancePolynomials, outputStep: 0.01 });
        const stable = simulate({ ...config, ...STABLE_PRESET });
        const crossing = simulate({ ...config, ...CROSSING_PRESET });
        assert.deepEqual(stable.upperLimits, crossing.upperLimits);
        const exceeded = row => row.flatMap((v, i) => v > stable.upperLimits[i] ? [i + 1] : []);
        assert.ok(stable.states.every(row => exceeded(row).length === 0));
        assert.deepEqual(exceeded(crossing.states[0]), []);
        assert.deepEqual(exceeded(crossing.states.at(-1)), [2, 7, 10]);
    }
});

test('Подбор кубических полиномов проверяет результат и сохраняет исходные параметры', async () => {
    const config = options({ ...CROSSING_PRESET, disturbancePolynomials: DEFAULT_DISTURBANCE_POLYNOMIALS });
    const before = structuredClone(config);
    for (const goal of ['stable', 'crossing']) {
        const { coefficients, result } = await generateScenario(config, goal, () => 0.5);
        for (const id of FIXED_FUNCTIONS) assert.deepEqual(coefficients[id], [0, 0, 0, 1]);
        assert.ok(coefficients[2][0] > 0);
        assert.deepEqual(result, simulate({ ...config, coefficients }));
        assert.ok(result.states.flat().every(value => value >= 0 && value <= 1));
        const exceeded = row => row.some((value, i) => value > result.upperLimits[i]);
        if (goal === 'stable') assert.ok(!result.states.some(exceeded));
        else assert.ok(exceeded(result.states.at(-1)));
    }
    assert.deepEqual(config, before);
    await assert.rejects(generateScenario(options({ upperLimits: Array(14).fill(0) }), 'stable'), /превышения/);
});

test('Адаптивная шкала учитывает только видимые контуры и сохраняет исходные числа', () => {
    const series = [{ values: [0.5, 0.5] }, { values: [0.6, 0.4] }];
    const adaptive = radarScale(series);
    closeTo(adaptive.fraction(0.4), 0);
    closeTo(adaptive.fraction(0.5), 0.5);
    closeTo(adaptive.fraction(0.6), 1);
    closeTo(radarScale(series, 'absolute').fraction(0.4), 0.4);
    closeTo(radarScale(series.slice(0, 1)).fraction(0.5), 0.5);
    assert.equal(radarScale([...series, { values: [0.9, 0.8] }]).max, 0.9);
    assert.deepEqual(series[1].values, [0.6, 0.4]);
});

test('Калибровка сохраняет фиксированные функции и диапазон для обоих режимов возмущений', () => {
    const coefficients = createCoefficients('calibrated');
    for (const id of FIXED_FUNCTIONS) assert.deepEqual(coefficients[id], [0, 0, 0, 1]);
    assert.deepEqual(UNIFORM_PRESET.initial, Array(14).fill(0.5));
    for (const { initial, name } of PRESETS) {
        for (const disturbancePolynomials of [undefined, DEFAULT_DISTURBANCE_POLYNOMIALS]) {
            const config = options({ initial, coefficients, disturbancePolynomials, outputStep: 0.01 });
            const { states } = simulate(config);
            assert.ok(states.flat().every(value => value >= 0 && value <= 1), name);
            if (initial !== UNIFORM_PRESET.initial) continue;
            for (const index of [25, 50, 75, 100]) {
                const row = states[index];
                assert.ok(row.filter(value => value > 0.5).length >= 5);
                assert.ok(row.filter(value => value < 0.5).length >= 5);
                assert.ok(Math.max(...row) - Math.min(...row) > 0.12);
            }
        }
    }
});

test('Лепестковая диаграмма использует фактические знаки и конечные координаты при выбросах', () => {
    const texts = [];
    const points = [];
    const context = {
        setTransform() {}, beginPath() {}, closePath() {}, stroke() {}, arc() {}, setLineDash() {},
        fillText(text) { texts.push(text); },
        moveTo(...point) { points.push(point); },
        lineTo(...point) { points.push(point); }
    };
    const canvas = {
        getBoundingClientRect: () => ({ width: 400, height: 350 }),
        getContext: () => context
    };
    const series = [
        { values: [-1e308, 25, 1e308], color: '#000' },
        { values: [0.2, 0.5, 0.9], color: '#777' }
    ];
    assert.equal(drawRadar(canvas, ['X1', 'X2', 'X3'], series).logarithmic, true);
    assert.ok(points.flat().every(Number.isFinite));
    assert.ok(texts.includes('0') && texts.includes('-1,0e+308') && texts.includes('1,0e+308'));
    assert.equal(drawRadar(canvas, ['X1', 'X2', 'X3'], series.slice(1)).logarithmic, false);
});

test('Решатель воспроизводит аналитическое решение при квадратичном возмущении', () => {
    const disturbanceProfiles = [[0, 0.8], [0, 0], [0, 0], [0, 0], [0, 0]];
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1]);
    const normalizers = Array(14).fill(2);
    const start = 2;
    const end = 3.03;
    const duration = end - start;
    const result = simulate(options({ start, end, outputStep: 0.2,
        coefficients, disturbanceProfiles, normalizers }));
    assert.equal(result.times[0], start);
    assert.equal(result.times.at(-1), end);
    assert.equal(result.times.length, 7);
    const initial = result.states[0][13];
    closeTo(result.states.at(-1)[13], initial + duration * (1 - 0.8 / 3) / 2);
    closeTo(disturbancesAt(disturbanceProfiles, 0.25)[0], 0.05);
    assert.deepEqual(result.disturbances,
        result.times.map(time => disturbancesAt(disturbanceProfiles, (time - start) / duration)));
});

test('Редактируемые коэффициенты меняют траекторию, фиксированные остаются равны 1', () => {
    const baseline = simulate(options());
    const coefficients = createCoefficients();
    coefficients[1] = [9, 8, 7, 6];
    assert.deepEqual(simulate(options({ coefficients })).states, baseline.states);
    coefficients[2] = [0, 0, 0, 2];
    assert.notEqual(simulate(options({ coefficients })).states.at(-1)[0], baseline.states.at(-1)[0]);
});

test('Недопустимые параметры, чрезмерная сетка и потеря устойчивости диагностируются', () => {
    assert.throws(() => simulate(options({ start: 1 })), /начало < конец/);
    assert.throws(() => simulate(options({ initial: Array(14).fill(-1) })), /начальных значений/);
    assert.throws(() => simulate(options({ normalizers: Array(14).fill(0) })), /положительных нормировочных/);
    assert.throws(() => simulate(options({ disturbanceProfiles: Array(5).fill([0, 2]) })), /число от 0 до 1/);
    assert.throws(() => resolveDisturbanceProfiles([[0, 1]]), /пяти возмущений/);
    assert.throws(() => resolveDisturbanceProfiles(Array(5).fill(['unknown', 0])), /число от 0 до 1/);
    assert.throws(() => resolveDisturbanceProfiles(Array(5).fill(['high', 'low'])), /Нижняя граница/);
    assert.throws(() => simulate(options({ coefficients: [] })), /четыре числовых коэффициента/);
    assert.throws(() => simulate(options({ outputStep: 1e-9 })), /точек вывода/);
    assert.throws(() => simulate(options({ end: 2000, outputStep: 10 })), /шагов интегрирования/);
    const coefficients = createCoefficients().map(() => [0, 0, 0, 1e308]);
    assert.throws(() => simulate(options({ coefficients })), /потерял численную устойчивость/);
});

test('На неравномерной сетке состояние выбирается по ближайшему времени', () => {
    assert.equal(nearestIndex([0, 0.1, 0.2, 0.21], 0.206), 3);
    assert.equal(nearestIndex([0, 0.1, 0.2, 0.21], 0.08), 1);
    assert.equal(nearestIndex([0, 0.2], 0), 0);
});

test('Подписи всех 14 траекторий помещаются на узком графике даже при совпадающих концах', () => {
    const printed = [];
    const segments = [];
    const context = {
        setTransform() {}, save() {}, restore() {}, setLineDash() {},
        beginPath() {}, stroke() {},
        moveTo(x, y) { this.start = { x, y }; },
        lineTo(x, y) { segments.push({ from: this.start, to: { x, y }, color: this.strokeStyle }); },
        measureText(text) { return { width: text.length * 8 }; },
        fillText(text, x, y) { printed.push({ text, x, y, color: this.fillStyle }); }
    };
    const width = 300;
    const canvas = {
        getBoundingClientRect: () => ({ width, height: 336 }),
        getContext: () => context
    };
    const series = Array.from({ length: 14 }, (_, index) => ({
        label: `X${index + 1}`, color: `color-${index}`, values: [0.4 + index / 100, 0.6]
    }));
    const { top, right, bottom } = drawLineChart(canvas, [0, 1], series, { labelSeries: true });
    const labels = printed.filter(({ text }) => text.startsWith('X'));
    assert.deepEqual(labels.map(({ text }) => text), series.map(({ label }) => label));
    labels.forEach(({ text, color, x, y }, index) => {
        assert.equal(color, series[index].color);
        assert.ok(x > right && x + context.measureText(text).width <= width);
        assert.ok(y >= top && y <= bottom);
        if (index > 0) assert.ok(y - labels[index - 1].y >= 19);
        assert.ok(segments.some(segment =>
            segment.color === color && segment.from.x === right && segment.to.y === y + 3));
    });
});

test('Ось графика возмущений адаптируется к значениям за пределами [0, 1]', () => {
    const printed = [];
    const appliedDashes = [];
    const context = {
        setTransform() {}, save() {}, restore() {}, translate() {}, rotate() {},
        beginPath() {}, stroke() {}, moveTo() {}, lineTo() {},
        setLineDash(dash) { appliedDashes.push(dash); },
        measureText(text) { return { width: text.length * 8 }; },
        fillText(text, x, y) { printed.push({ text, x, y }); }
    };
    const canvas = {
        getBoundingClientRect: () => ({ width: 1000, height: 390 }),
        getContext: () => context
    };
    const series = [
        { label: 'ζ₁', color: '#181818', dash: [], values: [0.02, 0.17] },
        { label: 'ζ₅', color: '#626262', dash: [7, 4], values: [0.34, 0.12] }
    ];
    const { top, bottom, left, right } = drawLineChart(canvas, [2, 4], series, {
        unitGrid: true, labelSeries: true
    });
    const valueLabels = printed.filter(({ x }) => x === left - 8);
    assert.equal(valueLabels.length, 9);
    assert.deepEqual(valueLabels[0], { text: '0', x: left - 8, y: bottom });
    assert.deepEqual(valueLabels.at(-1), { text: '0,4', x: left - 8, y: top });
    assert.deepEqual(printed.filter(({ x }) => x > right).map(({ text }) => text), ['ζ₁', 'ζ₅']);
    assert.ok(printed.some(({ text }) => text === 'Значение ζ'));
    assert.ok(printed.some(({ text }) => text === '4'));
    assert.deepEqual(appliedDashes, [[], [7, 4], []]);

    printed.length = 0;
    series[1].values[0] = 1;
    const fullScale = drawLineChart(canvas, [2, 4], series, { unitGrid: true, labelSeries: true });
    const fullLabels = printed.filter(({ x }) => x === fullScale.left - 8);
    assert.equal(fullLabels.at(-1).text, '1,2');

    printed.length = 0;
    const narrowSeries = [{ ...series[0], values: [0.163, 0.167] }];
    const zoom = drawLineChart(canvas, [2, 4], narrowSeries, { unitGrid: true, zoomY: true, labelSeries: true });
    const zoomLabels = printed.filter(({ x }) => x === zoom.left - 8);
    assert.deepEqual(zoomLabels[0], { text: '0,161', x: zoom.left - 8, y: zoom.bottom });
    assert.deepEqual(zoomLabels.at(-1), { text: '0,169', x: zoom.left - 8, y: zoom.top });
    assert.deepEqual(narrowSeries[0].values, [0.163, 0.167]);

    printed.length = 0;
    const wide = drawLineChart(canvas, [2, 4], [{ ...series[0], values: [-2, 3] }], { unitGrid: true });
    const labels = printed.filter(({ x }) => x === wide.left - 8);
    assert.ok(Number(labels[0].text.replace(',', '.')) <= -2);
    assert.ok(Number(labels.at(-1).text.replace(',', '.')) >= 3);

    printed.length = 0;
    const constantSeries = [{ ...series[0], values: [1, 1] }];
    const constant = drawLineChart(canvas, [2, 4], constantSeries, { unitGrid: true, zoomY: true });
    const constantLabels = printed.filter(({ x }) => x === constant.left - 8);
    assert.ok(constantLabels.length > 1);
    assert.equal(constantLabels.at(-1).text, '1,002');
});

test('Система подставляет начальное время, полиномы и профили всех возмущений', () => {
    const input = options({ start: 2, end: 4, upperLimits: DEFAULT_UPPER_LIMITS });
    input.initial[6] = 0.32;
    input.coefficients[76] = [-1, 0, 0.5, -2];
    const system = describeSystem(input);
    assert.equal(system.rows.length, 14);
    assert.equal(system.initial.length, 14);
    assert.equal(system.initial[6], 'X₇(2) = 0,32');
    assert.equal(system.forcing[0], 's(t) = (t − 2) / (4 − 2)');
    assert.ok(system.rows[6].includes('(−X₂³ + 0,5 · X₂ − 2)'));
    assert.ok(system.rows[7].includes('(−X₁³ + 0,5 · X₁ − 2)'));
    assert.ok(system.rows[6].includes('0,02 + (0,136 − 0,02) · (sin²(π · s(t) − π/6))'));
    assert.ok(describeSystem(input, false).rows[6].endsWith('− (ζ₅(t))'));
});

test('Система подставляет полином возмущения напрямую', () => {
    const input = options({
        upperLimits: DEFAULT_UPPER_LIMITS,
        disturbancePolynomials: Array.from({ length: 5 }, () => [0, 0, 3, -1])
    });
    assert.equal(describeSystem(input).forcing[0], 'ζ₁(t) = 3 · t − 1');
    assert.ok(describeSystem(input).rows[6].endsWith('− (3 · t − 1)'));
    input.coefficients[76][0] = NaN;
    assert.throws(() => describeSystem(input));
});
