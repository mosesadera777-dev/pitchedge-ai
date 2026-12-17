import type { Metadata } from "next";
import { Suspense } from "react";
import LoginForm from "@/src/components/LoginForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
