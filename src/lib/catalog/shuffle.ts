export function shuffle<T>(items: readonly T[]): T[] {
  const ordered = [...items];
  for (let index = ordered.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(Math.random() * (index + 1));
    [ordered[index], ordered[selected]] = [ordered[selected], ordered[index]];
  }
  return ordered;
}
