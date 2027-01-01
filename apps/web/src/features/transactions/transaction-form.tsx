import { AccountSelect } from "@/components/account-select";
import { FormActions } from "@/components/form-actions";
import {
  emptyLine,
  MultiLineEditor,
  SingleLineEditor,
} from "@/components/line-editor";
import { EmptyState } from "@/components/load-state";
import { MoneyField } from "@/components/money-field";
import { localDateKey } from "@/lib/dates";
import { formatMoneyPlain } from "@/lib/money";

import type {
  Account,
  AccountPicker,
  Bill,
  BillType,
  CategoryWithSubs,
  Tag,
  TransactionBody,
  TransactionLineBody,
} from "@fin/schemas";
import {
  Button,
  Checkbox,
  SegmentedControl,
  Select,
  Stack,
  TextInput,
} from "@mantine/core";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Link } from "react-router";

import { categoriesToAsk } from "./categories-to-ask";
import { NoSubcategoryDialog } from "./no-subcategory-dialog";

type TxType = "income" | "expense" | "transfer" | "payment";

const TYPE_OPTIONS: { value: TxType; label: string }[] = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
  { value: "payment", label: "Payment" },
];

// "Payment" is a UX portal that ultimately submits as a typed transaction:
//   - Credit card payment → transfer (checking → CC)
//   - Loan payment → transfer (checking/CC → loan), with optional lines
//     categorizing interest/fee portions
//   - Bill charge → expense with billId. The bill picker groups all
//     three bill types (utility / subscription / other); the user
//     doesn't think about the type at charge time.
//   - Set-aside deposit → transfer (checking → set-aside)
type PaymentKind = "creditCard" | "loan" | "bill" | "setAside";

const PAYMENT_KIND_OPTIONS: {
  value: PaymentKind;
  label: string;
  disabled?: boolean;
}[] = [
  { value: "creditCard", label: "Credit card" },
  { value: "loan", label: "Loan" },
  { value: "bill", label: "Bill" },
  { value: "setAside", label: "Set-aside" },
];

export type InitialTxValues = {
  type: TxType;
  // Only consulted when type === "payment". Edit pre-fills it so the
  // Payment tab opens on the right kind (creditCard / loan / bill /
  // setAside).
  paymentKind?: PaymentKind | undefined;
  date: string;
  pending: boolean;
  description: string;
  accountId: string;
  destinationAccountId: string;
  transferAmount: string;
  lines: TransactionLineBody[];
  billId: string;
};

export function TransactionForm({
  accounts,
  categories,
  tags,
  bills,
  submitLabel,
  initialValues,
  onSubmit,
  onCancel,
  pending,
  extraActions,
}: {
  accounts: Account[];
  categories: CategoryWithSubs[];
  tags: Tag[];
  bills: Bill[];
  submitLabel: string;
  initialValues?: InitialTxValues;
  onSubmit: (body: TransactionBody) => void;
  onCancel: () => void;
  pending: boolean;
  /** Extra buttons rendered alongside Save / Cancel (e.g., "Refund"). */
  extraActions?: ReactNode;
}) {
  const defaults: InitialTxValues = initialValues ?? {
    type: "expense",
    date: localDateKey(new Date()),
    pending: false,
    description: "",
    accountId: "",
    destinationAccountId: "",
    transferAmount: "",
    lines: [emptyLine()],
    billId: "",
  };

  const [type, setType] = useState<TxType>(defaults.type);
  const [lines, setLines] = useState<TransactionLineBody[]>(defaults.lines);
  const [transferAmount, setTransferAmount] = useState(defaults.transferAmount);
  const [accountId, setAccountId] = useState(defaults.accountId);
  const [destinationAccountId, setDestinationAccountId] = useState(
    defaults.destinationAccountId,
  );
  const [dateStr, setDateStr] = useState(
    defaults.date || localDateKey(new Date()),
  );
  const [isPending, setIsPending] = useState(defaults.pending);
  const [description, setDescription] = useState(defaults.description);
  const [billId, setBillId] = useState(defaults.billId);
  const [paymentKind, setPaymentKind] = useState<PaymentKind>(
    defaults.paymentKind ?? "creditCard",
  );
  // A save that waits for an answer about these categories.
  const [asking, setAsking] = useState<{
    body: TransactionBody;
    categories: CategoryWithSubs[];
  } | null>(null);

  // Active bills + the currently linked one (even if cancelled), so editing
  // a payment that points at a since-cancelled bill still resolves.
  const billOptions = bills.filter(
    (b) => b.cancelledAt === null || b.id === billId,
  );

  function applyCreditCard(ccId: string) {
    setDestinationAccountId(ccId);
    if (!ccId) {
      setAccountId("");
      setTransferAmount("");
      return;
    }
    const cc = accounts.find((a) => a.id === ccId);
    if (cc?.defaultPayFromAccountId) {
      setAccountId(cc.defaultPayFromAccountId);
    }
    if (cc) {
      // Pre-fill with the card's outstanding balance — the
      // overwhelming common case is "pay this off in full." Credit
      // cards carry a negative present balance (debt), so flip the
      // sign. A non-negative balance means there's nothing to pay
      // (zero or a credit) — leave the field blank for manual entry.
      const owed = -BigInt(cc.presentBalance);
      setTransferAmount(owed > 0n ? formatMoneyPlain(owed, cc.currency) : "");
    }
  }

  function applyLoan(loanId: string) {
    setDestinationAccountId(loanId);
    if (!loanId) {
      setAccountId("");
      setTransferAmount("");
      setLines([]);
      return;
    }
    const loan = accounts.find((a) => a.id === loanId);
    if (loan?.defaultPayFromAccountId) {
      setAccountId(loan.defaultPayFromAccountId);
    }
    if (loan?.loan) {
      setTransferAmount(
        formatMoneyPlain(BigInt(loan.loan.amountPerPeriod), loan.currency),
      );
      setLines(
        loan.loan.defaultLines.map((l) => ({
          amount: l.amount
            ? formatMoneyPlain(BigInt(l.amount), loan.currency)
            : "",
          categoryId: l.categoryId,
          newCategoryName: "",
          subcategoryId: l.subcategoryId ?? "",
          newSubcategoryName: "",
          tagNames: l.tags.map((t) => t.name),
        })),
      );
    }
  }

  function applySetAside(setAsideId: string) {
    setDestinationAccountId(setAsideId);
    if (!setAsideId) {
      setAccountId("");
      setTransferAmount("");
      return;
    }
    const setAside = accounts.find((a) => a.id === setAsideId);
    if (setAside?.defaultPayFromAccountId) {
      setAccountId(setAside.defaultPayFromAccountId);
    }
    if (setAside) {
      // The plan's amount per period, if it has one; else blank for
      // manual entry, so one set-aside's amount doesn't carry over to
      // the next.
      const perPeriod = setAside.setAside?.amountPerPeriod;
      setTransferAmount(
        perPeriod ? formatMoneyPlain(BigInt(perPeriod), setAside.currency) : "",
      );
    }
  }

  function applyBill(billId: string) {
    setBillId(billId);
    if (!billId) {
      // Cleared the picker — leave existing lines/account; the user is
      // probably about to pick a different bill or switch tabs.
      return;
    }
    const bill = bills.find((b) => b.id === billId);
    if (!bill) return;
    if (bill.defaultPayFromAccountId)
      setAccountId(bill.defaultPayFromAccountId);
    setLines(
      bill.defaultLines.map((l) => ({
        amount: l.amount ? formatMoneyPlain(BigInt(l.amount), l.currency) : "",
        categoryId: l.categoryId,
        newCategoryName: "",
        subcategoryId: l.subcategoryId ?? "",
        newSubcategoryName: "",
        tagNames: l.tags.map((t) => t.name),
      })),
    );
  }

  const isMultiLine = lines.length > 1;
  const categoryKindForType =
    type === "income" ? "income" : type === "transfer" ? null : "expense";
  const relevantCategories =
    categoryKindForType === null
      ? []
      : categories.filter((c) => c.kind === categoryKindForType);
  // Archived accounts are out of every picker until unarchived, except
  // the one already picked, so editing an old transaction doesn't blank
  // its picker.
  const selectable = accounts.filter(
    (a) =>
      a.archivedAt === null ||
      a.id === accountId ||
      a.id === destinationAccountId,
  );

  // Source and transfer-to pickers offer every account; which ones they
  // list before "Show all accounts" is up to Settings › Account pickers.
  // Card, loan, set-aside and bill payments share the Payment from list.
  // Only the card, loan or set-aside being paid is picked by type.
  const sourcePicker: AccountPicker =
    type === "expense"
      ? "expense"
      : type === "income"
        ? "income"
        : type === "transfer"
          ? "transfer_from"
          : "payment_from";
  const sourceAccounts = selectable.filter(
    (a) => a.id !== destinationAccountId,
  );
  const destinationAccounts = selectable.filter((a) => a.id !== accountId);
  const ccAccounts = selectable.filter((a) => a.type === "credit_card");
  const loanAccounts = selectable.filter((a) => a.type === "loan");
  const setAsideAccounts = selectable.filter((a) => a.type === "set_aside");
  const allTagNames = tags.map((t) => t.name);

  function handleTypeChange(newType: TxType) {
    setType(newType);
    // Reset line + sub state on tab switch — matches existing behavior so
    // each tab starts fresh. paymentKind defaults back too, since it only
    // applies to the Payment tab.
    setAccountId("");
    setBillId("");
    setDestinationAccountId("");
    setLines([emptyLine()]);
    setTransferAmount("");
    setPaymentKind("creditCard");
  }

  function handlePaymentKindChange(newKind: PaymentKind) {
    setPaymentKind(newKind);
    setAccountId("");
    setBillId("");
    setDestinationAccountId("");
    setLines([emptyLine()]);
    setTransferAmount("");
  }

  function handleAccountChange(newId: string) {
    setAccountId(newId);
    if (destinationAccountId === newId) setDestinationAccountId("");
  }

  function handleDestinationChange(newId: string) {
    setDestinationAccountId(newId);
    if (accountId === newId) setAccountId("");
  }

  function updateLine(index: number, patch: Partial<TransactionLineBody>) {
    setLines((prev) =>
      prev.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    );
  }

  function addLine() {
    setLines((prev) => [...prev, emptyLine()]);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  /** Saves `body`, asking first about lines with no subcategory. */
  function submit(body: TransactionBody) {
    const toAsk = categoriesToAsk(body.lines ?? [], defaults.lines, categories);
    if (toAsk.length > 0) setAsking({ body, categories: toAsk });
    else onSubmit(body);
  }

  const handleSubmit: ComponentProps<"form">["onSubmit"] = (e) => {
    e.preventDefault();
    const commonBase = {
      pending: isPending,
      date: isPending ? undefined : dateStr,
      description: description || undefined,
    };

    if (type === "transfer") {
      submit({
        type: "transfer",
        ...commonBase,
        amount: transferAmount,
        accountId,
        destinationAccountId,
      });
      return;
    }

    if (type === "payment") {
      if (paymentKind === "creditCard" || paymentKind === "setAside") {
        submit({
          type: "transfer",
          ...commonBase,
          amount: transferAmount,
          accountId,
          destinationAccountId,
        });
        return;
      }
      if (paymentKind === "loan") {
        submit({
          type: "transfer",
          ...commonBase,
          amount: transferAmount,
          accountId,
          destinationAccountId,
          lines,
        });
        return;
      }
      submit({
        type: "expense",
        ...commonBase,
        accountId,
        billId,
        lines,
      });
      return;
    }

    submit({
      type,
      ...commonBase,
      accountId,
      lines,
    });
  };

  // A bill payment is to a bill; the others are to an account.
  const paymentEntityMissing =
    type === "payment" &&
    (paymentKind === "bill" ? !billId : !destinationAccountId);

  if (accounts.length === 0) {
    return (
      <EmptyState
        action={
          <Button component={Link} to="/accounts/new" variant="subtle">
            Create account
          </Button>
        }
      >
        You need to create an account first.
      </EmptyState>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack>
        <SegmentedControl
          data={TYPE_OPTIONS}
          value={type}
          onChange={handleTypeChange}
        />
        {type === "payment" && (
          <Stack>
            <SegmentedControl
              data={PAYMENT_KIND_OPTIONS}
              value={paymentKind}
              onChange={(v) => handlePaymentKindChange(v as PaymentKind)}
            />
            {paymentKind === "creditCard" && (
              <PaymentAccountPicker
                accounts={ccAccounts}
                description="Source account pre-fills from the card's default pay-from."
                label="Credit card"
                value={destinationAccountId}
                onChange={applyCreditCard}
              />
            )}
            {paymentKind === "loan" && (
              <PaymentAccountPicker
                accounts={loanAccounts}
                description="Source pre-fills from the plan's default pay-from. Add fee/interest lines to categorize the non-principal portion."
                label="Loan"
                value={destinationAccountId}
                onChange={applyLoan}
              />
            )}
            {paymentKind === "setAside" && (
              <PaymentAccountPicker
                accounts={setAsideAccounts}
                description="Source and amount pre-fill from the set-aside's default pay-from and plan."
                label="Set-aside"
                value={destinationAccountId}
                onChange={applySetAside}
              />
            )}
            {paymentKind === "bill" && (
              <PaymentBillPicker
                billId={billId}
                billOptions={billOptions}
                totalBills={bills.length}
                onChange={applyBill}
              />
            )}
          </Stack>
        )}

        {!paymentEntityMissing && (
          <>
            <AccountSelect
              // A new tab starts from its own short list. Keyed by tab,
              // not picker: the payment kinds share a picker.
              key={type === "payment" ? `payment-${paymentKind}` : type}
              accounts={sourceAccounts}
              label={
                type === "transfer" ||
                (type === "payment" && paymentKind !== "bill")
                  ? "From account"
                  : "Account"
              }
              picker={sourcePicker}
              required
              value={accountId}
              onChange={handleAccountChange}
            />

            {type === "transfer" && (
              <AccountSelect
                accounts={destinationAccounts}
                label="To account"
                picker="transfer_to"
                required
                value={destinationAccountId}
                onChange={handleDestinationChange}
              />
            )}
          </>
        )}

        {!paymentEntityMissing &&
          (type === "payment" && paymentKind === "loan" ? (
            <>
              <MoneyField
                description="Total payment incl. principal, interest, fees."
                label="Amount"
                min={0}
                value={transferAmount}
                onChange={setTransferAmount}
              />
              <MultiLineEditor
                allTags={allTagNames}
                categories={relevantCategories}
                lines={lines}
                summary={{
                  label: "Principal",
                  value: (
                    (Number(transferAmount) || 0) -
                    lines.reduce(
                      (s, l) =>
                        Number.isFinite(Number(l.amount))
                          ? s + Number(l.amount)
                          : s,
                      0,
                    )
                  ).toFixed(2),
                }}
                onAdd={addLine}
                onRemove={removeLine}
                onUpdate={updateLine}
              />
            </>
          ) : type === "transfer" ||
            (type === "payment" &&
              (paymentKind === "creditCard" || paymentKind === "setAside")) ? (
            <MoneyField
              label="Amount"
              min={0}
              value={transferAmount}
              onChange={setTransferAmount}
            />
          ) : isMultiLine ? (
            <MultiLineEditor
              allTags={allTagNames}
              categories={relevantCategories}
              lines={lines}
              onAdd={addLine}
              onRemove={removeLine}
              onUpdate={updateLine}
            />
          ) : (
            <SingleLineEditor
              allTags={allTagNames}
              categories={relevantCategories}
              line={lines[0]}
              onSplit={addLine}
              onUpdate={(patch) => updateLine(0, patch)}
            />
          ))}

        {!paymentEntityMissing && (
          <>
            <Checkbox
              checked={isPending}
              label="Mark as pending (settles later)"
              onChange={(e) => setIsPending(e.currentTarget.checked)}
            />

            {!isPending && (
              <TextInput
                label="Date"
                required
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
              />
            )}

            <TextInput
              label="Description"
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />

            <FormActions
              extraActions={extraActions}
              pending={pending}
              submitLabel={submitLabel}
              onCancel={onCancel}
            />
          </>
        )}
      </Stack>
      {asking && (
        <NoSubcategoryDialog
          categories={asking.categories}
          onCancel={() => setAsking(null)}
          onSave={() => {
            setAsking(null);
            onSubmit(asking.body);
          }}
        />
      )}
    </form>
  );
}

/**
 * The card, loan or set-aside a payment goes to, from the accounts of
 * that type. With none yet, a link to create one instead.
 */
function PaymentAccountPicker({
  accounts,
  label,
  description,
  value,
  onChange,
}: {
  accounts: Account[];
  /** The account type, as in "Credit card". */
  label: string;
  description: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const noun = label.toLowerCase();
  if (accounts.length === 0) {
    return (
      <EmptyState
        action={
          <Button component={Link} to="/accounts/new" variant="subtle">
            Create {noun} account
          </Button>
        }
      >
        No {noun} accounts yet.
      </EmptyState>
    );
  }
  return (
    <AccountSelect
      accounts={accounts}
      description={description}
      label={label}
      placeholder={`Select a ${noun}…`}
      required
      value={value}
      onChange={onChange}
    />
  );
}

// Single picker covering all bill types. Bills are grouped by `type`
// so the user can scroll-with-context. Search is deliberately off —
// see AccountSelect comment for the rationale.
function PaymentBillPicker({
  billOptions,
  billId,
  totalBills,
  onChange,
}: {
  billOptions: Bill[];
  billId: string;
  totalBills: number;
  onChange: (id: string) => void;
}) {
  if (totalBills === 0) {
    return (
      <EmptyState
        action={
          <Button component={Link} to="/bills/new" variant="subtle">
            Create bill
          </Button>
        }
      >
        No bills yet.
      </EmptyState>
    );
  }
  const GROUP_LABEL: Record<BillType, string> = {
    utility: "Utilities",
    subscription: "Subscriptions",
    other: "Other",
  };
  // Stable section order; only emit groups that have at least one item.
  const ORDER: BillType[] = ["utility", "subscription", "other"];
  const data = ORDER.map((t) => {
    const items = billOptions
      .filter((b) => b.type === t)
      .map((b) => ({
        value: b.id,
        label: b.cancelledAt !== null ? `${b.name} (cancelled)` : b.name,
      }));
    return { group: GROUP_LABEL[t], items };
  }).filter((g) => g.items.length > 0);
  return (
    <Select
      data={data}
      description="Account and lines auto-fill from the bill's defaults; you can edit either."
      label="Bill"
      placeholder="Select a bill…"
      required
      value={billId || null}
      onChange={(v) => onChange(v ?? "")}
    />
  );
}
