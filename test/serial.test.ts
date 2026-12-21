import { describe, expect, test } from "vite-plus/test";
import { serial } from "../src/serial.ts";

/** gate gives a promise and the function that resolves it. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

describe("serial", () => {
  test("runs one call at once", async () => {
    let runs = 0;
    const run = serial(async () => ++runs);
    expect(await run()).toBe(1);
    expect(await run()).toBe(2);
  });

  test("calls during a run share one follow-up run", async () => {
    const gates = [gate(), gate()];
    let runs = 0;
    let active = 0;
    let most = 0;
    const run = serial(async () => {
      const n = runs++;
      active++;
      most = Math.max(most, active);
      await gates[n]?.wait;
      active--;
      return n;
    });
    const first = run();
    const second = run();
    const third = run();
    expect(second).toBe(third);
    gates[0]?.open();
    expect(await first).toBe(0);
    gates[1]?.open();
    expect(await second).toBe(1);
    expect(await third).toBe(1);
    expect(runs).toBe(2);
    expect(most).toBe(1);
  });

  test("a failed run does not block the next", async () => {
    let runs = 0;
    const run = serial(async () => {
      if (runs++ === 0) throw new Error("boom");
      return runs;
    });
    const first = run();
    const second = run();
    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe(2);
    expect(await run()).toBe(3);
  });
});
