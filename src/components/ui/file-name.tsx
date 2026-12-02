"use client";

/** Shows the start and extension of a long file name; the full name remains available. */
export function FileName({ name, className }: { name: string; className?: string }) {
  const extensionAt = name.lastIndexOf(".");
  const hasExtension = extensionAt > 0 && extensionAt < name.length - 1;
  const stem = hasExtension ? name.slice(0, extensionAt) : name;
  const extension = hasExtension ? name.slice(extensionAt) : "";

  return (
    <span className={`inline-flex w-full min-w-0 items-baseline ${className ?? ""}`} title={name}>
      <span aria-hidden="true" className="min-w-0 truncate">{stem}</span>
      {extension && <span aria-hidden="true" className="shrink-0">{extension}</span>}
      <span className="sr-only">{name}</span>
    </span>
  );
}
