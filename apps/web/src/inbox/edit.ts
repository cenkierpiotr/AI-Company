// Edycja inline: tylko pole z treścią narracyjną. Typy bez takiego pola (np. płatność) nie są edytowalne.
const FIELD: ReadonlyArray<[RegExp, string]> = [
  [/^intent\.email\./, 'body'],
  [/^intent\.task\./, 'description'],
];

export function editableField(type: string): string | null {
  return FIELD.find(([re]) => re.test(type))?.[1] ?? null;
}

export function applyEdit(type: string, payload: Record<string, unknown>, text: string): Record<string, unknown> {
  const f = editableField(type);
  if (f === null) throw new Error('Ten typ szkicu nie jest edytowalny.');
  return { ...payload, [f]: text };
}
