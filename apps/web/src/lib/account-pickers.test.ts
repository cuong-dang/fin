import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Account, AccountPicker } from "@fin/schemas";

import { pickerAccounts, withTick } from "./account-pickers";

function account(id: string, pickers: AccountPicker[]): Account {
  return {
    id,
    accountGroupId: "group",
    name: id,
    currency: "USD",
    type: "checking_savings",
    presentBalance: "0",
    availableBalance: "0",
    creditLimit: null,
    defaultPayFromAccountId: null,
    loan: null,
    setAside: null,
    archivedAt: null,
    excludeFromNetWorth: false,
    pickers,
  };
}

const checking = account("checking", [
  "expense",
  "income",
  "transfer_from",
  "transfer_to",
]);
const card = account("card", ["expense", "income", "transfer_from"]);
const loan = account("loan", []);
const pool = [checking, card, loan];
const ids = (r: { shown: Account[] }) => r.shown.map((a) => a.id);

describe("pickerAccounts", () => {
  it("lists the accounts ticked for the picker, with the rest behind Show all", () => {
    const r = pickerAccounts(pool, "transfer_to", "", false);
    assert.deepEqual(ids(r), ["checking"]);
    assert.equal(r.hasMore, true);
  });

  it("keeps the current account even if it isn't ticked", () => {
    const r = pickerAccounts(pool, "expense", "loan", false);
    assert.deepEqual(ids(r), ["checking", "card", "loan"]);
    assert.equal(r.hasMore, false);
  });

  it("has nothing behind Show all when the whole pool is ticked", () => {
    const r = pickerAccounts([checking, card], "expense", "", false);
    assert.equal(r.hasMore, false);
  });

  it("lists the whole pool after Show all, or with no picker", () => {
    for (const r of [
      pickerAccounts(pool, "transfer_to", "", true),
      pickerAccounts(pool, undefined, "", false),
    ]) {
      assert.deepEqual(ids(r), ["checking", "card", "loan"]);
      assert.equal(r.hasMore, false);
    }
  });

  it("can come up empty, leaving just Show all", () => {
    // Nothing in the pool is ticked for "Transfer to". (Or checking,
    // the only one, is already the "Transfer from", so the caller left
    // it out.)
    const r = pickerAccounts([card, loan], "transfer_to", "", false);
    assert.deepEqual(ids(r), []);
    assert.equal(r.hasMore, true);
  });
});

describe("withTick", () => {
  it("ticks or unticks one picker and keeps the rest", () => {
    const ticks: AccountPicker[] = ["expense", "payment_from"];
    assert.deepEqual(withTick(ticks, "income", true), [
      "expense",
      "income",
      "payment_from",
    ]);
    assert.deepEqual(withTick(ticks, "expense", false), ["payment_from"]);
  });

  it("lists a picker once, even if it was already ticked", () => {
    assert.deepEqual(withTick(["expense"], "expense", true), ["expense"]);
    assert.deepEqual(withTick([], "expense", false), []);
  });
});
