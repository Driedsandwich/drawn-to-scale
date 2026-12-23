const oneDecimal = new Intl.NumberFormat('en', {
  useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1,
});

export function compact(value: number, precision = 5): string {
  const rounded = Number(value.toPrecision(precision));
  return Math.abs(rounded) >= 1e6 || (rounded !== 0 && Math.abs(rounded) < 1e-3)
    ? rounded.toExponential()
    : String(rounded);
}

export function factorLabel(value: number): string {
  return value >= 1e6 ? value.toExponential(1) : oneDecimal.format(value);
}

function decimal(value: string) {
  const [significand, exponent = '0'] = value.split('e');
  const [whole, fraction = ''] = significand.split('.');
  return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
}

function agreesWithFactor(drawn: string, data: string, factor: string): boolean {
  const a = decimal(drawn);
  const b = decimal(data);
  const rounded = decimal(factor);
  const shift = a.exponent - b.exponent - rounded.exponent;
  const numerator = 2n * a.digits * 10n ** BigInt(Math.max(0, shift));
  const denominator = b.digits * 10n ** BigInt(Math.max(0, -shift));
  // Check the half-unit rounding bounds for the printed decimals without binary floating-point ties.
  const twiceFactor = 2n * rounded.digits;
  const lowerScale = factor.startsWith('1.0e') ? 10n : 1n;
  return numerator * lowerScale >= (twiceFactor * lowerScale - 1n) * denominator &&
    numerator < (twiceFactor + 1n) * denominator;
}

export function factorEquation(drawnRatio: number, dataRatio: number, factor: number): string {
  const result = factorLabel(factor);
  const percent = (ratio: number, precision: number) => {
    if (Number.isFinite(ratio * 100)) return compact(ratio * 100, precision);
    const [digits, exponent] = ratio.toExponential(precision - 1).split('e');
    return `${Number(digits)}e${Number(exponent) + 2}`;
  };
  for (let precision = 3; precision <= 17; precision++) {
    const drawn = percent(drawnRatio, precision);
    const data = percent(dataRatio, precision);
    if (agreesWithFactor(drawn, data, result)) {
      return `${drawn}% ÷ ${data}% = ${result}`;
    }
  }
  // At a rounding boundary, the nearest decimal percentages can both round
  // toward the other result. Round the last percentage places outward.
  const adjacent = (ratio: number, step: bigint) => {
    const { digits, exponent } = decimal(ratio.toExponential(5));
    const shifted = `${digits + step}e${exponent + 2}`;
    return Number.isFinite(Number(shifted)) ? compact(Number(shifted), 7) : shifted;
  };
  for (const step of [1n, -1n]) {
    const drawn = adjacent(drawnRatio, step);
    const data = adjacent(dataRatio, -step);
    if (agreesWithFactor(drawn, data, result)) return `${drawn}% ÷ ${data}% = ${result}`;
  }
  return `${percent(drawnRatio, 17)}% ÷ ${percent(dataRatio, 17)}% = ${result}`;
}
