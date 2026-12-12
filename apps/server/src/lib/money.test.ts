import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseMoney } from "./money.js";

describe("parseMoney", () => {
  it("parses decimal strings into minor units", () => {
    assert.equal(parseMoney("12.34", "USD"), 1234n);
    assert.equal(parseMoney("12", "USD"), 1200n);
    assert.equal(parseMoney("12.", "USD"), 1200n);
    assert.equal(parseMoney("12.3", "USD"), 1230n);
    assert.equal(parseMoney(".5", "USD"), 50n);
    assert.equal(parseMoney("0", "USD"), 0n);
    assert.equal(parseMoney("-12.34", "USD"), -1234n);
    assert.equal(parseMoney("-0", "USD"), 0n);
  });

  it("applies each currency's decimal count", () => {
    assert.equal(parseMoney("500", "JPY"), 500n);
    assert.equal(parseMoney("100000", "VND"), 100000n);
    assert.equal(parseMoney("1.234", "BHD"), 1234n);
  });

  // Regression: the old `Math.round(parseFloat(x) * 10 ** decimals)`
  // returned 14n, 1007n and 12345678901234568n for these.
  it("is exact where binary floats are not", () => {
    assert.equal(parseMoney("0.145", "USD"), 15n);
    assert.equal(parseMoney("10.075", "USD"), 1008n);
    assert.equal(parseMoney("123456789012345.67", "USD"), 12345678901234567n);
  });

  it("rounds extra fraction digits half away from zero", () => {
    assert.equal(parseMoney("1.994", "USD"), 199n);
    assert.equal(parseMoney("1.995", "USD"), 200n);
    assert.equal(parseMoney("-1.994", "USD"), -199n);
    assert.equal(parseMoney("-1.995", "USD"), -200n);
    assert.equal(parseMoney("2.49", "JPY"), 2n);
    assert.equal(parseMoney("2.5", "JPY"), 3n);
    assert.equal(parseMoney("-2.5", "JPY"), -3n);
    assert.equal(parseMoney("1.2345", "BHD"), 1235n);
  });

  it("throws on input that skipped moneyString validation", () => {
    for (const input of ["", "abc", "1e5", "1,234.56", "--1", "1.2.3"]) {
      assert.throws(() => parseMoney(input, "USD"), /Invariant/, input);
    }
  });
});
