const TRANSIENT_PRISMA_CODES: ReadonlySet<string> = new Set([
  'P1001', // No se puede conectar al servidor de BD
  'P1002', // Tiempo de espera excedido al conectar con BD
  'P1008', // Tiempo de espera excedido en operación
  'P1017', // El servidor cerró la conexión
  'P2024', // Timeout al obtener conexión del pool
  'P2028', // Error de transacción interactiva / timeout al iniciar
  'P2034', // Conflicto de escritura o deadlock en transacción
]);

const TRANSIENT_MESSAGE_PATTERNS: readonly RegExp[] = [
  /deadlock detected/i,
  /could not serialize access/i,
  /\b40P01\b/,
  /\b40001\b/,
  /Connection terminated unexpectedly/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /Timed out fetching a new connection/i,
];

export const DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS: readonly number[] = [100, 300];

export function isTransientDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (TRANSIENT_PRISMA_CODES.has(code)) return true;
  const message = err instanceof Error ? err.message : String(err);
  return TRANSIENT_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

export async function runWithTransientDbRetry<T>(
  operation: () => Promise<T>,
  options?: {
    retryDelaysMs?: readonly number[];
    onRetry?: (attempt: number, totalAttempts: number, err: unknown) => void;
  },
): Promise<T> {
  const delays = options?.retryDelaysMs ?? DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS;
  const totalAttempts = 1 + delays.length;
  let lastError: unknown;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (!isTransientDatabaseError(err) || attempt >= totalAttempts) {
        throw err;
      }
      options?.onRetry?.(attempt, totalAttempts, err);
      const waitMs = delays[attempt - 1] ?? 0;
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }

  throw lastError;
}
