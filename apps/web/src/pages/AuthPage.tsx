import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation } from 'react-router';
import { z } from 'zod';
import { authLogin, authRegister } from '@/api/generated/auth/auth';
import { sessionStore } from '@/api/http';
import { useSession } from '@/auth/useSession';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { applyServerErrors } from '@/lib/form-errors';
import { browserTimeZone } from '@/lib/time';

/** Mirrors the API's rules (RegisterDto / LoginDto), so most mistakes never leave the browser. */
export const credentialsSchema = z.object({
  email: z.string().trim().min(1, 'Вкажіть email').pipe(z.email('Некоректний email')),
  password: z.string().min(8, 'Мінімум 8 символів').max(128, 'Максимум 128 символів'),
});
type Credentials = z.infer<typeof credentialsSchema>;

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const session = useSession();
  const location = useLocation();
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<Credentials>({ resolver: zodResolver(credentialsSchema), defaultValues: { email: '', password: '' } });
  const { errors, isSubmitting } = form.formState;

  if (session.status === 'authenticated') {
    const from = (location.state as { from?: string } | null)?.from ?? '/resources';
    return <Navigate to={from} replace />;
  }

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const auth =
        mode === 'login'
          ? await authLogin(values)
          : await authRegister({ ...values, timezone: browserTimeZone() });
      sessionStore.signIn(auth);
    } catch (error) {
      // Field-specific errors (EMAIL_TAKEN, validation details) go under their field.
      setServerError(applyServerErrors(error, form.setError, ['email', 'password']));
    }
  });

  const isLogin = mode === 'login';
  return (
    <div className="flex min-h-dvh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">{isLogin ? 'Вхід' : 'Реєстрація'}</CardTitle>
          <CardDescription>Бронювання переговорних, робочих місць і обладнання</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            {serverError && (
              <Alert variant="destructive">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...form.register('email')} />
              {errors.email && <p className="text-sm text-destructive">{errors.email.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Пароль</Label>
              <Input
                id="password"
                type="password"
                autoComplete={isLogin ? 'current-password' : 'new-password'}
                aria-invalid={!!errors.password}
                {...form.register('password')}
              />
              {errors.password && <p className="text-sm text-destructive">{errors.password.message}</p>}
            </div>
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Зачекайте…' : isLogin ? 'Увійти' : 'Створити акаунт'}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              {isLogin ? 'Ще немає акаунта? ' : 'Вже є акаунт? '}
              <Link to={isLogin ? '/register' : '/login'} state={location.state} className="text-foreground underline underline-offset-4">
                {isLogin ? 'Зареєструватися' : 'Увійти'}
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
