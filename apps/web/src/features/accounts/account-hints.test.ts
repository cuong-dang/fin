import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { percentOf, periodsLeft } from "./account-hints";

describe("periodsLeft", () => {
  it("rounds up to whole periods", () => {
    assert.equal(periodsLeft(30000n, 10000n), 3n);
    assert.equal(periodsLeft(30002n, 10000n), 4n);
    assert.equal(periodsLeft(500n, 10000n), 1n);
  });

  it("lets a cent over a clean multiple go into the last period", () => {
    assert.equal(periodsLeft(1001n, 1000n), 1n);
    assert.equal(periodsLeft(1n, 1000n), 1n);
  });

  it("throws with nothing left or nothing per period", () => {
    assert.throws(() => periodsLeft(0n, 1000n), /Invariant/);
    assert.throws(() => periodsLeft(1000n, 0n), /Invariant/);
  });
});

describe("percentOf", () => {
  it("rounds down, and stays within 0–100", () => {
    assert.equal(percentOf(1999n, 3000n), 66);
    assert.equal(percentOf(-500n, 3000n), 0);
    assert.equal(percentOf(4000n, 3000n), 100);
  });

  it("throws without a positive whole", () => {
    assert.throws(() => percentOf(1n, 0n), /Invariant/);
  });
});
