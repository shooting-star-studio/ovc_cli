"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useState } from "react";
import { Markdown } from "./app/Markdown";

/** A Markdown textarea with a Preview tab. */
export function MarkdownField({ label, value, onChange, rows = 8 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) {
  const [preview, setPreview] = useState(false);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <ToggleGroup className="opts" aria-label={`${label} view`} value={preview ? "preview" : "write"} onValueChange={(v) => setPreview(v === "preview")}>
        <ToggleGroupItem value="write">Write</ToggleGroupItem>
        <ToggleGroupItem value="preview">Preview</ToggleGroupItem>
      </ToggleGroup>
      {preview ? (
        <div className="readme mdpreview">{value.trim() ? <Markdown source={value} /> : <p className="dim">Nothing to preview.</p>}</div>
      ) : (
        <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder="What changes, and why. Markdown works." />
      )}
    </div>
  );
}
