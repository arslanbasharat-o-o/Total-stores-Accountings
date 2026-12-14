"use client";

import * as React from "react";
import Link from "next/link";
import { api, formatApiError } from "@/lib/client";
import { Alert, Button, Field, Input } from "@/components/ui";
import { EMAIL_ERROR, EMAIL_HINT, isValidEmail } from "@/lib/validation";

export default function ForgotPasswordPage() {
  const [email, setEmail] = React.useState("");
  const [message, setMessage] = React.useState<string | null>(null);
  const [resetUrl, setResetUrl] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [emailAttempted, setEmailAttempted] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setEmailAttempted(true);
      setEmailError(EMAIL_ERROR);
      emailRef.current?.focus();
      return;
    }
    setEmailError(null);
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<{ message: string; resetUrl?: string }>("/api/auth/forgot-password", { email });
      setMessage(result.message);
      setResetUrl(result.resetUrl ?? null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-12">
      <h1 className="page-title mb-6 text-balance font-medium text-foreground">Reset password</h1>
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {message && <Alert tone="success">{message}</Alert>}
        {resetUrl && (
          <Alert tone="info" title="Email isn’t configured">
            Reset link:{" "}
            <Link href={resetUrl} className="break-all font-medium underline">
              {resetUrl}
            </Link>
          </Alert>
        )}
        <Field label="Email" hint={EMAIL_HINT} error={emailError ?? undefined}>
          <Input
            ref={emailRef}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(event) => {
              const value = event.target.value;
              setEmail(value);
              if (emailAttempted) setEmailError(isValidEmail(value) ? null : EMAIL_ERROR);
            }}
            placeholder="name@example.com"
            required
          />
        </Field>
        <Button type="submit" loading={loading} className="w-full">
          Request reset link
        </Button>
        <Link href="/login" className="block text-center text-xs font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </form>
    </div>
  );
}
