import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { sessionStore } from '@/api/http';
import { auth } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

describe('Login page', () => {
  it('validates on the client (zod) before calling the API', async () => {
    let calls = 0;
    server.use(http.post('/api/auth/login', () => (calls++, HttpResponse.json(auth()))));
    sessionStore.signOut();
    renderApp('/login');

    await userEvent.type(screen.getByLabelText('Email'), 'not-an-email');
    await userEvent.type(screen.getByLabelText('Пароль'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));

    expect(await screen.findByText('Некоректний email')).toBeInTheDocument();
    expect(screen.getByText('Мінімум 8 символів')).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it('shows the server error for wrong credentials', async () => {
    server.use(
      http.post('/api/auth/login', () =>
        HttpResponse.json({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }, { status: 401 }),
      ),
    );
    sessionStore.signOut();
    renderApp('/login');

    await userEvent.type(screen.getByLabelText('Email'), 'alice@example.com');
    await userEvent.type(screen.getByLabelText('Пароль'), 'wrong password');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));

    expect(await screen.findByText('Невірний email або пароль')).toBeInTheDocument();
  });

  it('signs in and returns to the page that required login', async () => {
    server.use(
      http.post('/api/auth/login', () => HttpResponse.json(auth())),
      http.get('/api/bookings/my', () => HttpResponse.json({ items: [], nextCursor: null })),
    );
    sessionStore.signOut();
    const { router } = renderApp('/bookings');

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    await userEvent.type(screen.getByLabelText('Email'), 'alice@example.com');
    await userEvent.type(screen.getByLabelText('Пароль'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/bookings'));
    expect(await screen.findByText('alice@example.com')).toBeInTheDocument();
  });
});
