"use client";

import * as React from "react";
import Link from "next/link";
import { api, formatApiError } from "@/lib/client";
import { Alert, Button, Card, CardHeader, Field, Input } from "@/components/ui";

type Help = { answer: string; links: { title: string; href: string }[] };

export function HomeAssistant() {
  const [question, setQuestion] = React.useState("");
  const [result, setResult] = React.useState<Help | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  return (
    <Card className="mb-4">
      <CardHeader title="Need a hand?" />
      <form className="space-y-3 px-4 pb-4" onSubmit={async (event) => {
        event.preventDefault();
        if (loading || !question.trim()) return;
        setLoading(true);
        setError("");
        try { setResult(await api.post<Help>("/api/assistant", { question: question.trim() })); }
        catch (err) { setError(formatApiError(err)); }
        finally { setLoading(false); }
      }}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <Field label="Ask about a task"><Input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={500} placeholder="How do I place a supply order?" /></Field>
          </div>
          <Button type="submit" loading={loading} loadingLabel="Looking up…" disabled={!question.trim()}>Ask</Button>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {result && <div aria-live="polite" className="space-y-2 border-t border-border pt-3 text-sm">
          <p>{result.answer}</p>
          {result.links.length > 0 && <div className="flex flex-wrap gap-3">
            {result.links.map((link) => <Link key={link.title} className="text-primary underline underline-offset-4" href={link.href}>{link.title}</Link>)}
          </div>}
        </div>}
      </form>
    </Card>
  );
}
