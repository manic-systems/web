import { Wire } from '../wire';
import { avoidPointer, canApproach, CURIOUS_AFTER_MS, curious, startled } from './pointer';
import { FLAP, type Frame, HEIGHT, SUB } from './sprites';
import { between, distance, type Point, pick } from './util';

const DOT = 3 * SUB; // SVG units per lettering dot
const SCARE_SCALE = 0.6;
const MAX_BIRDS = 7;
const VISIT_GAP_MS = [2300, 9500];
const IDLE_MS = [2500, 12000];
const POSES: Frame[] = ['look', 'look', 'peck', 'stretch', 'preenA', 'nap'];
const HOP_CHANCE = 0.23;
const DOUBLE_HOP_CHANCE = 0.25;
const CROUCH_MS = 90;
const FLIGHT_HEIGHT = 110;

type Trip = 'arrive' | 'depart' | 'flee';

interface Flight {
  kind: 'flight';
  trip: Trip;
  start: number;
  duration: number;
  beat: number;
  dx: number;
  avoid: Point;
  offset: Point;
}

interface Hop {
  kind: 'hop';
  to: Spot;
  start: number;
  duration: number;
  height: number;
  repeat: boolean;
}

interface Perched {
  kind: 'perched';
  pose: Frame;
  next: number;
  curiousAt: number;
  hopDirection?: number;
}

type State =
  | { kind: 'empty' | 'reserved' }
  | Perched
  | { kind: 'startled'; next: number }
  | Flight
  | Hop;

interface Spot extends Point {
  index: number;
  node: SVGGElement;
  sprite: SVGUseElement;
  onWire: boolean;
  initial: number;
  centre: Point;
  state: State;
}

function setFrame(sprite: SVGUseElement, frame: Frame) {
  const href = `#bird-${frame}`;
  if (sprite.getAttribute('href') !== href) sprite.setAttribute('href', href);
}

function readSpot(node: SVGGElement, index: number): Spot {
  const { e: x, f: y } = node.transform.baseVal.getItem(0).matrix;
  const sprite = node.querySelector('use');
  if (!sprite) throw new Error('Missing perch sprite');
  return {
    index,
    node,
    sprite,
    x,
    y,
    onWire: node.hasAttribute('data-wire'),
    initial: Number(node.dataset.facing),
    centre: { x: x / DOT, y: y / DOT - HEIGHT / 2 },
    state: { kind: 'empty' },
  };
}

// One sprite per possible seat. A hop reserves its destination until the
// source hands off the bird. Flights and hops share the wire's frame clock.
export class WireFlock {
  private spots: Spot[];
  private wire: Wire;
  private pointer: (Point & { since: number }) | null = null;
  private nextFlight = Infinity;
  private last = 0;
  private frame = 0;
  private timer = 0;
  private motion = matchMedia('(prefers-reduced-motion: no-preference)');

  constructor(
    private stage: SVGGElement,
    path: SVGPathElement,
  ) {
    this.spots = Array.from(stage.querySelectorAll<SVGGElement>('[data-facing]'), readSpot);
    this.wire = new Wire(
      path,
      this.spots.filter((spot) => spot.onWire),
    );
    const root = stage.ownerSVGElement;
    root?.addEventListener('pointermove', (event) => this.track(event));
    const forget = () => {
      this.pointer = null;
    };
    root?.addEventListener('pointerleave', forget);
    root?.addEventListener('pointercancel', forget);
    window.addEventListener('blur', forget);
    window.addEventListener('scroll', forget);
    this.motion.addEventListener('change', () => this.reset());
    this.reset();
  }

  private reset() {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pointer = null;
    this.wire.reset();
    const now = performance.now();
    for (const spot of this.spots) {
      spot.sprite.style.removeProperty('--facing');
      spot.sprite.style.removeProperty('scale');
      if (spot.initial) this.perch(spot, now + between([500, 8000]));
      else this.vacate(spot);
    }
    if (!this.motion.matches) return;
    this.launch(pick(this.spots.filter((spot) => !spot.onWire)), 'arrive', now);
    this.last = now;
    this.wake();
  }

  private track(event: PointerEvent) {
    if (!this.motion.matches || event.pointerType === 'touch') return;
    const matrix = this.stage.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const now = performance.now();
    this.pointer = { x: p.x / DOT, y: p.y / DOT, since: now };
    const moving = { ...this.pointer, idleMs: 0 };
    for (const spot of this.spots) {
      const { state } = spot;
      if (state.kind !== 'perched') continue;
      if (startled(spot.centre, moving, state.pose === 'nap', SCARE_SCALE)) {
        spot.state = { kind: 'startled', next: now + between([50, 230]) };
      } else {
        state.curiousAt = now + CURIOUS_AFTER_MS + between([50, 700]);
      }
    }
    this.wake();
  }

  private approach(spot: Spot, now: number) {
    const { pointer } = this;
    if (!pointer) return false;
    const idleMs = now - pointer.since;
    if (!curious(spot.centre, { ...pointer, idleMs })) return false;
    const direction = Math.sign(pointer.x - spot.centre.x);
    if (!direction) return false;
    spot.sprite.style.setProperty('--facing', String(direction));
    const next = this.spots[spot.index + direction];
    if (!next || !canApproach(distance(spot.centre, pointer), distance(next.centre, pointer))) {
      return false;
    }
    return this.hop(spot, direction, now, false);
  }

  private vacate(spot: Spot) {
    spot.state = { kind: 'empty' };
    spot.sprite.style.visibility = 'hidden';
    spot.sprite.style.removeProperty('translate');
  }

  private perch(spot: Spot, next: number, hopDirection?: number) {
    spot.state = { kind: 'perched', pose: 'perched', next, curiousAt: Infinity, hopDirection };
    spot.sprite.style.visibility = 'visible';
    spot.sprite.style.removeProperty('translate');
    setFrame(spot.sprite, 'perched');
  }

  private stir(spot: Spot, state: Perched, now: number) {
    if (now < state.curiousAt && now < state.next) return;
    state.curiousAt = Infinity;
    if (state.pose === 'perched' && this.approach(spot, now)) return;
    if (now < state.next) return;
    if (state.hopDirection) {
      if (!this.hop(spot, state.hopDirection, now, false)) this.perch(spot, now + between(IDLE_MS));
      return;
    }
    if (state.pose !== 'perched') return this.perch(spot, now + between(IDLE_MS));
    if (Math.random() < HOP_CHANCE) {
      const direction = pick([-1, 1]);
      const repeat = Math.random() < DOUBLE_HOP_CHANCE;
      if (this.hop(spot, direction, now, repeat) || this.hop(spot, -direction, now, repeat)) return;
    }
    state.pose = pick(POSES);
    state.next = now + (state.pose === 'nap' ? between([4000, 9500]) : between([350, 1400]));
    setFrame(spot.sprite, state.pose);
  }

  private hop(from: Spot, direction: number, now: number, repeat: boolean) {
    const to = this.spots[from.index + direction];
    if (to?.state.kind !== 'empty' || from.onWire !== to.onWire) return false;
    to.state = { kind: 'reserved' };
    from.sprite.style.setProperty('--facing', String(direction));
    from.state = {
      kind: 'hop',
      to,
      repeat,
      start: now + CROUCH_MS,
      duration: between([240, 330]),
      height: from.onWire ? between([10, 16]) : between([18, 22]),
    };
    return true;
  }

  private jump(from: Spot, hop: Hop, now: number) {
    const { sprite } = from;
    const { to, start, duration, height } = hop;
    if (now < start) {
      sprite.style.scale = `1 ${1 - 0.26 * (1 - (start - now) / CROUCH_MS)}`;
      return;
    }
    sprite.style.removeProperty('scale');
    const t = (now - start) / duration;
    if (t < 1) {
      const x = (to.x - from.x) * t;
      const y = (to.y - from.y) * t - 4 * height * t * (1 - t);
      setFrame(sprite, 'hop');
      sprite.style.translate = `${x}px ${y}px`;
      return;
    }
    this.vacate(from);
    const direction = to.index - from.index;
    to.sprite.style.setProperty('--facing', String(direction));
    const wait = hop.repeat ? between([130, 320]) : between(IDLE_MS);
    this.perch(to, now + wait, hop.repeat ? direction : undefined);
    if (to.onWire) this.wire.bounce(to.x, 1.2, now);
  }

  private visit(now: number) {
    const count = this.spots.filter(
      ({ state }) => state.kind !== 'empty' && state.kind !== 'reserved',
    ).length;
    const arriving = count <= 1 || (count < MAX_BIRDS && Math.random() < 0.5);
    const candidates = this.spots.filter(
      ({ state }) => state.kind === (arriving ? 'empty' : 'perched'),
    );
    if (candidates.length) this.launch(pick(candidates), arriving ? 'arrive' : 'depart', now);
    else this.nextFlight = now + 500;
  }

  private launch(spot: Spot, trip: Trip, now: number) {
    const { x, sprite } = spot;
    const side = x < 180 ? 1 : x > 320 ? -1 : pick([-1, 1]);
    if (trip !== 'flee') this.nextFlight = Infinity;
    sprite.style.setProperty('--facing', String(trip === 'arrive' ? -side : side));
    sprite.style.visibility = 'visible';
    spot.state = {
      kind: 'flight',
      trip,
      start: now,
      duration: trip === 'flee' ? between([750, 1150]) : between([1400, 2300]),
      beat: between([75, 115]),
      dx: side * (spot.onWire ? between([95, 155]) : between([38, 70])),
      avoid: { x: 0, y: 0 },
      offset: { x: 0, y: 0 },
    };
    this.fly(spot, spot.state, now, 0);
  }

  private fly(spot: Spot, flight: Flight, now: number, dt: number) {
    const { sprite, centre } = spot;
    const { trip, start, duration, beat, dx, avoid, offset } = flight;
    const elapsed = Math.max(0, now - start);
    const t = elapsed / duration;
    if (t >= 1) {
      if (trip === 'arrive') {
        this.perch(spot, now + between([800, 4500]));
        if (spot.onWire) this.wire.bounce(spot.x, 2.7, now);
      } else {
        this.vacate(spot);
      }
      if (trip !== 'flee') this.nextFlight = now + between(VISIT_GAP_MS);
      return;
    }
    if (this.pointer) {
      const at = { x: centre.x + offset.x / DOT, y: centre.y + offset.y / DOT };
      avoidPointer(avoid, at, this.pointer, dt);
    }
    // Bank above the neighbouring birds. Taper detours at both ends of the flight.
    const height = (trip === 'arrive' ? 1 - t : t) ** 1.6;
    const sway = Math.min((FLIGHT_HEIGHT * height) / 2, 8 * t * (1 - t) * DOT);
    offset.x = dx * height ** 1.45 + Math.tanh(avoid.x / 2) * sway;
    offset.y = -FLIGHT_HEIGHT * height + Math.tanh(avoid.y / 2) * sway;
    sprite.style.translate = `${offset.x}px ${offset.y}px`;
    setFrame(sprite, FLAP[Math.floor(elapsed / beat) % FLAP.length]);
  }

  private wake() {
    if (this.frame) return;
    clearTimeout(this.timer);
    this.frame = requestAnimationFrame((now) => this.tick(now));
  }

  private tick(now: number) {
    this.frame = 0;
    const dt = Math.min(50, Math.max(0, now - this.last));
    this.last = now;
    for (const spot of this.spots) {
      const { state } = spot;
      switch (state.kind) {
        case 'perched':
          this.stir(spot, state, now);
          break;
        case 'startled':
          if (state.next <= now) this.launch(spot, 'flee', now);
          break;
        case 'hop':
          this.jump(spot, state, now);
          break;
        case 'flight':
          this.fly(spot, state, now, dt);
          break;
      }
    }

    if (this.nextFlight <= now) this.visit(now);

    // Sleep until the next decision when the flock and wire are still.
    let next = this.nextFlight;
    if (this.wire.draw(now)) return this.wake();
    for (const { state } of this.spots) {
      if (state.kind === 'flight' || state.kind === 'hop') return this.wake();
      if (state.kind === 'perched') next = Math.min(next, state.next, state.curiousAt);
      if (state.kind === 'startled') next = Math.min(next, state.next);
    }
    this.timer = window.setTimeout(() => this.wake(), next - now);
  }
}
