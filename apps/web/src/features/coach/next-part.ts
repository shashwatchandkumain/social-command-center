/** "The doll" becomes "The doll, part 2", and "The doll, Part 2 #shorts" becomes "The doll, Part 3". */
export function nextPart(title: string): string {
  const plain = title.replace(/\s*#\S+/g, '').trim().slice(0, 180) || title.slice(0, 180);
  const part = /\b(part)\s*(\d{1,3})\b/i;
  return part.test(plain) ? plain.replace(part, (_, word: string, n: string) => `${word} ${Number(n) + 1}`) : `${plain}, part 2`;
}
