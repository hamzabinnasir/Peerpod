export async function fetchWithRetry(
  url: string,
  init: RequestInit | (() => RequestInit),
  options: { attempts?: number; retryStatuses?: number[] } = {},
): Promise<Response> {
  const attempts = options.attempts ?? 3;
  const retryStatuses = new Set(options.retryStatuses ?? [408, 429, 502, 503, 504]);
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const reqInit = typeof init === 'function' ? init() : init;
      const response = await fetch(url, reqInit);
      if (response.ok || !retryStatuses.has(response.status) || attempt === attempts) return response;
    } catch (error) {
      lastError = error;
      if (attempt === attempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, rDelay(attempt)));
  }

  throw lastError instanceof Error ? lastError : new Error('External request failed');
}

function rDelay(attempt: number) {
  return 250 * 2 ** (attempt - 1);
}
