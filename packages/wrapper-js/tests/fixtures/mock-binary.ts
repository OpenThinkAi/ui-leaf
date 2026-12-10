#!/usr/bin/env bun
// Mock ui-leaf binary used by spawn.test.ts.
//
// Reads its first stdin line as the spawn config, looks for an injected
// `__mockScript` field listing the canned protocol shape it should perform,
// and executes that script. Subsequent stdin lines are echoed to stdout as
// `mock-recv` events so the test can assert on what the wrapper sent.
//
// Why a separate file? The wrapper spawns by path; we want a real
// child-process round-trip exercised in tests.

import { createInterface } from "node:readline";

type EmitStep = {
  kind: "emit";
  /** Raw object to JSON.stringify and write on stdout (newline-terminated). */
  msg: Record<string, unknown>;
  /** Optional split: write the line in pieces with N ms delay between each. */
  splitAfter?: number;
  /** Optional delay (ms) before this emit. */
  delayMs?: number;
};

type ExitStep = {
  kind: "exit";
  code: number;
  delayMs?: number;
};

type StderrStep = {
  kind: "stderr";
  text: string;
  delayMs?: number;
};

/** Wait for an inbound message of the given type, then continue. */
type WaitStep = {
  kind: "wait-for";
  type: string;
  timeoutMs?: number;
  delayMs?: number;
};

/** Write an arbitrary raw text line to stdout (useful for emitting malformed JSON in tests). */
type RawStep = {
  kind: "raw";
  text: string;
  delayMs?: number;
};

type Step = EmitStep | ExitStep | StderrStep | WaitStep | RawStep;

type MockScript = Step[];

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function emitLine(obj: Record<string, unknown>, splitAfter?: number): void {
  const json = JSON.stringify(obj);
  if (splitAfter !== undefined && splitAfter > 0 && splitAfter < json.length) {
    process.stdout.write(json.slice(0, splitAfter));
    setTimeout(() => {
      process.stdout.write(`${json.slice(splitAfter)}\n`);
    }, 5);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

// Inbound messages no wait-for step has claimed yet. Each wait-for step
// consumes exactly one matching message, so a script with two
// `wait-for view` steps waits for two distinct `view` messages. (Matching
// against everything ever received let the second step short-circuit on the
// first message, emit its reply early, and race the wrapper's serialised
// view-op queue whenever the pipe delivered both replies in one chunk.)
const unclaimedInbound: string[] = [];
const inboundWaiters: Array<{
  type: string;
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}> = [];

const rl = createInterface({ input: process.stdin });

let configReceived = false;
let script: MockScript = [];

rl.on("line", (line) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  if (!configReceived) {
    configReceived = true;
    const cfg = parsed as { __mockScript?: MockScript };
    script = cfg.__mockScript ?? [];
    runScript().catch((err) => {
      process.stderr.write(`mock-binary: ${(err as Error).message}\n`);
    });
    return;
  }
  // Post-config: hand the message to a wait-for step by type.
  const msgType =
    typeof parsed === "object" && parsed !== null
      ? String((parsed as { type?: unknown }).type ?? "")
      : "";
  // Hand the message to the oldest matching waiter, else keep it unclaimed.
  const i = inboundWaiters.findIndex((w) => w.type === msgType);
  if (i >= 0) {
    const w = inboundWaiters.splice(i, 1)[0]!;
    clearTimeout(w.timer);
    w.resolve();
  } else {
    unclaimedInbound.push(msgType);
  }
});

rl.on("close", () => {
  // Parent closed stdin — exit cleanly so .exited resolves.
  process.exit(0);
});

async function flushStdout(): Promise<void> {
  // process.exit() doesn't drain pipes; wait for any buffered writes.
  await new Promise<void>((resolve) => {
    if (process.stdout.write("")) resolve();
    else process.stdout.once("drain", () => resolve());
  });
  // Plus a microtask so any setTimeout(write,5) from splitAfter has a chance.
  await sleep(10);
}

async function runScript(): Promise<void> {
  for (const step of script) {
    if (step.delayMs) await sleep(step.delayMs);
    if (step.kind === "emit") {
      emitLine(step.msg, step.splitAfter);
    } else if (step.kind === "stderr") {
      process.stderr.write(step.text);
    } else if (step.kind === "raw") {
      process.stdout.write(`${step.text}\n`);
    } else if (step.kind === "exit") {
      await flushStdout();
      process.exit(step.code);
    } else if (step.kind === "wait-for") {
      // Already received (and not claimed by an earlier step)? Consume it.
      const i = unclaimedInbound.indexOf(step.type);
      if (i >= 0) {
        unclaimedInbound.splice(i, 1);
        continue;
      }
      await new Promise<void>((resolve, reject) => {
        const waiter = {
          type: step.type,
          resolve,
          reject,
          timer: setTimeout(() => {
            const i = inboundWaiters.indexOf(waiter);
            if (i >= 0) inboundWaiters.splice(i, 1);
            reject(new Error(`mock: timed out waiting for ${step.type}`));
          }, step.timeoutMs ?? 2000),
        };
        inboundWaiters.push(waiter);
      });
    }
  }
}

// Handle SIGTERM by emitting a closed event then exiting (so the wrapper's
// kill ladder can be observed). Some tests opt out by setting the env var.
process.on("SIGTERM", () => {
  if (process.env["MOCK_IGNORE_SIGTERM"] === "1") return;
  emitLine({ version: "1", type: "closed", reason: "signal" });
  process.exit(0);
});
