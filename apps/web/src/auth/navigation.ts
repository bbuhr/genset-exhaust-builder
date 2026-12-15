export type AppPageId = 'dashboard' | 'projects' | 'editor' | 'sheets' | 'library' | 'settings';

export type AuthRouteId = 'login' | 'signup' | 'forgot-password' | 'reset-password';

export type AppRoute = AppPageId | AuthRouteId;

const PRIVATE_PAGES: ReadonlySet<string> = new Set<AppPageId>([
  'dashboard',
  'projects',
  'editor',
  'sheets',
  'library',
  'settings',
]);

const AUTH_ROUTES: ReadonlySet<string> = new Set<AuthRouteId>([
  'login',
  'signup',
  'forgot-password',
  'reset-password',
]);

export function isPrivatePage(route: string | null | undefined): route is AppPageId {
  return typeof route === 'string' && PRIVATE_PAGES.has(route);
}

export function isAuthRoute(route: string | null | undefined): route is AuthRouteId {
  return typeof route === 'string' && AUTH_ROUTES.has(route);
}

export function normalizeBasePath(basePath?: string): string {
  const trimmed = (basePath ?? '/').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function buildAuthRedirectUrl(origin: string, basePath?: string): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  const cleanBase = normalizeBasePath(basePath);
  return `${cleanOrigin}${cleanBase}`;
}

export function buildHashRouteUrl(origin: string, basePath: string | undefined, route: AppRoute): string {
  return `${buildAuthRedirectUrl(origin, basePath)}#/${route}`;
}

export function formatHashForRoute(route: AppRoute): string {
  return `#/${route}`;
}

export function isSupabaseAuthCallbackHash(hash: string): boolean {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw || raw.startsWith('/')) {
    return false;
  }
  return (
    /(?:^|&)access_token=/.test(raw) ||
    /(?:^|&)refresh_token=/.test(raw) ||
    /(?:^|&)type=(?:recovery|signup|magiclink|invite|email_change)/.test(raw) ||
    /(?:^|&)error=/.test(raw) ||
    /(?:^|&)error_description=/.test(raw)
  );
}

export function hasRecoveryCallbackParams(hash: string, search: string): boolean {
  const rawHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const rawSearch = search.startsWith('?') ? search.slice(1) : search;
  return (
    /(?:^|&)type=recovery(?:&|$)/.test(rawHash) ||
    /(?:^|&)type=recovery(?:&|$)/.test(rawSearch)
  );
}

export function parseSupabaseCallbackError(hash: string, search: string): string | null {
  const rawHash = hash.startsWith('#') && !hash.startsWith('#/') ? hash.slice(1) : '';
  const rawSearch = search.startsWith('?') ? search.slice(1) : search;

  const hashParams = new URLSearchParams(rawHash);
  const searchParams = new URLSearchParams(rawSearch);

  const errorCode = hashParams.get('error_code') || searchParams.get('error_code') || '';
  const error = hashParams.get('error') || searchParams.get('error') || '';
  const description =
    hashParams.get('error_description') || searchParams.get('error_description') || '';

  if (!error && !errorCode && !description) {
    return null;
  }

  const normalized = `${errorCode} ${error} ${description}`.toLowerCase();
  if (normalized.includes('expired') || normalized.includes('otp_expired')) {
    return 'O link de verificação ou recuperação expirou. Solicite um novo link.';
  }
  if (normalized.includes('access_denied') || normalized.includes('invalid')) {
    return 'O link de autenticação é inválido ou já foi utilizado. Solicite um novo envio.';
  }
  return 'Não foi possível concluir a validação do link de autenticação. Tente novamente.';
}

export function parseHashRoute(hash: string): AppRoute | null {
  if (!hash || isSupabaseAuthCallbackHash(hash)) {
    return null;
  }
  const normalized = hash
    .replace(/^#\/?/, '')
    .split('?')[0]
    .replace(/\/+$/, '')
    .trim();

  if (!normalized) {
    return null;
  }
  if (isPrivatePage(normalized) || isAuthRoute(normalized)) {
    return normalized;
  }
  return null;
}

export function clearSupabaseCallbackFromAddressBar(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) {
    return;
  }
  const url = new URL(window.location.href);
  const searchChanged =
    url.searchParams.has('code') ||
    url.searchParams.has('error') ||
    url.searchParams.has('error_code') ||
    url.searchParams.has('error_description') ||
    url.searchParams.has('type');

  url.searchParams.delete('code');
  url.searchParams.delete('error');
  url.searchParams.delete('error_code');
  url.searchParams.delete('error_description');
  url.searchParams.delete('type');

  const hashIsCallback = isSupabaseAuthCallbackHash(url.hash);
  if (!searchChanged && !hashIsCallback) {
    return;
  }

  const nextHash = hashIsCallback ? '' : url.hash;
  window.history.replaceState(null, '', `${url.pathname}${url.search}${nextHash}`);
}
