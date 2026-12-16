import { createCoefficients, FIXED_FUNCTIONS, simulate } from './model.js';

const MAX_ATTEMPTS = 32;

function candidateCoefficients({ initial, upperLimits, start, end }, goal, random) {
    // У X₇ три множителя. Оцениваем их произведение с учётом типичного вычитаемого ζ₅.
    // Итог принимаем только после расчёта всей траектории с фактическими возмущениями.
    const gap = upperLimits[6] - initial[6];
    const change = goal === 'crossing' ? gap + 0.02 + random() * 0.07 : gap * random() * 0.75;
    const factor = Math.cbrt(Math.max(0, change / (end - start) + 0.09));
    const gainScale = goal === 'stable' ? 0.93 + random() * 0.04 : 0.95 + random() * 0.055;
    return createCoefficients('calibrated').map((row, id) => {
        if (!id || FIXED_FUNCTIONS.has(id)) return row;
        const a = 0.005 + 0.025 * random();
        const b = 0.005 + 0.02 * random();
        const c = row[2] + (random() - 0.5) * 0.025;
        const anchor = id >= 76 && id <= 78 ? factor : (row[3] + row[2] / 2) * gainScale;
        const d = anchor - a / 8 - b / 4 - c / 2;
        return [a, b, c, d].map(value => Number(value.toFixed(6)));
    });
}

function matchesGoal({ states, upperLimits }, goal) {
    const exceeded = row => row.some((value, i) => value > upperLimits[i]);
    if (states.some(row => row.some(value => !Number.isFinite(value) || value < 0 || value > 1))) return false;
    return goal === 'crossing' ? exceeded(states.at(-1)) : !states.some(exceeded);
}

export async function generateScenario(options, goal, random = Math.random) {
    if (options.initial.some((value, index) => value > options.upperLimits[index])) {
        throw new Error('В начале уже есть превышения. Измените начальные значения или пределы.');
    }
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const coefficients = candidateCoefficients(options, goal, random);
        const result = simulate({ ...options, coefficients });
        if (matchesGoal(result, goal)) return { coefficients, result, attempt };
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    throw new Error('Не удалось подобрать функции за 32 попытки. Проверьте пределы и возмущения.');
}
