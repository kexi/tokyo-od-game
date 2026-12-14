import type RAPIER from "@dimforge/rapier3d-compat";

/**
 * The collision start events of all the physics steps of a frame, kept for the game to read once
 * after them.
 *
 * How: `step` runs `world.step` with the queue and at once moves the pairs that began in that step
 * into a flat array with their step number. `drain` visits them oldest first and empties it. The queue
 * drains itself before each step (autoDrain), and a frame takes up to four steps: read once after
 * them, it held the last step's events only, and a contact that began in an earlier step (a wall, a
 * traffic car, a patrol, on a frame under 60 fps) booked no accident.
 */
// Why not an EventQueue without autoDrain, read once a frame: Rapier then keeps every event until it
// is drained, and over frames that never read it the queue grows without bound. Why world.step in
// here and not a collect(queue) after main.ts's own step: the step and the keeping are one rule, and
// a step without the keeping is the bug again (the tests step through this too).
export class CollisionStarts {
  // A later collision in the same frame can change the speed used to judge an earlier one.
  private readonly starts: number[] = [];
  private stepIndex = 0;
  // Bound once (no closure per step). Why not the stop events too: nothing reads them.
  private readonly keep = (h1: number, h2: number, started: boolean): void => {
    if (!started) return;
    this.starts.push(h1, h2, this.stepIndex);
  };

  constructor(private readonly queue: RAPIER.EventQueue) {}

  /** True when a contact began and the caller needs the speed after this step's impulses. */
  step(world: RAPIER.World): boolean {
    const count = this.starts.length;
    world.step(this.queue);
    this.queue.drainCollisionEvents(this.keep);
    this.stepIndex++;
    return this.starts.length > count;
  }

  /** Each pair that began since the last call, oldest first; then none are kept. */
  drain(visit: (h1: number, h2: number, step: number) => void): void {
    for (let i = 0; i < this.starts.length; i += 3) {
      visit(this.starts[i], this.starts[i + 1], this.starts[i + 2]);
    }
    this.starts.length = 0;
    this.stepIndex = 0;
  }
}
