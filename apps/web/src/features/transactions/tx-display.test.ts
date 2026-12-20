import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AccountType, EnrichedTransaction, TxLeg } from "@fin/schemas";

import { displayShape } from "./tx-display";

// An account named by its id, so the labels read plainly.
function leg(account: string, accountType: AccountType, amount: bigint): TxLeg {
  return {
    accountId: account,
    accountName: account,
    accountCurrency: "USD",
    accountType,
    amount: amount.toString(),
  };
}

function tx(
  type: EnrichedTransaction["type"],
  legs: TxLeg[],
  lineAmounts: bigint[],
): EnrichedTransaction {
  return {
    id: "tx",
    date: "2026-09-17",
    createdAt: "2026-09-17T12:00:00Z",
    type,
    description: null,
    billId: null,
    billName: null,
    refundedTransactionId: null,
    refundedTransactionDescription: null,
    legs,
    lines: lineAmounts.map((amount) => ({
      amount: amount.toString(),
      currency: "USD",
      categoryId: "interest",
      categoryName: "Interest",
      subcategoryId: null,
      subcategoryName: null,
      tags: [],
    })),
  };
}

const usd = (amount: bigint, accountLabel: string) => ({
  amount,
  currency: "USD",
  accountLabel,
});

describe("displayShape", () => {
  it("names both ends of a transfer, in the list and in each account's register", () => {
    const transfer = tx(
      "transfer",
      [
        leg("Checking", "checking_savings", -1981598n),
        leg("Savings", "checking_savings", 1981598n),
      ],
      [],
    );
    const both = "Checking → Savings";
    assert.deepEqual(displayShape(transfer, undefined), usd(1981598n, both));
    assert.deepEqual(displayShape(transfer, "Savings"), usd(1981598n, both));
    assert.deepEqual(displayShape(transfer, "Checking"), usd(-1981598n, both));
  });

  it("names a payment's source, and in the paid account shows what arrived", () => {
    // $99 out of checking: $89 of principal and $10 of interest.
    const payment = tx(
      "transfer",
      [leg("Checking", "checking_savings", -9900n), leg("Loan", "loan", 8900n)],
      [1000n],
    );
    assert.deepEqual(displayShape(payment, undefined), usd(9900n, "Checking"));
    assert.deepEqual(displayShape(payment, "Loan"), usd(8900n, "Checking"));
    assert.deepEqual(
      displayShape(payment, "Checking"),
      usd(-9900n, "Checking"),
    );
  });

  it("names an expense's account, in the list and in its register", () => {
    const expense = tx(
      "expense",
      [leg("Card", "credit_card", -2267n)],
      [2267n],
    );
    assert.deepEqual(displayShape(expense, undefined), usd(-2267n, "Card"));
    assert.deepEqual(displayShape(expense, "Card"), usd(-2267n, "Card"));
  });
});
