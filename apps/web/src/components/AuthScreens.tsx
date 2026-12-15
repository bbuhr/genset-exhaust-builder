import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Lock, Mail } from 'lucide-react';
import type { AuthRouteId } from '../auth/navigation.ts';

export interface AuthScreensProps {
  mode: AuthRouteId;
  onChangeMode: (next: AuthRouteId) => void;
  hasRecoverySession: boolean;
  sessionExpired: boolean;
  authError: string | null;
  authNotice: string | null;
  onClearFeedback: () => void;
  onSignIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onSignUp: (
    email: string,
    password: string,
  ) => Promise<{ ok: boolean; needsEmailConfirmation: boolean; error?: string }>;
  onResetPassword: (email: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdatePassword: (newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  onCancelRecovery: () => Promise<void>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmailInput(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) {
    return 'Informe seu endereço de e-mail.';
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return 'Informe um endereço de e-mail válido.';
  }
  return null;
}

export function validateNewPasswordInputs(password: string, confirmPassword: string): string | null {
  if (!password) {
    return 'Informe uma senha.';
  }
  if (password.length < 6) {
    return 'A senha deve ter pelo menos 6 caracteres.';
  }
  if (password !== confirmPassword) {
    return 'A confirmação de senha não confere.';
  }
  return null;
}

export const AuthLoadingScreen: React.FC = () => (
  <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-4">
    <div
      role="status"
      aria-live="polite"
      className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8 text-center space-y-3"
    >
      <div className="text-lg font-bold tracking-tight text-slate-900">EscapeCAD</div>
      <div className="h-1.5 w-32 mx-auto bg-slate-100 rounded overflow-hidden">
        <div className="h-full w-1/2 bg-slate-900 animate-pulse" />
      </div>
      <p className="text-sm text-slate-600">Verificando sessão de acesso...</p>
    </div>
  </div>
);

export const AuthConfigErrorScreen: React.FC<{ message: string }> = ({ message }) => (
  <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-4">
    <div
      role="alert"
      className="w-full max-w-lg bg-white border border-red-200 rounded-lg p-8 space-y-4"
    >
      <div className="flex items-center gap-2.5 text-red-700">
        <AlertCircle className="w-5 h-5 shrink-0" />
        <h1 className="text-base font-semibold text-slate-900">
          Configuração de Autenticação Pendente
        </h1>
      </div>
      <p className="text-sm text-slate-700 leading-relaxed">{message}</p>
      <p className="text-xs text-slate-500">
        Verifique o arquivo de variáveis de ambiente do frontend e recarregue a página.
      </p>
    </div>
  </div>
);

export const AuthScreens: React.FC<AuthScreensProps> = ({
  mode,
  onChangeMode,
  hasRecoverySession,
  sessionExpired,
  authError,
  authNotice,
  onClearFeedback,
  onSignIn,
  onSignUp,
  onResetPassword,
  onUpdatePassword,
  onCancelRecovery,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (next: AuthRouteId) => {
    setLocalError(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    onClearFeedback();
    onChangeMode(next);
  };

  const visibleError = localError ?? authError;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const emailErr = validateEmailInput(email);
    if (emailErr) {
      setLocalError(emailErr);
      return;
    }
    if (!password) {
      setLocalError('Informe sua senha.');
      return;
    }
    setSubmitting(true);
    try {
      await onSignIn(email, password);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const emailErr = validateEmailInput(email);
    if (emailErr) {
      setLocalError(emailErr);
      return;
    }
    const pwdErr = validateNewPasswordInputs(password, confirmPassword);
    if (pwdErr) {
      setLocalError(pwdErr);
      return;
    }
    setSubmitting(true);
    try {
      const result = await onSignUp(email, password);
      if (result.ok && result.needsEmailConfirmation) {
        setPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const emailErr = validateEmailInput(email);
    if (emailErr) {
      setLocalError(emailErr);
      return;
    }
    setSubmitting(true);
    try {
      await onResetPassword(email);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const pwdErr = validateNewPasswordInputs(password, confirmPassword);
    if (pwdErr) {
      setLocalError(pwdErr);
      return;
    }
    setSubmitting(true);
    try {
      const result = await onUpdatePassword(password);
      if (result.ok) {
        setPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-10 px-4">
      <div className="w-full max-w-md mx-auto space-y-6">
        <div className="text-center space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">EscapeCAD</h1>
          <p className="text-sm text-slate-600">
            Engenharia Paramétrica de Tubulações de Escapamento
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-7 space-y-5">
          <div className="space-y-1 border-b border-slate-200 pb-4">
            <h2 className="text-lg font-semibold text-slate-900">
              {mode === 'login' && 'Acessar Conta'}
              {mode === 'signup' && 'Criar Nova Conta'}
              {mode === 'forgot-password' && 'Recuperar Senha'}
              {mode === 'reset-password' && 'Definir Nova Senha'}
            </h2>
            <p className="text-xs text-slate-600">
              {mode === 'login' &&
                'Entre com suas credenciais para acessar projetos, peças, pranchas e exportações.'}
              {mode === 'signup' &&
                'Crie sua conta individual para manter seus projetos isolados com segurança.'}
              {mode === 'forgot-password' &&
                'Informe o e-mail da sua conta para receber o link de redefinição de senha.'}
              {mode === 'reset-password' &&
                'Escolha uma nova senha para concluir a recuperação de acesso.'}
            </p>
          </div>

          {sessionExpired && !visibleError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-900"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>Sua sessão expirou. Faça login novamente para continuar.</span>
            </div>
          )}

          {visibleError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{visibleError}</span>
            </div>
          )}

          {authNotice && (
            <div
              role="status"
              className="flex items-start gap-2.5 p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{authNotice}</span>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="auth-login-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  E-mail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-login-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.com"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="auth-login-password"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Senha
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot-password')}
                    className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2"
                  >
                    Esqueci minha senha
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Sua senha"
                    className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting ? 'Entrando...' : 'Entrar'}
              </button>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>Ainda não possui conta?</span>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="font-semibold text-slate-900 hover:underline underline-offset-2"
                >
                  Criar conta
                </button>
              </div>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={handleSignUpSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="auth-signup-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  E-mail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-signup-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.com"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-signup-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Senha (mínimo 6 caracteres)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Crie uma senha segura"
                    className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-signup-confirm"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Confirmar Senha
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-signup-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repita a senha"
                    className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? 'Ocultar confirmação de senha' : 'Mostrar confirmação de senha'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting ? 'Criando conta...' : 'Criar conta'}
              </button>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>Já possui uma conta?</span>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-semibold text-slate-900 hover:underline underline-offset-2"
                >
                  Voltar para login
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot-password' && (
            <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="auth-forgot-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  E-mail cadastrado
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-forgot-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.com"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting ? 'Enviando...' : 'Enviar link de recuperação'}
              </button>

              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Voltar para login
                </button>
              </div>
            </form>
          )}

          {mode === 'reset-password' && (
            <>
              {!hasRecoverySession ? (
                <div className="space-y-4">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Para definir uma nova senha, acesse esta página através do link de recuperação
                    enviado para o seu e-mail.
                  </p>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot-password')}
                    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    Solicitar link de recuperação
                  </button>
                  <div className="pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Voltar para login
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleResetSubmit} noValidate className="space-y-4">
                  <div>
                    <label
                      htmlFor="auth-reset-password"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Nova Senha (mínimo 6 caracteres)
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-reset-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nova senha"
                        className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-reset-confirm"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Confirmar Nova Senha
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-reset-confirm"
                        type={showConfirmPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repita a nova senha"
                        className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={
                          showConfirmPassword
                            ? 'Ocultar confirmação de senha'
                            : 'Mostrar confirmação de senha'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {submitting ? 'Salvando...' : 'Salvar nova senha'}
                  </button>

                  <div className="pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        onCancelRecovery().finally(() => switchMode('login'));
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Cancelar e voltar para login
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
