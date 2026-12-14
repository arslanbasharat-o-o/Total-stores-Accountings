"use client";

import * as React from "react";
import { Alert, Button, Card, CardHeader, Field, Input, LoadingBlock, toast } from "@/components/ui";
import { api, formatApiError } from "@/lib/client";
import { parseAmountToCents } from "@/lib/money";

interface LinkData {
  expiresAt: string;
  employeeName: string;
  storeName: string | null;
}

export default function EmployeeBankVerificationForm({ token }: { token: string }) {
  const [data, setData] = React.useState<LinkData | null>(null);
  const [amount, setAmount] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [verified, setVerified] = React.useState(false);

  React.useEffect(() => {
    api.get<LinkData>(`/api/employee-bank-verification/${encodeURIComponent(token)}`)
      .then(setData)
      .catch((err) => setError(formatApiError(err)))
      .finally(() => setLoading(false));
  }, [token]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post(`/api/employee-bank-verification/${encodeURIComponent(token)}`, { amountCents: parseAmountToCents(amount) });
      setVerified(true);
      toast.success("Bank details verified");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <main className="flex min-h-screen items-center justify-center bg-background p-4"><LoadingBlock /></main>;
  if (error && !data) {
    return <main className="flex min-h-screen items-center justify-center bg-background p-4"><Card className="w-full max-w-lg"><CardHeader title="Bank verification" /><div className="p-5"><Alert tone="error">{error}</Alert></div></Card></main>;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-lg overflow-hidden">
        <CardHeader title={verified ? "Bank details verified" : "Verify your bank details"} />
        <div className="space-y-5 p-5 sm:p-6">
          {verified ? (
            <Alert tone="success">Your deposit amount matched. Your bank details are now verified. You can close this page.</Alert>
          ) : (
            <>
              {error && <Alert tone="error">{error}</Alert>}
              <div className="space-y-1 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">{data?.employeeName}</p>
                {data?.storeName && <p>{data.storeName}</p>}
                <p>This link expires {data ? new Date(data.expiresAt).toLocaleDateString() : "soon"}.</p>
              </div>
              <Alert tone="info">Check your bank activity for the small deposit sent by your manager. Enter its exact amount below. The amount is checked against the amount your manager recorded.</Alert>
              <form onSubmit={submit} className="space-y-4">
                <Field label="Deposit amount" hint="Enter an amount from $3.00 to $4.00">
                  <Input inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" required />
                </Field>
                <div className="flex justify-end border-t border-border pt-4">
                  <Button type="submit" loading={saving} loadingLabel="Checking amount…">Verify bank</Button>
                </div>
              </form>
            </>
          )}
        </div>
      </Card>
    </main>
  );
}
