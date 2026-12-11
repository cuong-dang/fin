import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type CalcAction,
  type CalcState,
  commitValue,
  currentValue,
  displayExpression,
  initialState,
  reduce,
} from "./engine";

/**
 * Press keys on a blank calculator, one character per key: digits and
 * ".", the operators + - * /, "=" for equals, "n" for negate (±) and
 * "<" for backspace.
 */
function press(keys: string, decimals = 2): CalcState {
  let s = initialState();
  for (const k of keys) s = reduce(s, action(k), decimals);
  return s;
}

function action(k: string): CalcAction {
  if (k >= "0" && k <= "9") return { kind: "digit", d: k };
  switch (k) {
    case ".":
      return { kind: "decimal" };
    case "+":
    case "-":
    case "*":
    case "/":
      return { kind: "operator", op: k };
    case "=":
      return { kind: "equals" };
    case "n":
      return { kind: "negate" };
    case "<":
      return { kind: "backspace" };
  }
  throw new Error(`No calculator key for "${k}"`);
}

/** What the popover's = button writes back to the money field. */
function commit(keys: string, decimals = 2): string {
  return commitValue(press(keys, decimals), decimals);
}

describe("money calculator engine", () => {
  it("folds left to right, desk-calculator style", () => {
    assert.equal(commit("1+2*3"), "9.00");
    assert.equal(commit("50-5*1.07"), "48.15");
    assert.equal(press("1+2=").currentInput, "3.00");
  });

  it("is exact where floats rounded the wrong way", () => {
    // Exact ties that floats store just below the half, so the old
    // Math.round(n * 100) / 100 rounded them down.
    assert.equal(commit("2.01*.5"), "1.01");
    assert.equal(commit("1.005"), "1.01");
    assert.equal(commit("1+.005"), "1.01");
    assert.equal(commit("1.2345", 3), "1.235");
  });

  it("rounds half away from zero, like the server's parseMoney", () => {
    assert.equal(commit("1.994"), "1.99");
    assert.equal(commit("1.995"), "2.00");
    assert.equal(commit("n1.995"), "-2.00");
    assert.equal(commit("2.5", 0), "3");
    // Math.round sent negative halves up: -2.5 → -2.
    assert.equal(commit("n2.5", 0), "-3");
    assert.equal(commit("n1/8"), "-0.13");
  });

  it("applies a multiplier at its typed precision", () => {
    assert.equal(commit("99.99*1.07"), "106.99");
    assert.equal(commit("100*1.0825"), "108.25");
    assert.equal(commit("1000*1.1", 0), "1100");
  });

  it("divides to the currency's decimals", () => {
    assert.equal(commit("10/3"), "3.33");
    assert.equal(commit("2/3"), "0.67");
    assert.equal(commit("n2/3"), "-0.67");
    assert.equal(commit("1/3", 3), "0.333");
    assert.equal(commit("10/n4"), "-2.50");
  });

  it("stays exact past float precision", () => {
    // 9,007,199,254,740,993 cents is past 2^53, where floats skip odd
    // integers.
    assert.equal(commit("90071992547409.93+.01"), "90071992547409.94");
    assert.equal(commit("123456789012345.67*3"), "370370367037037.01");
  });

  it("keeps the running result for a zero divisor or a bare sign", () => {
    assert.equal(commit("5/0"), "5.00");
    assert.equal(commit("5/0."), "5.00");
    assert.equal(commit("5+n"), "5.00");
  });

  it("commits an operand with no digits as zero", () => {
    assert.equal(commit(""), "0.00");
    // The old engine committed "NaN" here.
    assert.equal(commit("n"), "0.00");
    assert.equal(commit("n."), "0.00");
  });

  it("writes results in the money-field format", () => {
    assert.equal(commit("0.1-.15"), "-0.05");
    assert.equal(commit("n0"), "0.00");
    assert.equal(commit("3-3", 0), "0");
    assert.equal(commit("1.5", 3), "1.500");
  });

  it("backspaces from an operator to a plain-decimal operand", () => {
    // The chain shows "−5 +" with a U+2212 minus; the operand it
    // restores must keep the ASCII one, or the field holds a string
    // the server rejects and a commit loses the value.
    const s = press("n5+<");
    assert.equal(s.currentInput, "-5");
    assert.equal(commitValue(s, 2), "-5.00");
    assert.equal(commit("n5+<3+1"), "-52.00");
  });

  it("shows the chain and the running result", () => {
    const first = press("99.999+");
    assert.equal(displayExpression(first), "100 +");
    assert.equal(currentValue(first, 2), "100.00");

    const negative = press("n5*");
    assert.equal(displayExpression(negative), "−5 ×");
    assert.equal(currentValue(negative, 2), "−5.00");

    const chain = press("1.5+2.25*");
    assert.equal(displayExpression(chain), "(1.5 + 2.25) ×");
    assert.equal(currentValue(chain, 2), "3.75");
  });
});
