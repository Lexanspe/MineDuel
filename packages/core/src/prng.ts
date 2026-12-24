/**
 * Deterministic cyrb128 hash + sfc32 PRNG.
 * Pure, dependency-free, identical across JS runtimes.
 */
export function hashSeed(seed: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

export interface Prng {
  /** Uniform float in [0, 1). */
  nextFloat(): number;
  /** Uniform integer in [0, max). */
  nextInt(max: number): number;
  /** Deterministic in-place Fisher-Yates shuffle. */
  shuffle<T>(arr: T[]): T[];
}

export function createPrng(seed: string): Prng {
  let [a, b, c, d] = hashSeed(seed);

  const nextUint32 = (): number => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };

  const nextFloat = (): number => nextUint32() / 4294967296;

  const nextInt = (max: number): number => {
    if (!Number.isInteger(max) || max <= 0) {
      throw new RangeError(`nextInt max must be a positive integer, got ${max}`);
    }
    return Math.floor(nextFloat() * max);
  };

  const shuffle = <T>(arr: T[]): T[] => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
    return arr;
  };

  return { nextFloat, nextInt, shuffle };
}

export function deriveSubSeed(seed: string, label: string | number): string {
  return `${seed}::${label}`;
}
