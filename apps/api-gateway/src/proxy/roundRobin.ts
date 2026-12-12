export type TargetPicker = (() => string) & {
  markUnhealthy: (url: string) => void;
};

export function roundRobin(urls: string[], cooldownMs = 15_000): TargetPicker {
  let index = 0;
  const unhealthyUntil = new Map<string, number>();

  const pick = (() => {
    const now = Date.now();
    const total = urls.length;

    for (let offset = 0; offset < total; offset++) {
      const candidateIdx = (index + offset) % total;
      const candidate = urls[candidateIdx]!;
      const until = unhealthyUntil.get(candidate);

      if (until === undefined || now >= until) {
        if (until !== undefined) {
          unhealthyUntil.delete(candidate);
        }
        index = (candidateIdx + 1) % total;
        return candidate;
      }
    }

    // All targets are in cooldown; fall back to normal rotation
    const fallback = urls[index % total]!;
    index = (index + 1) % total;
    return fallback;
  }) as TargetPicker;

  pick.markUnhealthy = (url: string) => {
    unhealthyUntil.set(url, Date.now() + cooldownMs);
  };

  return pick;
}
