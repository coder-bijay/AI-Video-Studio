'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoginSchema } from '@avs/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button, ErrorBox, Field } from '@/components/ui';
import { api } from '@/lib/api';

type Form = z.infer<typeof LoginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(LoginSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api.post('/auth/login', values);
      router.replace('/');
    } catch (e) {
      setError(e);
    }
  });

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-white p-8 shadow-sm">
        <div>
          <h1 className="text-xl font-semibold">AI Video Studio</h1>
          <p className="text-sm text-muted">Sign in to your workspace</p>
        </div>
        {error ? <ErrorBox error={error} /> : null}
        <Field label="Email" error={formState.errors.email?.message}>
          <input className="input" type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          <input className="input" type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Sign in
        </Button>
      </form>
    </main>
  );
}
