const LANCZOS_COEFFS = [
  0.9999999999998099,
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
];

export function lgamma(z) {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  const x = z - 1;
  let acc = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i += 1) acc += LANCZOS_COEFFS[i] / (x + i);
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(acc);
}

function lbeta(a, b) {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

function betaCf(a, b, x) {
  const maxIter = 200;
  const eps = 3e-14;
  const fpMin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

export function regIncompleteBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta(a, b));
  if (x < (a + 1) / (a + b + 2)) return (bt * betaCf(a, b, x)) / a;
  return 1 - (bt * betaCf(b, a, 1 - x)) / b;
}

function betaPdf(x, a, b) {
  if (x <= 0) return a === 1 ? Math.exp(-lbeta(a, b)) : 0;
  if (x >= 1) return b === 1 ? Math.exp(-lbeta(a, b)) : 0;
  return Math.exp((a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - lbeta(a, b));
}

function rawBetaExceed(a1, b1, a0, b0, steps = 512) {
  const h = 1 / steps;
  const integrand = (x) => betaPdf(x, a1, b1) * regIncompleteBeta(x, a0, b0);
  if (a1 < 1 || b1 < 1) {
    let mid = 0;
    for (let i = 0; i < steps; i += 1) mid += integrand((i + 0.5) * h);
    return h * mid;
  }
  let sum = integrand(0) + integrand(1);
  for (let i = 1; i < steps; i += 1) {
    sum += (i % 2 === 1 ? 4 : 2) * integrand(i * h);
  }
  return (h / 3) * sum;
}

export function twoSidedBetaCompare(treatmentPasses, treatmentTrials, controlPasses, controlTrials, { threshold = 0.95, priorAlpha = 1, priorBeta = 1 } = {}) {
  const a1 = priorAlpha + Math.max(0, treatmentPasses);
  const b1 = priorBeta + Math.max(0, treatmentTrials - treatmentPasses);
  const a0 = priorAlpha + Math.max(0, controlPasses);
  const b0 = priorBeta + Math.max(0, controlTrials - controlPasses);
  const qForward = rawBetaExceed(a1, b1, a0, b0);
  const qReverse = rawBetaExceed(a0, b0, a1, b1);
  const probTreatmentBetter = Math.min(1, Math.max(0, 0.5 * (qForward + (1 - qReverse))));
  const probTreatmentWorse = Math.min(1, Math.max(0, 1 - probTreatmentBetter));
  const verdict =
    probTreatmentBetter >= threshold
      ? "TREATMENT_BETTER"
      : probTreatmentWorse >= threshold
        ? "TREATMENT_WORSE"
        : "NULL";
  return {
    verdict,
    probTreatmentBetter,
    probTreatmentWorse,
    threshold,
    posteriorTreatment: [a1, b1],
    posteriorControl: [a0, b0],
  };
}
