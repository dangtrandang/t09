import { createHash } from 'node:crypto';

export class DeterministicRng {
  constructor(readonly worldSeed: string) {}
  uint32(scope: string, key: string, index: number): number {
    const digest = createHash('sha256').update(`${this.worldSeed}\0${scope}\0${key}\0${index}`).digest();
    let state = digest.readUInt32LE(0);
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  next(scope: string, key: string, index: number): number { return this.uint32(scope,key,index) / 0x100000000; }
  int(min: number, max: number, scope: string, key: string, index: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) throw new RangeError('Invalid RNG integer range');
    return min + Math.floor(this.next(scope,key,index) * (max - min + 1));
  }
  pick<T>(values: readonly T[], scope: string, key: string, index: number): T {
    if (!values.length) throw new RangeError('Cannot pick from an empty list');
    return values[Math.floor(this.next(scope,key,index) * values.length)]!;
  }
}
