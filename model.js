export const INDICATORS = [
    ['Эффективность хранилища', 'Эффективность функционирования хранилища данных'],
    ['Качество ПО', 'Качество программного обеспечения'],
    ['Корректность ПО', 'Корректность программного обеспечения'],
    ['Надёжность ПО', 'Надёжность программного обеспечения'],
    ['Доступность ПО', 'Доступность программного обеспечения'],
    ['Интенсивное использование', 'Возможность интенсивного использования ПО'],
    ['Прослеживаемость ПО', 'Прослеживаемость программного обеспечения'],
    ['Функциональная полнота', 'Функциональная полнота программного обеспечения'],
    ['Последовательность работ', 'Обеспечение требуемой последовательности работ при проектировании хранилища'],
    ['Практичность ПО', 'Практичность программного обеспечения'],
    ['Устойчивость к ошибкам', 'Устойчивость ПО к ошибкам данных'],
    ['Эффективность транзакций', 'Эффективность выполнения транзакций'],
    ['Мотивация персонала', 'Степень мотивации персонала, эксплуатирующего хранилище'],
    ['Удобство тестирования', 'Удобство тестирования программного обеспечения']
].map(([short, description], index) => ({ id: index + 1, short, description }));

export const DEFAULT_UPPER_LIMITS = [
    // Демонстрационные пределы в порядке X₁–X₁₄.
    0.94, 0.75, 0.87, 0.92, 0.81, 0.60, 0.625, 0.71, 0.54, 0.66, 0.90, 0.83, 0.47, 0.58
];

const PHASE = Math.PI / 6;
const SINE_MIN = Math.sin(0.5);
const SINE_SPAN = Math.sin(1) + SINE_MIN;

export const DISTURBANCES = [
    {
        description: 'Увеличение количества источников новых данных для интеграции с данными хранилища',
        shapeFormula: 's(t)²',
        bounds: [0.02, 0.17],
        shape: time => time ** 2
    },
    {
        description: 'Частота изменения периодов сдачи финансовой отчётности предприятия',
        shapeFormula: 'cos²(1,5 · π · s(t) − π/6)',
        bounds: [0.02, 0.15],
        shape: time => Math.cos(1.5 * Math.PI * time - PHASE) ** 2
    },
    {
        description: 'Сокращение квалифицированной поддержки вендора из-за ужесточения санкций',
        shapeFormula: '[sin(sin(π · s(t) − π/6)) + sin(0,5)] / [sin(1) + sin(0,5)]',
        bounds: [0.01, 0.05],
        shape: time => (Math.sin(Math.sin(Math.PI * time - PHASE)) + SINE_MIN) / SINE_SPAN
    },
    {
        description: 'Рост интенсивности перехода на решения Open Source при развитии хранилища данных',
        shapeFormula: '0,8 · s(t) + 0,2 · s(t)²',
        bounds: [0, 0.12],
        shape: time => time * (0.8 + 0.2 * time)
    },
    {
        description: 'Увеличение количества новых стандартов при реализации решений Open Source',
        shapeFormula: 'sin²(π · s(t) − π/6)',
        bounds: [0.02, 0.136],
        shape: time => Math.sin(Math.PI * time - PHASE) ** 2
    }
];

export const DEFAULT_DISTURBANCES = DISTURBANCES.map(({ bounds }) => bounds);
export const DEFAULT_DISTURBANCE_POLYNOMIALS = [
    [0, 0.15, 0, 0.02],
    [0.55, -0.70, 0.18, 0.10],
    [0, -0.085, 0.105, 0.01],
    [0, 0.024, 0.096, 0],
    [-0.4125, 0.55, -0.11, 0.066]
];

// В документе функции принадлежности не заданы. Здесь используются демонстрационные нечёткие числа.
export const DISTURBANCE_LEVELS = [
    { id: 'none', label: 'Отсутствует', triangle: [0, 0, 0] },
    { id: 'low', label: 'Слабое', triangle: [0, 0.15, 0.30] },
    { id: 'medium', label: 'Умеренное', triangle: [0.25, 0.50, 0.75] },
    { id: 'high', label: 'Сильное', triangle: [0.70, 0.85, 1] },
    { id: 'maximum', label: 'Предельное', triangle: [1, 1, 1] }
];

export function disturbanceValue(assessment) {
    if (typeof assessment === 'number') {
        return assessment;
    }
    const level = DISTURBANCE_LEVELS.find(({ id }) => id === assessment);
    if (!level) {
        return NaN;
    }
    const [left, peak, right] = level.triangle;
    return (left + peak + right) / 3;
}

export function resolveDisturbanceBounds([lower, upper]) {
    const minimum = disturbanceValue(lower);
    const maximum = disturbanceValue(upper);
    if (!isUnitValue(minimum) || !isUnitValue(maximum)) {
        throw new Error('Для каждой границы выберите оценку или введите число от 0 до 1.');
    }
    if (minimum > maximum) {
        throw new Error('Нижняя граница возмущения должна быть не больше верхней.');
    }
    return [minimum, maximum];
}

export function resolveDisturbanceProfiles(profiles) {
    if (!Array.isArray(profiles) || profiles.length !== DISTURBANCES.length ||
        !profiles.every(profile => Array.isArray(profile) && profile.length === 2)) {
        throw new Error('Для каждого из пяти возмущений нужны нижняя и верхняя границы.');
    }
    return profiles.map(resolveDisturbanceBounds);
}

const ALL = INDICATORS.map(({ id }) => id);
const sum = (...indices) => ({ factors: [], disturbances: indices });

function product(firstFunction, variables, disturbances = []) {
    const factors = variables.map((variable, offset) => ({ id: firstFunction + offset, variable }));
    return { factors, disturbances };
}

// Каждая строка задаёт положительный член и вычитаемые члены одного уравнения.
// В X₁₀ и X₁₁ нормировочный множитель в источнике стоит перед первым членом без общих скобок.
export const EQUATIONS = [
    [product(1, ALL, [1, 2, 3]), [sum(4), sum(5)]],
    [product(15, ALL, [1, 2, 3, 4]), [sum(5)]],
    [product(29, ALL, [1, 2, 3, 4]), [sum(5)]],
    [product(43, [1, 2, 3, 4], [5]), [sum(1, 2, 3, 4), product(47, [5, 6])]],
    [product(57, [4, 6, 9, 10, 13], [1, 2, 4, 5]), [sum(5)]],
    [product(62, ALL, [1, 2]), [sum(5)]],
    [product(76, [2, 4, 14]), [sum(5)]],
    [product(76, [1, 2, 3, 4, 6, 9, 10], [1, 2, 3]), [sum(1), sum(2)]],
    [product(83, [1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14], [4, 5]), [sum(1), sum(2), sum(3)]],
    [product(95, ALL.slice(0, 12), [1, 2]), [product(107, [13, 14], [3])], false],
    [product(109, [1, 2, 3, 4, 8, 10, 12, 13, 14]), [product(118, [5, 6], ALL.slice(0, 5))], false],
    [product(120, ALL.filter(id => id !== 12), [1, 4, 5]), [sum(3)]],
    [product(133, ALL.filter(id => id !== 9)), [product(146, [9], ALL.slice(0, 5))]],
    [product(147, [5, 7, 11, 13]), [sum(1, 2, 3, 4, 5)]]
].map(([gain, losses, normalizeLoss = true], index) => ({
    id: index + 1, gain, losses, normalizeLoss
}));

// В X₄ после f₄₆ идут f₄₉…f₅₆, причём аргумент f₅₆ в Word — X₁.
EQUATIONS[3].gain.factors.push(...product(49, [7, 8, 9, 10, 11, 12, 13, 1]).factors);

export const FIXED_FUNCTIONS = new Set([1, 16, 67, 104]);
export const FUNCTION_COUNT = 150;
export const COEFFICIENTS = [3, 2, 1, 0];

// Последний номер функции в группе, наклон и свободный член, по порядку f₁…f₁₅₀.
const CALIBRATION = [
    [14, 0.02, 0.84],
    [28, 0.02, 0.97],
    [42, 0.04, 0.90],
    [46, 0.02, 0.98],
    [48, 0.10, 0.14],
    [56, 0.02, 0.98],
    [61, 0.04, 0.85],
    [75, 0.02, 0.93],
    [78, 0.10, 0.61],
    [82, 0.10, 0.85],
    [94, 0.03, 0.91],
    [106, 0.02, 0.96],
    [108, 0.10, 0.42],
    [117, 0.04, 0.68],
    [119, 0.10, 0.56],
    [132, 0.02, 0.95],
    [143, 0.02, 0.94],
    [144, -2, 2],
    [145, 0.02, 0.94],
    [146, 0.10, 0.32],
    [150, 0.10, 0.60]
];

export function defaultCoefficients(id, profile = 'original') {
    if (FIXED_FUNCTIONS.has(id)) {
        return [0, 0, 0, 1];
    }
    if (profile === 'calibrated') {
        const [, slope, constant] = CALIBRATION.find(([last]) => id <= last);
        return [0, 0, slope, constant];
    }
    // Демонстрационные настройки положительных вкладов в качество и доступность.
    if (id >= 15 && id <= 28) {
        return [0, 0, 0.025, 0.96];
    }
    if (id >= 57 && id <= 61) {
        return [0, 0, 0.04, 0.85];
    }
    if (id === 47 || id === 48) {
        return [0, 0, 0.1, 0.25];
    }
    return [0, 0, 0.15, 0.38];
}

export function createCoefficients(profile) {
    return Array.from({ length: FUNCTION_COUNT + 1 }, (_, id) => defaultCoefficients(id, profile));
}

const BASE = [0.64, 0.68, 0.73, 0.69, 0.76, 0.59, 0.61, 0.67, 0.63, 0.65, 0.60, 0.71, 0.66, 0.62];

export const UNIFORM_PRESET = { name: 'Равный старт · 0,5', initial: INDICATORS.map(() => 0.5) };

// Оба эксперимента используют один набор пределов.
const DEMO_LIMITS = DEFAULT_UPPER_LIMITS.map((limit, index) => index === 12 ? 0.80 : limit);
export const STABLE_PRESET = {
    name: 'Стабильное функционирование',
    initial: [0.78, 0.44, 0.69, 0.52, 0.62, 0.34, 0.26, 0.56, 0.39, 0.29, 0.72, 0.48, 0.23, 0.47],
    upperLimits: DEMO_LIMITS
};
export const CROSSING_PRESET = {
    name: 'Выход за пределы',
    initial: [0.78, 0.67, 0.69, 0.52, 0.62, 0.34, 0.51, 0.56, 0.39, 0.59, 0.72, 0.48, 0.23, 0.47],
    upperLimits: DEMO_LIMITS
};

export const PRESETS = [
    { name: 'Базовый', initial: BASE },
    {
        name: 'Высокая готовность',
        initial: [0.82, 0.83, 0.85, 0.87, 0.90, 0.76, 0.74, 0.82, 0.79, 0.78, 0.77, 0.84, 0.78, 0.77]
    },
    {
        name: 'Низкая готовность',
        initial: [0.44, 0.46, 0.50, 0.48, 0.54, 0.39, 0.43, 0.48, 0.47, 0.42, 0.40, 0.46, 0.49, 0.45]
    },
    {
        name: 'Повышенная нагрузка',
        initial: [0.62, 0.68, 0.73, 0.64, 0.71, 0.43, 0.61, 0.67, 0.63, 0.65, 0.56, 0.51, 0.66, 0.62]
    },
    {
        name: 'Развитие хранилища',
        initial: [0.59, 0.63, 0.68, 0.64, 0.72, 0.56, 0.62, 0.51, 0.52, 0.66, 0.59, 0.68, 0.71, 0.60]
    },
    UNIFORM_PRESET,
    STABLE_PRESET,
    CROSSING_PRESET
];

export function disturbancesAt(profiles, fraction) {
    const time = Math.max(0, Math.min(1, fraction));
    return profiles.map(([minimum, maximum], index) => {
        const weight = DISTURBANCES[index].shape(time);
        return Math.max(minimum, Math.min(maximum, minimum + (maximum - minimum) * weight));
    });
}

function polynomialValue([a, b, c, d], x) {
    return ((a * x + b) * x + c) * x + d;
}

function stationaryPoints([a, b, c]) {
    // Нормировка коэффициентов производной предотвращает переполнение дискриминанта.
    const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), 1);
    const quadratic = 3 * (a / scale);
    const linear = 2 * (b / scale);
    const constant = c / scale;
    if (quadratic === 0) {
        return linear === 0 ? [] : [-constant / linear];
    }
    const discriminant = linear ** 2 - 4 * quadratic * constant;
    if (discriminant < 0) {
        return [];
    }
    const root = -(linear + (linear < 0 ? -1 : 1) * Math.sqrt(discriminant)) / 2;
    return root === 0 ? [0] : [root / quadratic, constant / root];
}

function disturbancePolynomialBounds(coefficients, index, { start, end }) {
    if (!Array.isArray(coefficients) || coefficients.length !== 4 || !coefficients.every(Number.isFinite)) {
        throw new Error(`Введите четыре числовых коэффициента для ζ${index + 1}.`);
    }
    const extrema = stationaryPoints(coefficients)
        .filter(time => time > start && time < end)
        .sort((left, right) => left - right);
    const points = [start, ...extrema, end];
    const values = points.map(time => polynomialValue(coefficients, time));
    if (!values.every(Number.isFinite)) {
        throw new Error(`Значения полинома ζ${index + 1} слишком велики для численного расчёта.`);
    }
    return { lower: Math.min(...values), upper: Math.max(...values), points };
}

// Между соседними экстремумами полином монотонен. Разделяем шаги в точках входа
// в насыщение, иначе даже уточнение RK4 может целиком пропустить узкий импульс.
function saturationPoints(row, points) {
    const cuts = [];
    for (let i = 1; i < points.length; i++) {
        for (const level of [0, 1]) {
            let left = points[i - 1];
            let right = points[i];
            const start = polynomialValue(row, left);
            const end = polynomialValue(row, right);
            if (level <= Math.min(start, end) || level >= Math.max(start, end)) continue;
            for (let iteration = 0; iteration < 64; iteration++) {
                const mid = left + (right - left) / 2;
                if (mid === left || mid === right) break;
                if ((polynomialValue(row, mid) < level) === (start < level)) left = mid;
                else right = mid;
            }
            cuts.push(left + (right - left) / 2);
        }
    }
    return cuts;
}

function scaleDisturbance(value, scale) {
    if (scale) {
        const { lower, upper, offset } = scale;
        const span = upper - lower;
        if (Number.isFinite(span)) {
            value = (value - offset) / span;
        } else {
            const divisor = Math.max(-lower, upper);
            value = (value / divisor - offset / divisor) / (upper / divisor - lower / divisor);
        }
    }
    return Math.max(0, Math.min(1, value));
}

export function createDisturbanceEvaluator(options) {
    const { start = 0, end = 1, disturbanceProfiles, disturbancePolynomials, scaling = 'shared' } = options;
    if (disturbancePolynomials === undefined) {
        const profiles = resolveDisturbanceProfiles(disturbanceProfiles);
        const evaluate = time => disturbancesAt(profiles, (time - start) / (end - start));
        return { evaluate, scales: [], cuts: [] };
    }
    if (!Array.isArray(disturbancePolynomials) || disturbancePolynomials.length !== DISTURBANCES.length) {
        throw new Error('Задайте пять полиномов возмущений.');
    }
    const bounds = disturbancePolynomials.map((row, index) => disturbancePolynomialBounds(row, index, { start, end }));
    const independent = scaling === 'independent';
    const cuts = new Set();
    bounds.forEach(({ points, lower, upper }, index) => {
        for (const time of points.slice(1, -1)) cuts.add(time);
        if (independent && (lower < 0 || upper > 1)) {
            for (const time of saturationPoints(disturbancePolynomials[index], points)) cuts.add(time);
        }
    });
    const scales = independent ? bounds.map(() => null) : sharedScales(bounds);
    const evaluate = time => {
        const boundedTime = Math.max(start, Math.min(end, time));
        return disturbancePolynomials.map((row, index) =>
            scaleDisturbance(polynomialValue(row, boundedTime), scales[index]));
    };
    return { evaluate, scales, bounds, cuts: [...cuts].sort((a, b) => a - b) };
}

function sharedScales(bounds) {
    const lower = Math.min(0, ...bounds.map(bound => bound.lower));
    const upper = Math.max(1, ...bounds.map(bound => bound.upper));
    const tolerance = 16 * Number.EPSILON;
    const needsScaling = lower < -tolerance || upper > 1 + tolerance;
    return bounds.map(bound => needsScaling ? { lower, upper, offset: Math.min(0, bound.lower) } : null);
}

function evaluateTerm(term, state, disturbances, coefficients) {
    const disturbance = term.disturbances.length
        ? term.disturbances.reduce((value, index) => value + disturbances[index - 1], 0)
        : 1;
    if (disturbance === 0) {
        return 0;
    }
    return term.factors.reduce((value, { id, variable }) =>
        value * polynomialValue(coefficients[id], state[variable - 1]), disturbance);
}

export function derivatives(state, disturbances, normalizers, coefficients) {
    return EQUATIONS.map(({ gain, losses, normalizeLoss }, index) => {
        const positive = evaluateTerm(gain, state, disturbances, coefficients);
        const negative = losses.reduce((value, term) =>
            value + evaluateTerm(term, state, disturbances, coefficients), 0);
        const divisor = normalizers[index];
        return normalizeLoss ? (positive - negative) / divisor : positive / divisor - negative;
    });
}

function rk4Step(state, time, step, rate) {
    const shifted = (slope, amount) => state.map((value, index) => value + amount * slope[index]);
    const a = rate(time, state);
    const b = rate(time + step / 2, shifted(a, step / 2));
    const c = rate(time + step / 2, shifted(b, step / 2));
    const d = rate(time + step, shifted(c, step));
    return state.map((value, index) => value + step *
        (a[index] / 6 + b[index] / 3 + c[index] / 3 + d[index] / 6));
}

const MAX_OUTPUTS = 10000;
const MAX_INTERNAL_STEPS = 100000;
const INNER_STEP = 0.01;
const ABSOLUTE_TOLERANCE = 1e-9;
const RELATIVE_TOLERANCE = 1e-7;

function isUnitValue(value) {
    return Number.isFinite(value) && value >= 0 && value <= 1;
}

export function validate({ start, end, outputStep, initial, normalizers, upperLimits, coefficients }) {
    if (![start, end, outputStep].every(Number.isFinite) || start < 0 || end <= start || outputStep <= 0) {
        throw new Error('Укажите 0 ≤ начало < конец и положительный шаг вывода.');
    }
    if (initial.length !== INDICATORS.length || !initial.every(isUnitValue)) {
        throw new Error('Укажите 14 начальных значений от 0 до 1.');
    }
    if (!Array.isArray(upperLimits) || upperLimits.length !== INDICATORS.length || !upperLimits.every(isUnitValue)) {
        throw new Error('Укажите 14 максимальных значений от 0 до 1.');
    }
    if (normalizers.length !== INDICATORS.length ||
        !normalizers.every(value => Number.isFinite(value) && value > 0)) {
        throw new Error('Укажите 14 положительных нормировочных значений.');
    }
    if (coefficients.length !== FUNCTION_COUNT + 1 ||
        !coefficients.slice(1).every(row => row.length === 4 && row.every(Number.isFinite))) {
        throw new Error('Укажите четыре числовых коэффициента для каждой функции.');
    }
}

function outputTimes(start, end, step) {
    const count = Math.ceil((end - start) / step);
    if (count > MAX_OUTPUTS) {
        throw new Error('Слишком много точек вывода. Увеличьте шаг или сократите интервал.');
    }
    const times = [start];
    for (let index = 1; index < count; index++) {
        const time = start + index * step;
        const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(time), Math.abs(end));
        if (time > times.at(-1) && end - time > tolerance) {
            times.push(time);
        }
    }
    return [...times, end];
}

function refinedStep(state, time, duration, rate) {
    const coarse = rk4Step(state, time, duration, rate);
    const half = rk4Step(state, time, duration / 2, rate);
    const fine = rk4Step(half, time + duration / 2, duration / 2, rate);
    const accurate = fine.every((value, index) => {
        const tolerance = ABSOLUTE_TOLERANCE + RELATIVE_TOLERANCE * Math.max(Math.abs(value), Math.abs(state[index]));
        return Number.isFinite(value) && Math.abs(value - coarse[index]) / 15 <= tolerance;
    });
    return accurate ? fine : null;
}

function integrateInterval(state, { start, end, count, rate, budget }) {
    const maximumStep = (end - start) / count;
    let step = maximumStep;
    let time = start;
    while (time < end) {
        const nextTime = Math.min(end, time + step);
        if (nextTime <= time || budget.remaining-- <= 0) {
            throw new Error(`Расчёт потерял численную устойчивость при t = ${time}. Сократите интервал.`);
        }
        const duration = nextTime - time;
        const nextState = refinedStep(state, time, duration, rate);
        if (nextState) {
            state = nextState;
            time = nextTime;
            step = Math.min(maximumStep, duration * 2);
        } else {
            step = duration / 2;
        }
    }
    return state;
}

export function simulate(options) {
    const { start, end, outputStep, initial, normalizers, coefficients, upperLimits = DEFAULT_UPPER_LIMITS } = options;
    validate({ ...options, upperLimits });
    const { evaluate: evaluateDisturbances, cuts } = createDisturbanceEvaluator(options);
    const times = outputTimes(start, end, outputStep);
    const grid = [...new Set([...times, ...cuts])].sort((a, b) => a - b);
    const subdivisions = grid.slice(1).map((time, index) =>
        Math.max(1, Math.ceil((time - grid[index]) / INNER_STEP - 1e-10)));
    if (subdivisions.reduce((sum, count) => sum + count, 0) > MAX_INTERNAL_STEPS) {
        throw new Error('Слишком много шагов интегрирования. Сократите интервал моделирования.');
    }
    const effectiveCoefficients = coefficients.map((row, id) =>
        FIXED_FUNCTIONS.has(id) ? defaultCoefficients(id) : row);
    const rate = (time, state) => derivatives(state, evaluateDisturbances(time), normalizers, effectiveCoefficients);
    const states = [initial.slice()];
    const budget = { remaining: MAX_INTERNAL_STEPS };
    let state = states[0];
    subdivisions.forEach((count, index) => {
        const end = grid[index + 1];
        state = integrateInterval(state, { start: grid[index], end, count, rate, budget });
        if (end === times[states.length]) states.push(state);
    });
    return {
        times, states, normalizers: normalizers.slice(), upperLimits: upperLimits.slice(),
        disturbances: times.map(evaluateDisturbances)
    };
}
