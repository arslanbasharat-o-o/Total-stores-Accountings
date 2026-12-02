"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, formatApiError } from "@/lib/client";
import { Alert, Button, Field, Input } from "@/components/ui";

function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/reset-password", { token, password });
      setDone(true);
      setTimeout(() => router.push("/login"), 1200);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <Alert tone="error" title="This reset link is incomplete">
        Request another link from the{" "}
        <Link href="/forgot-password" className="font-medium underline">
          password reset page
        </Link>
      </Alert>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      {done && <Alert tone="success">Password updated. Redirecting to sign in.</Alert>}
      <Field label="New password">
        <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
      </Field>
      <Field label="Confirm new password">
        <Input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required />
      </Field>
      <Button type="submit" loading={loading} className="w-full">
        Update password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-12">
      <h1 className="page-title mb-6 text-balance font-medium text-foreground">Choose a new password</h1>
      <React.Suspense fallback={null}>
        <ResetForm />
      </React.Suspense>
    </div>
  );
}
