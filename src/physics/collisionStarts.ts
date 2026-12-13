import type RAPIER from "@dimforge/rapier3d-compat";

/**
 * The collision start events of all the physics steps of a frame, kept for the game to read once
 * after them.
 *
 * How: `step` runs `world.step` with the queue and at once moves the pairs that began in that step
 * into a flat array of collider handles; `drain` visits them oldest first and empties it. The queue
 * drains itself before each step (autoDrain), and a frame takes up to four steps: read once after
 * them, it held the last step's events only, and a contact that began in an earlier step (a wall, a
 * traffic car, a patrol, on a frame under 60 fps) booked no accident.
 */
// Why not an EventQueue without autoDrain, read once a frame: Rapier then keeps every event until it
// is drained, and over frames that never read it the queue grows without bound. Why world.step in
// here and not a collect(queue) after main.ts's own step: the step and the keeping are one rule, and
// a step without the keeping is the bug again (the tests step through this too).
export class CollisionStarts {
  /** Handles of the pairs that began, flat (h1, h2, h1, h2, …), oldest first; reused frame after frame. */
  private readonly pairs: number[] = [];
  // Bound once (no closure per step). Why not the stop events too: nothing reads them.
  private readonly keep = (h1: number, h2: number, started: boolean): void => {
    if (!started) return;
    this.pairs.push(h1, h2);
  };

  constructor(private readonly queue: RAPIER.EventQueue) {}

  /** One physics step, keeping the contacts that began in it. */
  step(world: RAPIER.World): void {
    world.step(this.queue);
    this.queue.drainCollisionEvents(this.keep);
  }

  /** Each pair that began since the last call, oldest first; then none are kept. */
  drain(visit: (h1: number, h2: number) => void): void {
    for (let i = 0; i < this.pairs.length; i += 2) visit(this.pairs[i], this.pairs[i + 1]);
    this.pairs.length = 0;
  }
}
