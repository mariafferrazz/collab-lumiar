export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const ordered = [...items];
  for (let index = ordered.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(random() * (index + 1));
    [ordered[index], ordered[selected]] = [ordered[selected], ordered[index]];
  }
  return ordered;
}
