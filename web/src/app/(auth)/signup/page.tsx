import Link from "next/link";
import { AuthForm } from "@/components/ui/auth-form";
import { signUp } from "@/lib/auth/actions";

export default function SignupPage() {
  return (
    <AuthForm
      title="Create your account"
      subtitle="Save designs, track orders, and come back anytime."
      action={signUp}
      submitLabel="Sign up"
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
          <Link href="/login" className="text-accent hover:underline">
            Sign in
          </Link>
        </>
      }
    />
  );
}
