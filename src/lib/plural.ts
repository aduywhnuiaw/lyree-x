/**
 * Russian plural forms: pluralRu(1, "строка", "строки", "строк") → "строка".
 * Handles 0, 1, 2–4, 5–20, 21, 22, 25, 111, 112, etc. correctly.
 */
export function pluralRu(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const value = Math.abs(Math.trunc(count));
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 14) {
    return many;
  }
  const mod10 = value % 10;
  if (mod10 === 1) {
    return one;
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return few;
  }
  return many;
}

export function pluralizeRu(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  return `${count} ${pluralRu(count, one, few, many)}`;
}
