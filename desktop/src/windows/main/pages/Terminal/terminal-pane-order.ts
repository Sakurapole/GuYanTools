export function reconcilePaneOrder(
  order: readonly string[],
  currentKeys: readonly string[],
  sessionReplacements: Readonly<Record<string, string>> = {}
) {
  const nextKeySet = new Set(currentKeys);
  const reconciled: string[] = [];
  const seen = new Set<string>();
  for (const key of order) {
    let nextKey = key;
    const visited = new Set<string>();
    while (sessionReplacements[nextKey] && !visited.has(nextKey)) {
      visited.add(nextKey);
      nextKey = sessionReplacements[nextKey];
    }

    if (nextKeySet.has(nextKey) && !seen.has(nextKey)) {
      reconciled.push(nextKey);
      seen.add(nextKey);
    }
  }

  for (const key of currentKeys) {
    if (!seen.has(key)) {
      reconciled.push(key);
      seen.add(key);
    }
  }

  return reconciled;
}
