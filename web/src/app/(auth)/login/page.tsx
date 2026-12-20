import Link from "next/link";
import { AuthForm } from "@/components/ui/auth-form";
import { safeRelativePath } from "@/lib/auth/redirect";

type Props = {
  searchParams: Promise<{ next?: string }>;
};

export default async function LoginPage({ searchParams }: Props) {
  const { next } = await searchParams;
  const nextPath = safeRelativePath(next);

  return (
    <AuthForm
      title="Sign in"
      subtitle="Welcome back. Your designs and orders stay private to your account."
      browserAction="login"
      submitLabel="Sign in"
      hiddenFields={{ next: nextPath }}
      fields={[
        {
          name: "email",
          label: "Email",
          type: "email",
          autoComplete: "email",
        },
        {
          name: "password",
          label: "Password",
          type: "password",
          autoComplete: "current-password",
        },
      ]}
      footer={
        <>
          <Link href="/forgot-password" className="text-accent hover:underline">
            Forgot password?
          </Link>
          <span className="mx-2 text-soft-gray">·</span>
          <Link
            href={`/signup?next=${encodeURIComponent(nextPath)}`}
            className="text-accent hover:underline"
          >
            Create an account
          </Link>
        </>
      }
    />
  );
}
