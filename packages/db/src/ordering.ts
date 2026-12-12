// Kontrola numeracji migracji (rejestr w planie M0 rezerwuje numery dla innych zadań).
export function assertContiguous(names: string[], opts: { allowGaps?: boolean } = {}): void {
  const nums = names.map((n) => {
    const m = /^(\d{4})_.+\.sql$/.exec(n);
    if (!m) throw new Error(`Zła nazwa migracji: ${n}`);
    return Number(m[1]);
  });
  if (nums.length === 0) return;
  if (nums[0] !== 0) throw new Error('Numeracja musi zaczynać się od 0000');
  for (let i = 1; i < nums.length; i++) {
    const prev = nums[i - 1] as number;
    const cur = nums[i] as number;
    if (cur === prev) throw new Error(`Numer migracji: duplikat ${cur}`);
    if (!opts.allowGaps && cur !== prev + 1) throw new Error(`Numer migracji: luka między ${prev} a ${cur}`);
  }
}
