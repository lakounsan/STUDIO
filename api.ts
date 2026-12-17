export interface ApiErrorShape {
  error?: string;
  message?: string;
}

function summarizeNonJsonBody(status: number, rawText: string, fallback: string): string {
  const cleaned = rawText
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (status === 413) {
    return "Upload chunk was rejected as too large by the server gateway (HTTP 413). Please try again.";
  }
  if (status === 502 || status === 503 || status === 504) {
    return `Server is temporarily busy or restarting (HTTP ${status}). Please wait a moment and try again.`;
  }
  if (status === 404) {
    return "API route not found (HTTP 404). Check that the Render backend is deployed and the Vercel /api rewrite points to its correct URL.";
  }
  if (cleaned) {
    const snippet = cleaned.length > 160 ? `${cleaned.slice(0, 160)}…` : cleaned;
    return `${fallback} (HTTP ${status}: ${snippet})`;
  }
  return `${fallback} (HTTP ${status})`;
}

export async function parseApiJson<T = Record<string, unknown>>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const rawText = await res.text();
  const contentType = res.headers.get("content-type") || "";
  const trimmed = rawText.trim();
  const looksLikeJson =
    contentType.includes("application/json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[");

  if (!looksLikeJson || !trimmed) {
    throw new Error(summarizeNonJsonBody(res.status, rawText, fallbackError));
  }

  let parsed: T & ApiErrorShape;
  try {
    parsed = JSON.parse(trimmed) as T & ApiErrorShape;
  } catch {
    throw new Error(summarizeNonJsonBody(res.status, rawText, fallbackError));
  }

  if (!res.ok) {
    const msg =
      (typeof parsed === "object" && parsed !== null && (parsed.error || parsed.message)) ||
      `${fallbackError} (HTTP ${res.status})`;
    throw new Error(String(msg));
  }

  return parsed;
}

export async function fetchApiJson<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackError: string,
  retries = 2
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(input, init);
      const isTransientGateway = res.status === 502 || res.status === 503 || res.status === 504;
      if (isTransientGateway && attempt < retries) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      return await parseApiJson<T>(res, fallbackError);
    } catch (err) {
      lastErr = err;
      if (attempt < retries && err instanceof TypeError) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(fallbackError);
}
