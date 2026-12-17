import { DISTURBANCES, EQUATIONS, FIXED_FUNCTIONS, createDisturbanceEvaluator,
    resolveDisturbanceBounds, validate } from './model.js';

const subscript = number => String(number).replace(/\d/g, digit => '₀₁₂₃₄₅₆₇₈₉'[Number(digit)]);
export const symbol = (name, id) => name + subscript(id);
export const formulaNumber = value => String(value).replace('.', ',');
const forcingName = index => symbol('ζ', index + 1) + '(t)';

export function profileExpression(bounds, shape) {
    const [lower, upper] = resolveDisturbanceBounds(bounds).map(formulaNumber);
    return lower === upper ? lower : `${lower} + (${upper} − ${lower}) · (${shape})`;
}

function polynomial(row, variable) {
    const powers = [variable + '³', variable + '²', variable, ''];
    let expression = '';
    row.forEach((value, index) => {
        if (!value) return;
        const power = powers[index];
        const magnitude = formulaNumber(Math.abs(value));
        if (expression) expression += value < 0 ? ' − ' : ' + ';
        else if (value < 0) expression = '−';
        expression += power && magnitude === '1' ? power : [magnitude, power].filter(Boolean).join(' · ');
    });
    return expression || '0';
}

function forcingExpressions(options) {
    const { disturbanceProfiles, disturbancePolynomials } = options;
    const { scales } = createDisturbanceEvaluator(options);
    if (!disturbancePolynomials) {
        return DISTURBANCES.map(({ shapeFormula }, i) => profileExpression(disturbanceProfiles[i], shapeFormula));
    }
    return disturbancePolynomials.map((row, i) => {
        let value = polynomial(row, 't');
        if (scales[i]) {
            const { lower, upper, offset } = scales[i];
            const shift = offset ? ' + ' + formulaNumber(-offset) : '';
            value = `(${value}${shift}) / (${formulaNumber(upper)} − (${formulaNumber(lower)}))`;
        }
        return `min(1; max(0; ${value}))`;
    });
}

function formatTerm({ factors, disturbances }, { coefficients, forcing }) {
    const parts = [];
    for (const { id, variable } of factors) {
        if (FIXED_FUNCTIONS.has(id)) continue;
        const value = polynomial(coefficients[id], symbol('X', variable));
        if (value !== '1') parts.push(`(${value})`);
    }
    if (disturbances.length) {
        const sum = disturbances.map(id => forcing[id - 1]).join(' + ');
        parts.push(`(${sum})`);
    }
    return parts.join(' · ') || '1';
}

function formatEquation({ id, gain, losses, normalizeLoss }, context) {
    const positive = formatTerm(gain, context);
    const negative = losses.map(term => formatTerm(term, context)).join(' − ');
    const divisor = context.normalizers[id - 1];
    let rhs = `${positive} − ${negative}`;
    if (divisor !== 1) {
        const denominator = formulaNumber(divisor);
        rhs = normalizeLoss ? `[${rhs}] / ${denominator}` : `${positive} / ${denominator} − ${negative}`;
    }
    return `d${symbol('X', id)}/dt = ${rhs}`;
}

export function describeSystem(options, expand = true) {
    validate(options);
    const start = formulaNumber(options.start);
    const end = formulaNumber(options.end);
    const expressions = forcingExpressions(options);
    const forcing = expressions.map((value, i) => `${forcingName(i)} = ${value}`);
    if (!options.disturbancePolynomials) forcing.unshift(`s(t) = (t − ${start}) / (${end} − ${start})`);
    const context = { ...options, forcing: expand ? expressions : expressions.map((_, i) => forcingName(i)) };
    return {
        interval: `t ∈ [${start}; ${end}],  Xᵢ = Xᵢ(t)`,
        initial: options.initial.map((value, i) => `${symbol('X', i + 1)}(${start}) = ${formulaNumber(value)}`),
        forcing,
        rows: EQUATIONS.map(equation => formatEquation(equation, context))
    };
}
