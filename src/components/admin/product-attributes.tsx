"use client";

import { useId, useState } from "react";
import { useAdminDraftChange } from "@/components/admin/admin-form";

type Entry = { id: number; name: string; kind: string; value: string };

export function ProductAttributes({
  values,
}: {
  values: Record<string, unknown>;
}) {
  const prefix = useId();
  const mark = useAdminDraftChange();
  const [entries, setEntries] = useState<Entry[]>(() =>
    Object.entries(values).map(([name, value], id) => ({
      id,
      name,
      kind: typeof value,
      value: typeof value === "string" ? value : JSON.stringify(value),
    })),
  );
  function edit(id: number, changes: Partial<Entry>) {
    mark();
    setEntries((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...changes } : row)),
    );
  }

  let serialized = "";
  try {
    const selected = entries.filter((row) => row.name.trim());
    if (new Set(selected.map((row) => row.name)).size !== selected.length)
      throw new Error();
    serialized = JSON.stringify(
      Object.fromEntries(
        selected.map((row) => [
          row.name,
          row.kind === "string" ? row.value : JSON.parse(row.value),
        ]),
      ),
    );
  } catch {
    // An invalid structured value is rejected by the existing server form validation.
  }

  return (
    <fieldset className="grid gap-3 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-bold">Atributos do produto</legend>
      <input
        data-admin-track
        data-admin-draft={JSON.stringify(entries)}
        type="hidden"
        name="characteristics"
        value={serialized}
      />
      {entries.map((row) => (
        <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]" key={row.id}>
          <label className="grid gap-1 text-xs">
            Atributo
            <input
              className="rounded-lg border border-border bg-background px-2 py-1.5"
              maxLength={80}
              value={row.name}
              onChange={(e) => edit(row.id, { name: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-xs" htmlFor={prefix + row.id}>
            Valor
            {row.kind === "boolean" ? (
              <select
                id={prefix + row.id}
                className="rounded-lg border border-border bg-background px-2 py-1.5"
                value={row.value}
                onChange={(e) => edit(row.id, { value: e.target.value })}
              >
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            ) : row.kind === "object" ? (
              <textarea
                id={prefix + row.id}
                className="rounded-lg border border-border bg-background px-2 py-1.5"
                rows={2}
                value={row.value}
                onChange={(e) => edit(row.id, { value: e.target.value })}
              />
            ) : (
              <input
                id={prefix + row.id}
                className="rounded-lg border border-border bg-background px-2 py-1.5"
                type={row.kind === "number" ? "number" : "text"}
                step="any"
                value={row.value}
                onChange={(e) => edit(row.id, { value: e.target.value })}
              />
            )}
          </label>
          <button
            type="button"
            className="text-link justify-self-start self-end px-2 py-1.5"
            aria-label={`Remover atributo ${row.name}`}
            onClick={() => {
              setEntries((rows) => rows.filter((r) => r.id !== row.id));
              mark();
            }}
          >
            Remover
          </button>
        </div>
      ))}
      {!serialized && (
        <p role="alert" className="text-sm text-error">
          Confira os valores estruturados e os nomes repetidos.
        </p>
      )}
      <button
        type="button"
        className="button-secondary justify-self-start"
        disabled={entries.length >= 40}
        onClick={() => {
          setEntries((rows) => [
            ...rows,
            {
              id: (rows.at(-1)?.id ?? -1) + 1,
              name: "",
              kind: "string",
              value: "",
            },
          ]);
          mark();
        }}
      >
        Adicionar atributo
      </button>
    </fieldset>
  );
}
