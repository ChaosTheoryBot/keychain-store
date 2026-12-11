import Link from "next/link";
import { AuthForm } from "@/components/ui/auth-form";

export default function ForgotPasswordPage() {
  return (
    <AuthForm
      title="Reset password"
      subtitle="We’ll email you a link to choose a new password."
      endpoint="/api/auth/forgot-password"
      submitLabel="Send reset link"
      fields={[
        {
          name: "email",
          label: "Email",
          type: "email",
          autoComplete: "email",
        },
      ]}
      footer={
        <Link href="/login" className="text-accent hover:underline">
          Back to sign in
        </Link>
      }
    />
  );
}
