"use client";

import { useState } from "react";
import { Icon } from "./icon";

export function CopyField({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      {label ? <span className="label">{label}</span> : null}
      <div className="flex items-start gap-2">
        <code className="code-pill min-w-0 flex-1">{value}</code>
        <button
          type="button"
          onClick={copy}
          className="btn btn-secondary btn-sm shrink-0"
          aria-label={`Copier ${label ?? "la valeur"}`}
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
          <span>{copied ? "Copié" : "Copier"}</span>
        </button>
      </div>
    </div>
  );
}
