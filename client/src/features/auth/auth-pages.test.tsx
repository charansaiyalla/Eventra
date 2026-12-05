import type { AuthSessionResponse } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { apiClient } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';
import { renderRoutes } from '@/test/render';

import { authApi } from './api';

const session: AuthSessionResponse = {
  accessToken: 'access-1',
  expiresIn: 900,
  user: {
    id: 'u1',
    name: 'Asha Verma',
    email: 'asha@example.com',
    emailVerified: true,
    status: 'active',
    platformRole: 'user',
    hasPassword: true,
    googleLinked: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
};

const TOKEN = 'T'.repeat(43);

beforeEach(() => {
  useAuthStore.setState({
    status: 'anonymous',
    user: null,
    accessToken: null,
    sessionEndedReason: null,
  });
  // Footer health check and anything not explicitly mocked.
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: {
      success: true,
      message: 'ok',
      data: { googleEnabled: false },
      meta: { requestId: 'x' },
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('LoginPage', () => {
  it('validates input before calling the API', async () => {
    const login = vi.spyOn(authApi, 'login');
    const user = userEvent.setup();
    renderRoutes(routes, '/login');

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(login).not.toHaveBeenCalled();
  });

  it('signs in, stores the session in memory and continues to the requested page', async () => {
    const login = vi.spyOn(authApi, 'login').mockResolvedValue(session);
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, '/login?next=%2Forganizer');

    await user.type(await screen.findByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-Horse-9');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer'));
    expect(login).toHaveBeenCalledWith({ email: 'asha@example.com', password: 'correct-Horse-9' });
    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      accessToken: 'access-1',
    });
  });

  it('toggles password visibility accessibly', async () => {
    const user = userEvent.setup();
    renderRoutes(routes, '/login');
    const password = await screen.findByLabelText('Password');

    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('explains unverified accounts and offers a new link', async () => {
    vi.spyOn(authApi, 'login').mockRejectedValue(
      new ApiError({
        status: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before signing in.',
      }),
    );
    const user = userEvent.setup();
    renderRoutes(routes, '/login');

    await user.type(await screen.findByLabelText('Email'), 'new@example.com');
    await user.type(screen.getByLabelText('Password'), 'whatever-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText(/Verify your email address/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resend the link' })).toHaveAttribute(
      'href',
      '/check-email?email=new%40example.com',
    );
  });

  it('shows the session-expired state', async () => {
    useAuthStore.setState({ sessionEndedReason: 'expired' });
    renderRoutes(routes, '/login');

    expect(await screen.findByText('Your session ended')).toBeInTheDocument();
  });
});

describe('RegisterPage', () => {
  it('shows password strength and requires terms and matching passwords', async () => {
    const register = vi.spyOn(authApi, 'register');
    const user = userEvent.setup();
    renderRoutes(routes, '/register');

    await user.type(await screen.findByLabelText('Full name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'Correct-horse9');
    expect(screen.getByText('Strong')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Confirm password'), 'Different-horse9');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(screen.getByText('You must accept the terms to continue')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  it('submits and moves to the check-email screen', async () => {
    vi.spyOn(authApi, 'register').mockResolvedValue('If this email can be used, we sent a link.');
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, '/register');

    await user.type(await screen.findByLabelText('Full name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'Correct-horse9');
    await user.type(screen.getByLabelText('Confirm password'), 'Correct-horse9');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?email=asha%40example.com');
  });

  it('maps server validation errors to fields', async () => {
    vi.spyOn(authApi, 'register').mockRejectedValue(
      new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'A validation error occurred',
        details: [{ location: 'body', path: 'email', message: 'Server says no', code: 'custom' }],
      }),
    );
    const user = userEvent.setup();
    renderRoutes(routes, '/register');

    await user.type(await screen.findByLabelText('Full name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'Correct-horse9');
    await user.type(screen.getByLabelText('Confirm password'), 'Correct-horse9');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Server says no')).toBeInTheDocument();
  });
});

describe('VerifyEmailPage', () => {
  it('verifies the token from the URL fragment once and removes it from the address bar', async () => {
    const verify = vi
      .spyOn(authApi, 'verifyEmail')
      .mockResolvedValue({ verified: true, alreadyVerified: false });
    window.history.replaceState(null, '', `/verify-email#token=${TOKEN}`);

    renderRoutes(routes, `/verify-email#token=${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith(TOKEN);
    expect(window.location.hash).toBe('');
  });

  it('explains expired links', async () => {
    vi.spyOn(authApi, 'verifyEmail').mockRejectedValue(
      new ApiError({ status: 400, code: 'TOKEN_EXPIRED', message: 'This link has expired.' }),
    );
    window.history.replaceState(null, '', `/verify-email#token=${TOKEN}`);

    renderRoutes(routes, '/verify-email');

    expect(
      await screen.findByRole('heading', { name: 'This link has expired' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Send a new link' })).toBeInTheDocument();
  });
});

describe('ResetPasswordPage', () => {
  it('asks for a new link when the URL has no token', async () => {
    window.history.replaceState(null, '', '/reset-password');
    renderRoutes(routes, '/reset-password');

    expect(
      await screen.findByRole('heading', { name: "This link isn't valid" }),
    ).toBeInTheDocument();
  });
});
