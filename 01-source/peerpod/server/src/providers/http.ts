export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: { attempts?: number; retryStatuses?: number[] } = {},
): Promise<Response> {
  const attempts = options.attempts ?? 3;
  const retryStatuses = new Set(options.retryStatuses ?? [408, 429, 502, 503, 504]);
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.ok || !retryStatuses.has(response.status) || attempt === attempts) return response;
    } catch (error) {
      lastError = error;
      if (attempt === attempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
  }

  throw lastError instanceof Error ? lastError : new Error('External request failed');
}
