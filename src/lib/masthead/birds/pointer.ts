import type { Pointer } from './flock';
import { distance, type Point } from './util';

// Both mastheads measure distances in lettering dots (four sprite pixels).
export const CURIOUS_AFTER_MS = 1500;
const PERSONAL_SPACE = 3;
const AVOID_RADIUS = 8;

export function startled(centre: Point, pointer: Pointer | null, napping: boolean, scale = 1) {
  const radius = (napping ? 4 : 6) * scale;
  return pointer && pointer.idleMs < 200 && distance(centre, pointer) < radius;
}

export function curious(centre: Point, pointer: Pointer) {
  const d = distance(centre, pointer);
  return pointer.idleMs > CURIOUS_AFTER_MS && d > PERSONAL_SPACE && d < 16;
}

export function canApproach(currentGap: number, nextGap: number) {
  return nextGap >= PERSONAL_SPACE && nextGap < currentGap - 1;
}

export function avoidPointer(offset: Point, centre: Point, pointer: Point, dt: number) {
  const d = distance(centre, pointer);
  if (d > 0 && d < AVOID_RADIUS) {
    const push = ((AVOID_RADIUS - d) / AVOID_RADIUS) * dt * 0.03;
    offset.x += ((centre.x - pointer.x) / d) * push;
    offset.y += ((centre.y - pointer.y) / d) * push;
  }
}
