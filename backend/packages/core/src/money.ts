export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
export const VAT_RATE = 0.15; // Saudi VAT, the one tax rule kept in a single place
export const vatOf = (net: number, rate = VAT_RATE): number => round2(net * rate);
export const sum = (xs: number[]): number => round2(xs.reduce((a, b) => a + b, 0));
