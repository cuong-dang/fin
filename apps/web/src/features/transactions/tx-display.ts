import type { EnrichedTransaction, TxLeg, TxLine } from "@fin/schemas";

/**
 * One-line headline for a transaction — what reads as the title in the
 * list, the row that opens the edit page, the refund form's "Refunding
 * X" header, etc. Centralized so all surfaces agree on naming.
 *
 * Resolution order:
 *   1. User-supplied description.
 *   2. Transfer: "{destination} payment" when paying a CC / loan /
 *      set-aside, else "Transfer".
 *   3. Multi-line expense/income: "N categories".
 *   4. Single-line: that line's `categoryLabel`.
 *   5. Adjustment: "Balance adjustment".
 *   6. Fallback to "" — callers may substitute their own "Untitled"-
 *      style label if they need a non-empty string.
 */
export function primaryLabel(tx: EnrichedTransaction): string {
  if (tx.description) return tx.description;
  if (tx.type === "transfer") {
    const inLeg = tx.legs.find((l) => BigInt(l.amount) > 0n);
    if (inLeg && isPayment(inLeg)) return `${inLeg.accountName} payment`;
    return "Transfer";
  }
  if (tx.lines.length > 1) return `${tx.lines.length} categories`;
  if (tx.lines[0]) return categoryLabel(tx.lines[0]);
  if (tx.type === "adjustment") return "Balance adjustment";
  return "";
}

/**
 * "Category" or "Category › Subcategory": a line's or a budget's. The
 * drill crumbs separate levels with the same "›".
 */
export function categoryLabel(
  line: Pick<TxLine, "categoryName" | "subcategoryName">,
): string {
  return line.subcategoryName
    ? `${line.categoryName} › ${line.subcategoryName}`
    : line.categoryName;
}

/**
 * A transfer into a card, a loan or a set-aside is a payment, as the
 * Payment tab makes it: paying down a debt, or paying into money set
 * aside. Not a plain account-to-account transfer.
 */
function isPayment(inLeg: TxLeg): boolean {
  return (
    inLeg.accountType === "credit_card" ||
    inLeg.accountType === "loan" ||
    inLeg.accountType === "set_aside"
  );
}

type RowShape = { amount: bigint; currency: string; accountLabel: string };

/**
 * A list row's amount and accounts. In an account's register
 * (`filterAccountId`), the amount is that account's leg, signed. The
 * accounts read as in the full list, so a transfer there still names
 * the account at its other end.
 */
export function displayShape(
  tx: EnrichedTransaction,
  filterAccountId: string | undefined,
): RowShape {
  const shape = listShape(tx);
  const leg = filterAccountId
    ? tx.legs.find((l) => l.accountId === filterAccountId)
    : undefined;
  return leg
    ? { ...shape, amount: BigInt(leg.amount), currency: leg.accountCurrency }
    : shape;
}

function listShape(tx: EnrichedTransaction): RowShape {
  switch (tx.type) {
    case "expense":
    case "income": {
      const total = tx.lines.reduce((s, l) => s + BigInt(l.amount), 0n);
      return {
        amount: tx.type === "expense" ? -total : total,
        currency: tx.lines[0]?.currency ?? tx.legs[0]?.accountCurrency ?? "USD",
        accountLabel: tx.legs[0]?.accountName ?? "",
      };
    }
    case "transfer": {
      const outLeg = tx.legs.find((l) => BigInt(l.amount) < 0n);
      const inLeg = tx.legs.find((l) => BigInt(l.amount) > 0n);
      if (!outLeg || !inLeg) {
        throw new Error(`Invariant: transfer ${tx.id} missing in/out leg`);
      }
      // Use |outLeg| (cash leaving the source) so loan payments display the
      // total cash motion ($99) rather than just the principal portion that
      // landed at the destination ($89). For pure transfers (no lines)
      // |outLeg| === inLeg, so this is a no-op in the common case.
      //
      // Payments (to a CC, a loan or a set-aside): the destination is the
      // "subject" (handled by primaryLabel as "{name} payment"), so meta
      // only needs to show the source. For pure transfers, show the full
      // source → destination flow.
      return {
        amount: -BigInt(outLeg.amount),
        currency: outLeg.accountCurrency,
        accountLabel: isPayment(inLeg)
          ? outLeg.accountName
          : `${outLeg.accountName} → ${inLeg.accountName}`,
      };
    }
    case "adjustment": {
      const leg = tx.legs[0];
      return {
        amount: BigInt(leg?.amount ?? "0"),
        currency: leg?.accountCurrency ?? "USD",
        accountLabel: leg?.accountName ?? "",
      };
    }
    case "refund": {
      // Refund is income-shaped on the wire: a single positive leg
      // on the receiving account, with positive lines mirroring the
      // original's categories. Display as the leg's positive amount.
      const total = tx.lines.reduce((s, l) => s + BigInt(l.amount), 0n);
      return {
        amount: total,
        currency: tx.lines[0]?.currency ?? tx.legs[0]?.accountCurrency ?? "USD",
        accountLabel: tx.legs[0]?.accountName ?? "",
      };
    }
  }
}
