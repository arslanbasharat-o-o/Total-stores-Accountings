"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Lock, Mail, Wallet } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import { Alert, Button, Field, Input, toast } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [remember, setRemember] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<{ mustChangePassword: boolean }>("/api/auth/login", {
        email,
        password,
        remember,
      });
      router.push(result.mustChangePassword ? "/profile" : "/dashboard");
      toast.success("Signed in");
      router.refresh();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page grid min-h-screen bg-background text-foreground lg:grid-cols-[1.05fr_1fr]">
      <div className="login-brand-panel hidden border-r border-sidebar-border bg-brand-panel text-brand-panel-foreground lg:flex lg:flex-col lg:justify-center lg:gap-20 lg:p-12">
        <div className="flex items-center gap-3 text-2xl font-semibold">
          <span className="flex size-12 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Wallet className="h-6 w-6" strokeWidth={1.5} />
          </span>
          <span>{DEFAULT_BRAND_NAME}</span>
        </div>
        <div className="max-w-md">
          <h1 className="hero-title font-medium">
            Track store expenses and staff pay. Match payments to bank statements.
          </h1>
        </div>
      </div>

      <div className="login-form-panel flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-2 text-lg font-semibold">
              <Wallet className="h-5 w-5 text-primary" strokeWidth={1.5} />
              <span>{DEFAULT_BRAND_NAME}</span>
            </div>
          </div>
          <h2 className="page-title mb-6 font-medium text-foreground">Sign in</h2>

          <form onSubmit={submit} className="auth-form space-y-4">
            {error && <Alert tone="error">{error}</Alert>}
            <Field label="Email or username">
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                <Input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="auth-form-input pl-9"
                  placeholder="you@company.com"
                  autoComplete="username"
                  required
                />
              </div>
            </Field>
            <Field label="Password">
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                <Input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="auth-form-input pl-9"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
              </div>
            </Field>
            <div className="flex items-center justify-between text-xs">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                Keep me signed in
              </label>
              <Link href="/forgot-password" className="font-medium text-primary hover:underline">
                Forgot password?
              </Link>
            </div>
            <Button type="submit" loading={loading} className="w-full">
              Sign in <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
