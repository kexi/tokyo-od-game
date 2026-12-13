// The Worker's side of the game's compute Workers (#190): each request carries its job's id, and the
// reply carries the same id with the result (its buffers transferred) or the error as a string.
// Imported by the *.worker.ts entries only: nothing of the page (log, three) is pulled in here.
import type { WorkerReply } from "./workerJobs";

/** What a job gives back: its fields, and the buffers to transfer with them (not copied). */
export type JobResult<Done extends object> = { done: Done; transfer?: Transferable[] };

/** Answer each request on this Worker with `run`'s result, or the error it threw. */
export function serveJobs<Request extends { id: number }, Done extends object>(
  run: (request: Request) => JobResult<Done>,
): void {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.addEventListener("message", (event: MessageEvent<Request>) => {
    const { id } = event.data;
    try {
      const { done, transfer = [] } = run(event.data);
      scope.postMessage({ id, ...done } as WorkerReply<Done>, transfer);
    } catch (error) {
      // A Worker's reply takes a transfer list here, not a Window's target origin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      scope.postMessage({ id, error: String(error) } satisfies WorkerReply<Done>);
    }
  });
}
