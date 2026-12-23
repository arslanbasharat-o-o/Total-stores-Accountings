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
  ACTIVE: {
    label: "Active",
    dot: "bg-success",
  },
  INACTIVE: {
    label: "Inactive",
    dot: "bg-muted-foreground",
  },
  PAUSED: {
    label: "Paused",
    dot: "bg-muted-foreground",
  },
  ON_LEAVE: {
    label: "On leave",
    dot: "bg-warning",
  },
  TERMINATED: {
    label: "Terminated",
    dot: "bg-muted-foreground",
  },
  CLOSED: {
    label: "Closed",
    dot: "bg-muted-foreground",
  },
  COVERED: {
    label: "Covered",
    dot: "bg-success",
  },
  MISSING: {
    label: "Missing",
    dot: "bg-destructive",
  },
  ADJUSTED: {
    label: "Adjusted",
    dot: "bg-warning",
  },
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
    label: "Waiting for bank",
    dot: "bg-warning",
  },
  PARTIALLY_BANK_VERIFIED: {
    label: "Partially matched",
    dot: "bg-success",
  },
  BANK_VERIFIED: {
    label: "Confirmed in bank",
    dot: "bg-success",
  },
  CASH_EVIDENCE_VERIFIED: {
    label: "Cash confirmed",
    dot: "bg-success",
  },
  CASH_RECORDED: {
    label: "Cash recorded",
    dot: "bg-info",
  },
  PAYMENT_MISMATCH: {
    label: "Payment mismatch",
    dot: "bg-warning",
  },
  DUPLICATE_SUSPECTED: {
    label: "Possible duplicate",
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
  SUBMITTED: {
    label: "Requested",
    dot: "bg-warning",
  },
  FULFILLED: {
    label: "Fulfilled",
    dot: "bg-success",
  },
  SUGGESTED: {
    label: "Suggested",
    dot: "bg-warning",
  },
  CONFIRMED: {
    label: "Confirmed",
    dot: "bg-success",
  },
  FAILED: {
    label: "Failed",
    dot: "bg-destructive",
  },
  UPLOADED: {
    label: "Uploaded",
    dot: "bg-info",
  },
  PREVIEWED: {
    label: "Previewed",
    dot: "bg-info",
  },
  PROCESSING: {
    label: "Processing",
    dot: "bg-info",
  },
  IMPORTED: {
    label: "Imported",
    dot: "bg-success",
  },
  NEEDS_REVIEW: {
    label: "Needs review",
    dot: "bg-warning",
  },
  UNRECONCILED: {
    label: "Unmatched",
    dot: "bg-muted-foreground",
  },
  PARTIALLY_RECONCILED: {
    label: "Partly confirmed",
    dot: "bg-warning",
  },
  RECONCILED: {
    label: "Confirmed in bank",
    dot: "bg-success",
  },
  RECORDED: {
    label: "Recorded",
    dot: "bg-info",
  },
  UNPAID: {
    label: "Unpaid",
    dot: "bg-destructive",
  },
  PAID: {
    label: "Paid",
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
    label: "Pending",
    dot: "bg-warning",
  },
  VERIFIED: {
    label: "Verified",
    dot: "bg-success",
  },
  PICKED_UP: {
    label: "Picked up",
    dot: "bg-success",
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
    label: "Strong match",
    dot: "bg-success",
  },
  MEDIUM: {
    label: "Possible match",
    dot: "bg-warning",
  },
  LOW: {
    label: "Weak match",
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
  MARKED_PAID_NOT_IN_BANK: "Paid in app, not in bank",
  BANK_PAYMENT_NOT_RECORDED: "Bank payment not recorded",
  AMOUNT_MISMATCH: "Wrong payment amount",
  PARTIAL_SETTLEMENT: "Partial bank match",
  DUPLICATE_PAYMENT: "Duplicate payment",
  DUPLICATE_BANK_TRANSACTION: "Duplicate bank entry",
  WRONG_VENDOR: "Wrong vendor",
  WRONG_ACCOUNT: "Wrong bank account",
  OVERPAYMENT: "Overpaid",
  UNDERPAYMENT: "Underpaid",
  UNIDENTIFIED_BANK_TRANSACTION: "Unmatched bank entry",
  RETURNED_CHECK: "Returned check",
  REVERSED_ACH: "Reversed bank transfer",
  MISSING_BANK_STATEMENT: "Missing bank statement",
  INCOMPLETE_STATEMENT_COVERAGE: "Missing bank account statement",
  MISSING_EXPENSE_AMOUNT: "Missing expense amount",
  UNPAID_SALARY: "Unpaid salary",
  UNPAID_RECURRING_EXPENSE: "Unpaid recurring expense",
  MULTI_MONTH_OVERDUE: "Multiple months overdue",
  STATEMENT_BALANCE_MISMATCH: "Statement balance mismatch",
  IMPORT_ERROR: "Import problem",
};
