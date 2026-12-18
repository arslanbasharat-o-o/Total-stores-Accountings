"use client";

import * as React from "react";
import { Button, Modal } from "@/components/ui";

const STEPS = [
  {
    title: "1. Start with a confirmed opening balance",
    body: "A manager confirms how much physical cash is in the store on a starting date. Everything on or after that date adds to or subtracts from that balance, carrying forward from day to day and month to month.",
  },
  {
    title: "2. Import daily POS cash",
    body: "Uploading a POS register sheet brings in processed Cash sales and subtracts signed Cash returns. That POS number stays locked as the source expectation so staff declarations cannot overwrite it.",
  },
  {
    title: "3. Record cash used (Cash use)",
    body: "Open a day and add a separate line for each expense (with a receipt attached and linked), employee loan, loan repayment, or other withdrawal. Giving a loan reduces cash held and tracks who owes it. Recording a repayment adds cash back.",
  },
  {
    title: "4. Add transaction references",
    body: "Use the Transaction references tab for special POS cash-labeled transactions, such as owner or employee business-line payments. Enter the transaction number and amount, then choose whether it is reference only, POS cash with no physical cash received, or physical cash paid out.",
  },
  {
    title: "5. Count physical cash",
    body: "Count the actual cash in the store and enter it as the physical closing count. The app compares your count against expected closing cash. If they do not match, the difference shows as a discrepancy and requires a note explaining why.",
  },
  {
    title: "6. Record cash collections",
    body: "When cash is picked up from a store, a manager records the actual amount collected and who collected it. Partial collections are allowed, and any uncollected cash stays in the store balance. A physical collection does not verify a bank deposit.",
  },
];

export function CashGuideModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="How cash management works"
      width="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 text-sm text-foreground">
        <p className="readable-copy text-muted-foreground">
          Each store keeps one running cash balance instead of starting from
          $0.00 every day. Any cash left at the end of a day stays in the
          store balance until it is spent or collected.
        </p>

        <div className="space-y-3">
          {STEPS.map((step) => (
            <div
              key={step.title}
              className="rounded-lg border border-border bg-muted/20 p-3.5"
            >
              <h3 className="text-sm font-medium text-foreground">
                {step.title}
              </h3>
              <p className="readable-copy mt-1 text-xs leading-relaxed text-muted-foreground">
                {step.body}
              </p>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 rounded-lg border border-border bg-card p-3.5 text-xs">
          <p className="font-medium text-foreground">How the math works</p>
          <p className="text-muted-foreground">
            <strong className="text-foreground">Expected closing cash</strong> =
            Opening balance + POS/manual cash + Loan repayments − Expenses −
            Loans − Reference adjustments − Collections
          </p>
          <p className="text-muted-foreground">
            <strong className="text-foreground">Discrepancy</strong> = Actual
            physical count − Expected closing cash
          </p>
        </div>
      </div>
    </Modal>
  );
}
