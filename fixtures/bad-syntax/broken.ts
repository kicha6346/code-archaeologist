// Intentionally malformed TypeScript syntax to verify error recovery.
export function broken() {
  const x = ;
  return x;
}

export const stillHere = 1;
