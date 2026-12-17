export type TargetPicker = (() => string) & {
  urls: string[];
  markUnhealthy: (url: string) => void;
  markHealthy: (url: string) => void;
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

  pick.urls = [...urls];

  pick.markUnhealthy = (url: string) => {
    unhealthyUntil.set(url, Date.now() + cooldownMs);
  };

  pick.markHealthy = (url: string) => {
    unhealthyUntil.delete(url);
  };

  return pick;
}

export function toReadinessUrl(targetUrl: string): string {
  const httpBase = targetUrl.replace(/^ws(s?):/i, 'http$1:');
  return new URL('/ready', httpBase).toString();
}

export async function probeTargetReadiness(
  picker: TargetPicker,
  timeoutMs = 2_500,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await Promise.all(
    picker.urls.map(async (targetUrl) => {
      try {
        const res = await fetchFn(toReadinessUrl(targetUrl), {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) {
          picker.markHealthy(targetUrl);
        } else {
          picker.markUnhealthy(targetUrl);
        }
      } catch {
        picker.markUnhealthy(targetUrl);
      }
    }),
  );
}

export function startReadinessPoller(
  pickers: TargetPicker[],
  options?: {
    intervalMs?: number;
    timeoutMs?: number;
    fetchFn?: typeof fetch;
  },
): () => void {
  const intervalMs = options?.intervalMs ?? 10_000;
  const timeoutMs = options?.timeoutMs ?? 2_500;
  const fetchFn = options?.fetchFn ?? fetch;

  const pollOnce = () =>
    Promise.all(pickers.map((picker) => probeTargetReadiness(picker, timeoutMs, fetchFn)));

  void pollOnce();
  const timer = setInterval(() => {
    void pollOnce();
  }, intervalMs);
  timer.unref?.();

  return () => {
    clearInterval(timer);
  };
}
