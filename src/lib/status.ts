export type DisplayStatus =
  | "AWAITING_AMOUNT"
  | "UPCOMING"
  | "DUE"
  | "OVERDUE"
  | "PARTIALLY_PAID"
  | "MARKED_PAID"
  | "AWAITING_BANK_CLEARANCE"
  | "PARTIALLY_BANK_VERIFIED"
  | "BANK_VERIFIED"
  | "CASH_EVIDENCE_VERIFIED"
  | "PAYMENT_MISMATCH"
  | "DUPLICATE_SUSPECTED"
  | "PAYMENT_REVERSED"
  | "CANCELLED"
  | "UNRECONCILED";

export const STATUS_STYLES: Record<string, { label: string; dot: string }> = {
  AWAITING_AMOUNT: {
    label: "Awaiting amount",
    dot: "bg-muted-foreground",
  },
  UPCOMING: {
    label: "Upcoming",
    dot: "bg-info",
  },
  DUE: {
    label: "Due",
    dot: "bg-warning",
  },
  OVERDUE: {
    label: "Overdue",
    dot: "bg-destructive",
  },
  PARTIALLY_PAID: {
    label: "Partially paid",
    dot: "bg-warning",
  },
  MARKED_PAID: {
    label: "Marked as paid",
    dot: "bg-info",
  },
  AWAITING_BANK_CLEARANCE: {
    label: "Awaiting bank clearance",
    dot: "bg-warning",
  },
  PARTIALLY_BANK_VERIFIED: {
    label: "Partially bank verified",
    dot: "bg-success",
  },
  BANK_VERIFIED: {
    label: "Bank verified",
    dot: "bg-success",
  },
  CASH_EVIDENCE_VERIFIED: {
    label: "Cash evidence verified",
    dot: "bg-success",
  },
  PAYMENT_MISMATCH: {
    label: "Payment mismatch",
    dot: "bg-warning",
  },
  DUPLICATE_SUSPECTED: {
    label: "Duplicate suspected",
    dot: "bg-warning",
  },
  PAYMENT_REVERSED: {
    label: "Payment reversed",
    dot: "bg-muted-foreground",
  },
  CANCELLED: {
    label: "Cancelled",
    dot: "bg-muted-foreground",
  },
  UNRECONCILED: {
    label: "Unreconciled",
    dot: "bg-muted-foreground",
  },
  UNPAID: {
    label: "Unpaid",
    dot: "bg-destructive",
  },
  PAID: {
    label: "Marked as paid",
    dot: "bg-info",
  },
  OVERPAID: {
    label: "Overpaid",
    dot: "bg-warning",
  },
  REVERSED: {
    label: "Reversed",
    dot: "bg-muted-foreground",
  },
  NOT_REQUIRED: {
    label: "No approval needed",
    dot: "bg-muted-foreground",
  },
  PENDING: {
    label: "Pending approval",
    dot: "bg-warning",
  },
  APPROVED: {
    label: "Approved",
    dot: "bg-success",
  },
  REJECTED: {
    label: "Rejected",
    dot: "bg-destructive",
  },
  OPEN: {
    label: "Open",
    dot: "bg-destructive",
  },
  IN_REVIEW: {
    label: "In review",
    dot: "bg-warning",
  },
  RESOLVED: {
    label: "Resolved",
    dot: "bg-success",
  },
  REOPENED: {
    label: "Reopened",
    dot: "bg-warning",
  },
  IGNORED: {
    label: "Ignored",
    dot: "bg-muted-foreground",
  },
  HIGH: {
    label: "High confidence",
    dot: "bg-success",
  },
  MEDIUM: {
    label: "Medium confidence",
    dot: "bg-warning",
  },
  LOW: {
    label: "Low confidence",
    dot: "bg-muted-foreground",
  },
};

export function statusStyle(key: string | null | undefined) {
  return (
    STATUS_STYLES[key ?? "UNRECONCILED"] ?? {
      label: (key ?? "Unknown").replaceAll("_", " "),
      dot: "bg-muted-foreground",
    }
  );
}

export interface PayableStatusFields {
  cancelledAt?: Date | string | null;
  duplicateSuspected?: boolean;
  paymentMismatch?: boolean;
  obligationStatus: string;
  paymentStatus: string;
  bankStatus: string;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents?: number;
  reversedCents?: number;
}

/**
 * Derive the human-facing lifecycle status. Underlying obligation, payment,
 * bank and approval statuses remain stored separately and are never collapsed
 * into this single value.
 */
export function derivePayableStatus(p: PayableStatusFields): DisplayStatus {
  if (p.cancelledAt) return "CANCELLED";
  if (p.duplicateSuspected) return "DUPLICATE_SUSPECTED";
  if (p.paymentMismatch) return "PAYMENT_MISMATCH";
  if (p.obligationStatus === "AWAITING_AMOUNT") return "AWAITING_AMOUNT";
  if (p.obligationStatus === "CANCELLED") return "CANCELLED";

  const cashVerified = p.cashVerifiedCents ?? 0;
  if (
    (p.bankStatus === "RECONCILED" || p.bankStatus === "CASH_EVIDENCE_VERIFIED") &&
    p.verifiedCents + cashVerified >= p.totalAmountCents &&
    p.totalAmountCents > 0
  ) {
    return p.bankStatus === "CASH_EVIDENCE_VERIFIED" ? "CASH_EVIDENCE_VERIFIED" : "BANK_VERIFIED";
  }
  if (p.verifiedCents > 0) return "PARTIALLY_BANK_VERIFIED";
  if ((p.reversedCents ?? 0) > 0 && p.paidCents <= 0) return "PAYMENT_REVERSED";
  if (p.paidCents > p.totalAmountCents && p.totalAmountCents > 0) return "MARKED_PAID";
  if (p.paidCents >= p.totalAmountCents && p.totalAmountCents > 0) return "MARKED_PAID";
  if (p.paidCents > 0) return "PARTIALLY_PAID";
  if (p.obligationStatus === "OVERDUE") return "OVERDUE";
  if (p.obligationStatus === "DUE") return "DUE";
  return "UPCOMING";
}

export const EXCEPTION_TYPE_LABELS: Record<string, string> = {
  MARKED_PAID_NOT_IN_BANK: "Marked as paid but not found in bank",
  BANK_PAYMENT_NOT_RECORDED: "Bank payment not recorded internally",
  AMOUNT_MISMATCH: "Incorrect payment amount",
  PARTIAL_SETTLEMENT: "Partial bank settlement",
  DUPLICATE_PAYMENT: "Duplicate payment",
  DUPLICATE_BANK_TRANSACTION: "Duplicate bank transaction",
  WRONG_VENDOR: "Wrong vendor",
  WRONG_ACCOUNT: "Wrong financial account",
  OVERPAYMENT: "Overpayment",
  UNDERPAYMENT: "Underpayment",
  UNIDENTIFIED_BANK_TRANSACTION: "Unidentified bank transaction",
  RETURNED_CHECK: "Returned check",
  REVERSED_ACH: "Reversed ACH",
  MISSING_BANK_STATEMENT: "Missing bank statement",
  INCOMPLETE_STATEMENT_COVERAGE: "Incomplete statement coverage",
  MISSING_EXPENSE_AMOUNT: "Missing expense amount",
  UNPAID_SALARY: "Unpaid employee salary",
  UNPAID_RECURRING_EXPENSE: "Unpaid recurring expense",
  MULTI_MONTH_OVERDUE: "Multiple months overdue",
  STATEMENT_BALANCE_MISMATCH: "Statement balance mismatch",
  IMPORT_ERROR: "Import error",
};
