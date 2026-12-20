import Link from "next/link";
import { AuthForm } from "@/components/ui/auth-form";
import { safeRelativePath } from "@/lib/auth/redirect";

type Props = {
  searchParams: Promise<{ next?: string }>;
};

export default async function SignupPage({ searchParams }: Props) {
  const { next } = await searchParams;
  const nextPath = safeRelativePath(next);

  return (
    <AuthForm
      title="Create your account"
      subtitle="Save designs, track orders, and come back anytime."
      browserAction="signup"
      submitLabel="Sign up"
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
          autoComplete: "new-password",
        },
      ]}
      footer={
        <>
          Already have an account?{" "}
          <Link
            href={`/login?next=${encodeURIComponent(nextPath)}`}
            className="text-accent hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    />
  );
}
