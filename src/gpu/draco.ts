import type { CompressedMesh, DecodedMesh } from "./decodeDraco";

type Request = {
  source: CompressedMesh;
  resolve: (result: DecodedMesh) => void;
  reject: (error: Error) => void;
};

/** Only one mesh in flight per worker so load order follows asset requests, even with large tiles. */
export class DRACOLoader {
  private path = "";
  private limit = 2;
  private count = 0;
  private readonly idle: Worker[] = [];
  private readonly pending: Request[] = [];

  setDecoderPath(path: string): this {
    this.path = path;
    return this;
  }

  setWorkerLimit(limit: number): this {
    this.limit = Math.max(1, limit);
    return this;
  }

  decode(source: CompressedMesh): Promise<DecodedMesh> {
    return new Promise((resolve, reject) => {
      this.pending.push({ source, resolve, reject });
      this.start();
    });
  }

  private start(): void {
    const canStart = this.idle.length > 0 || this.count < this.limit;
    if (!canStart) return;
    const job = this.pending.shift();
    if (!job) return;
    const worker = this.idle.pop() ?? this.create();
    const onError = (event: ErrorEvent) => {
      job.reject(new Error(event.message));
      worker.terminate();
      this.count--;
      this.start();
    };
    worker.addEventListener("error", onError, { once: true });
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<{ result: DecodedMesh } | { error: string }>) => {
        worker.removeEventListener("error", onError);
        const failed = "error" in data;
        if (failed) job.reject(new Error(data.error));
        else job.resolve(data.result);
        this.idle.push(worker);
        this.start();
      },
      { once: true },
    );
    const path = new URL(this.path, document.baseURI).href;
    worker.postMessage({ ...job.source, path }, [job.source.data.buffer]);
  }

  private create(): Worker {
    const worker = new Worker(new URL("./draco.worker.ts", import.meta.url), { type: "module" });
    this.count++;
    return worker;
  }
}
