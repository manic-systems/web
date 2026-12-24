import type { Point } from './birds/util';

export const SPAN = 500;
const PIN = 45;
const SAG = 67; // height of the quadratic control point below the pins
const SETTLE_MS = 800;
const SPREAD = 145;

export const WIRE_PATH = `M0 ${PIN} Q${SPAN / 2} ${PIN + SAG} ${SPAN} ${PIN}`;

export function wireHeight(x: number) {
  const t = x / SPAN;
  return PIN + 2 * SAG * t * (1 - t);
}

interface Anchor extends Point {
  node: SVGGElement;
}

// Work in SVG units relative to the left pole. Each anchor carries its bird,
// so moving the anchor and drawing the wire through it keeps the feet planted.
export class Wire {
  private impacts: { x: number; strength: number; start: number }[] = [];

  constructor(
    private path: SVGPathElement,
    private anchors: Anchor[],
  ) {}

  bounce(x: number, strength: number, now: number) {
    this.impacts.push({ x, strength, start: now });
  }

  reset() {
    this.impacts = [];
    this.path.setAttribute('d', WIRE_PATH);
    for (const { node } of this.anchors) node.style.removeProperty('translate');
  }

  draw(now: number) {
    if (!this.impacts.length) return false;
    this.impacts = this.impacts.filter(({ start }) => now - start < SETTLE_MS);
    if (!this.impacts.length) {
      this.reset();
      return false;
    }

    let path = `M0 ${PIN}`;
    let left = 0;
    let top = PIN;
    function segment(x: number, y: number) {
      // Scaling the sag by the squared span preserves the resting curvature.
      const sag = SAG * ((x - left) / SPAN) ** 2;
      path += ` Q${(left + x) / 2} ${(top + y) / 2 + sag} ${x} ${y}`;
      left = x;
      top = y;
    }

    for (const { node, x, y } of this.anchors) {
      let offset = 0;
      for (const impact of this.impacts) {
        const t = (now - impact.start) / SETTLE_MS;
        const d = (x - impact.x) / SPREAD;
        offset += impact.strength * Math.sin(4 * Math.PI * t) * (1 - t) ** 2 * Math.exp(-d * d);
      }
      node.style.translate = `0 ${offset}px`;
      segment(x, y + offset);
    }
    segment(SPAN, PIN);
    this.path.setAttribute('d', path);
    return true;
  }
}
