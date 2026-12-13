import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freePort } from "../scripts/qa/ports";

/**
 * scripts/qa/browser.mjs launch() when Chrome does not offer its page. What this guarantees: launch
 * fails, tries once more, and leaves no child behind (a Chrome left running kept drive-deck.ts alive
 * after its results and loaded the machine for the other QA runs). And when the DevTools connection
 * drops mid-run: the call waiting fails at once, not at its timeout, a later call fails without
 * waiting, and close() returns for a Chrome that ended already, its profile removed.
 */

type Browser = {
  evaluate(expression: string): Promise<unknown>;
  send(method: string): Promise<unknown>;
  close(): Promise<void>;
};
type Launch = (
  url: string,
  options?: { port?: number; startMs?: number; callTimeoutMs?: number },
) => Promise<Browser>;

/** browser.mjs reads CHROME at its first launch: load it afresh with `chrome`. */
async function launchWith(chrome: string): Promise<Launch> {
  vi.stubEnv("CHROME", chrome);
  vi.resetModules();
  const mod = (await import("../scripts/qa/browser.mjs")) as { launch: Launch };
  return mod.launch;
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("QA's launch when Chrome does not start (scripts/qa/browser.mjs)", () => {
  it("fails at once for a command that cannot run", async () => {
    const launch = await launchWith("/nonexistent/chrome");
    const started = Date.now();
    await expect(launch("about:blank", { port: await freePort() })).rejects.toThrow("Chrome did not start");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("stops a Chrome that offers no page in time, tries one more, and leaves neither running", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-launch-"));
    dirs.push(dir);
    const pids = join(dir, "pids");
    // A "Chrome" that runs and never opens its DevTools port.
    const fake = join(dir, "chrome.sh");
    writeFileSync(fake, `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 600\n`);
    chmodSync(fake, 0o755);
    const launch = await launchWith(fake);
    await expect(launch("about:blank", { port: await freePort(), startMs: 600 })).rejects.toThrow(
      "Chrome did not start",
    );
    const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
    expect(started).toHaveLength(2);
    expect(started.filter(isAlive)).toEqual([]);
  });
});

/**
 * A "Chrome" (Node, no dependencies) that offers one page and a DevTools WebSocket, answers every
 * call with an empty result, and on Runtime.evaluate drops the socket and exits, as a crashed
 * Chrome would. It writes its profile directory (from --user-data-dir) to `profiles`.
 */
const DROPPING_CHROME = `#!/usr/bin/env node
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const arg = (name) => process.argv.find((a) => a.startsWith(name + "=")).slice(name.length + 1);
const port = Number(arg("--remote-debugging-port"));
fs.appendFileSync(process.env.QA_FAKE_PROFILES, arg("--user-data-dir") + "\\n");
const server = http.createServer((req, res) => {
  const isList = req.url === "/json";
  if (!isList) { res.statusCode = 404; res.end(); return; }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify([{ type: "page", webSocketDebuggerUrl: "ws://127.0.0.1:" + port + "/devtools/page/1" }]));
});
server.on("upgrade", (req, socket) => {
  const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
  let buffer = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 2) return;
      let length = buffer[1] & 0x7f, offset = 2;
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
      const mask = buffer.subarray(offset, offset + 4);
      offset += 4;
      if (buffer.length < offset + length) return;
      const payload = Buffer.from(buffer.subarray(offset, offset + length)).map((b, i) => b ^ mask[i % 4]);
      const opcode = buffer[0] & 0x0f;
      buffer = buffer.subarray(offset + length);
      if (opcode !== 1) continue;
      const msg = JSON.parse(payload.toString());
      if (msg.method === "Runtime.evaluate") { socket.destroy(); server.close(); process.exit(0); }
      const body = Buffer.from(JSON.stringify({ id: msg.id, result: {} }));
      socket.write(Buffer.concat([Buffer.from([0x81, body.length]), body]));
    }
  });
});
server.listen(port, "127.0.0.1");
`;

describe("QA's DevTools calls when the connection drops (scripts/qa/browser.mjs)", () => {
  it("fails the waiting call at once, refuses the next, and closes an ended Chrome", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-drop-"));
    dirs.push(dir);
    const profiles = join(dir, "profiles");
    const fake = join(dir, "chrome.cjs");
    writeFileSync(fake, DROPPING_CHROME);
    chmodSync(fake, 0o755);
    vi.stubEnv("QA_FAKE_PROFILES", profiles);
    const launch = await launchWith(fake);
    const browser = await launch("about:blank", { port: await freePort(), callTimeoutMs: 60_000 });
    const started = Date.now();
    await expect(browser.evaluate("1")).rejects.toThrow("DevTools connection");
    expect(Date.now() - started).toBeLessThan(5000);
    await expect(browser.send("Page.enable")).rejects.toThrow("not open");
    await browser.close();
    const [profile] = readFileSync(profiles, "utf8").trim().split("\n");
    expect(existsSync(profile)).toBe(false);
  }, 20_000);
});
