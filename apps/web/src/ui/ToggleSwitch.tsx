'use client';

import type { ChangeEvent } from 'react';

/** Przełącznik: prawdziwy checkbox (klawiatura, czytniki), wygląd w CSS. */
export function ToggleSwitch({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="ui-switch" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.checked)} />
      <span className="ui-switch-track" aria-hidden="true" />
    </label>
  );
}
