"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSWRConfig } from "swr";
import { Lock, LoaderCircle } from "lucide-react";
import { ApiError, SESSION_KEY, fetchJson, safeNextPath, useSession } from "../hooks/use-api";

export default function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const { authenticated, authConfigured, isLoading } = useSession();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const next = safeNextPath(params.get("next"));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || pending) return;
    setPending(true);
    setError(null);
    try {
      await fetchJson("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      setPassword("");
      await mutate(SESSION_KEY);
      router.replace(next);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status !== 500 ? err.message : "Sign-in failed. Please try again."
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mx-auto max-w-sm pt-6 sm:pt-12">
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6">
        <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-300">
          <Lock size={18} />
        </div>
        <h2 className="text-lg font-semibold text-white">Admin sign in</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Signing in lets you track, settle and delete picks. Fixtures, standings, analytics and the track
          record stay public.
        </p>

        {!isLoading && authenticated ? (
          <div className="mt-5 rounded-lg bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
            You&apos;re already signed in.
          </div>
        ) : !isLoading && !authConfigured ? (
          <div role="alert" className="mt-5 rounded-lg bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
            Admin sign-in isn&apos;t configured on this deployment. Set <code>ADMIN_PASSWORD</code> and{" "}
            <code>JWT_SECRET</code> (see the README).
          </div>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-3" noValidate>
            <div>
              <label htmlFor={inputId} className="text-xs font-medium text-slate-300">
                Password
              </label>
              <input
                id={inputId}
                type="password"
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${inputId}-error` : undefined}
                className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
            {error && (
              <p id={`${inputId}-error`} role="alert" className="text-xs text-rose-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending || password.length === 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              {pending && <LoaderCircle size={16} className="animate-spin" />}
              {pending ? "Signing in…" : "Sign in"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
