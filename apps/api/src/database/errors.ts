export type PersistenceErrorCode =
  | 'CONFIG_MISSING'
  | 'CONNECTION_ERROR'
  | 'AUTH_INVALID'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TABLE_MISSING'
  | 'NOT_FOUND'
  | 'FOREIGN_KEY_VIOLATION'
  | 'UNIQUE_VIOLATION'
  | 'CHECK_VIOLATION'
  | 'TIMEOUT'
  | 'CONVERSION_ERROR'
  | 'QUERY_FAILED';

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;
  readonly statusCode: number;
  readonly technicalCode?: string;

  constructor(
    code: PersistenceErrorCode,
    statusCode: number,
    message: string,
    technicalCode?: string,
  ) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
    this.statusCode = statusCode;
    this.technicalCode = technicalCode;
  }
}

export class DomainError extends Error {
  readonly statusCode: number;
  readonly issues?: unknown[];

  constructor(statusCode: number, message: string, issues?: unknown[]) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
    this.issues = issues;
  }
}

export interface SupabaseErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
  status?: number;
}

export function sanitizeTechnicalMessage(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s'"]+/gi, '[REDACTED_URL]')
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g, '[REDACTED_JWT]')
    .replace(/sb_secret_[A-Za-z0-9\-_]+/g, '[REDACTED_KEY]');
}

export function mapSupabaseError(
  err: SupabaseErrorLike | unknown,
  context: {
    entity?: string;
    notFoundMessage?: string;
    uniqueMessage?: string;
    foreignKeyMessage?: string;
  } = {},
): PersistenceError {
  if (err instanceof PersistenceError) {
    return err;
  }

  const obj = (typeof err === 'object' && err !== null ? err : {}) as SupabaseErrorLike & {
    name?: string;
    cause?: { code?: string; message?: string };
  };
  const code = String(obj.code ?? obj.cause?.code ?? '').trim();
  const msg = String(
    obj.message ?? obj.cause?.message ?? (err instanceof Error ? err.message : '') ?? '',
  );
  const lowerMsg = `${msg} ${obj.details ?? ''} ${obj.hint ?? ''}`.toLowerCase();
  const status = typeof obj.status === 'number' ? obj.status : undefined;

  if (
    obj.name === 'AbortError' ||
    obj.name === 'TimeoutError' ||
    code === '57014' ||
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    status === 504 ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('aborted')
  ) {
    return new PersistenceError(
      'TIMEOUT',
      504,
      'Tempo limite excedido ao comunicar com o banco de dados Supabase.',
      code || 'TIMEOUT',
    );
  }

  if (
    code === '28P01' ||
    code === '28000' ||
    lowerMsg.includes('invalid api key') ||
    lowerMsg.includes('invalid key')
  ) {
    return new PersistenceError(
      'AUTH_INVALID',
      503,
      'Falha de autenticação ou permissão ao acessar o banco de dados Supabase.',
      code || String(status ?? 'AUTH'),
    );
  }

  if (
    status === 401 ||
    code === 'PGRST301' ||
    code === 'PGRST302' ||
    lowerMsg.includes('jwt') ||
    lowerMsg.includes('unauthorized')
  ) {
    return new PersistenceError(
      'UNAUTHORIZED',
      401,
      'Token de autenticação inválido ou expirado.',
      code || String(status ?? 'UNAUTHORIZED'),
    );
  }

  if (
    status === 403 ||
    code === '42501' ||
    lowerMsg.includes('row-level security') ||
    lowerMsg.includes('permission denied') ||
    lowerMsg.includes('forbidden')
  ) {
    return new PersistenceError(
      'FORBIDDEN',
      403,
      'Você não tem permissão para realizar esta operação.',
      code || String(status ?? 'FORBIDDEN'),
    );
  }

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    lowerMsg.includes('could not find the table') ||
    lowerMsg.includes('schema cache') ||
    ((lowerMsg.includes('relation') || lowerMsg.includes('table')) &&
      lowerMsg.includes('does not exist'))
  ) {
    return new PersistenceError(
      'TABLE_MISSING',
      503,
      'Estrutura do banco de dados Supabase não inicializada. Execute as migrações SQL.',
      code || 'TABLE_MISSING',
    );
  }

  if (code === 'PGRST116') {
    return new PersistenceError(
      'NOT_FOUND',
      404,
      context.notFoundMessage ?? 'Registro não encontrado.',
      code,
    );
  }

  if (code === '23505') {
    return new PersistenceError(
      'UNIQUE_VIOLATION',
      400,
      context.uniqueMessage ?? 'Já existe um registro cadastrado com este identificador.',
      code,
    );
  }

  if (code === '23503') {
    return new PersistenceError(
      'FOREIGN_KEY_VIOLATION',
      404,
      context.foreignKeyMessage ?? 'Registro relacionado não encontrado.',
      code,
    );
  }

  if (code === '23514' || code === '22P02') {
    return new PersistenceError(
      'CHECK_VIOLATION',
      400,
      'Dados incompatíveis com as restrições do banco de dados.',
      code,
    );
  }

  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNRESET' ||
    status === 502 ||
    status === 503 ||
    lowerMsg.includes('fetch failed') ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('enotfound') ||
    lowerMsg.includes('econnrefused') ||
    lowerMsg.includes('socket')
  ) {
    return new PersistenceError(
      'CONNECTION_ERROR',
      503,
      'Não foi possível conectar ao servidor Supabase.',
      code || String(status ?? 'CONNECTION_ERROR'),
    );
  }

  return new PersistenceError(
    'QUERY_FAILED',
    500,
    context.entity
      ? `Falha ao persistir dados de ${context.entity} no Supabase.`
      : 'Falha ao executar operação no banco de dados.',
    code || (status !== undefined ? `HTTP_${status}` : undefined),
  );
}
