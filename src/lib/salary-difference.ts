export interface SalaryBreakdownAmounts {
  regularCents: number | null;
  overtimeCents: number | null;
  bonusCents: number | null;
  commissionCents: number | null;
  chargebackCents: number | null;
  deductionsCents: number | null;
  netSalaryCents: number;
}

export function salaryBreakdownDifferenceCents(record: SalaryBreakdownAmounts): number | null {
  if ([record.regularCents, record.overtimeCents, record.bonusCents, record.commissionCents].every((amount) => amount === null)) {
    return null;
  }

  return (record.regularCents ?? 0)
    + (record.overtimeCents ?? 0)
    + (record.bonusCents ?? 0)
    + (record.commissionCents ?? 0)
    - (record.chargebackCents ?? 0)
    - (record.deductionsCents ?? 0)
    - record.netSalaryCents;
}
