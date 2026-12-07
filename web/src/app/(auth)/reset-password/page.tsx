import { AuthForm } from "@/components/ui/auth-form";
import { updatePassword } from "@/lib/auth/actions";

export default function ResetPasswordPage() {
  return (
    <AuthForm
      title="Choose a new password"
      subtitle="Use at least 8 characters."
      action={updatePassword}
      submitLabel="Update password"
      fields={[
        {
          name: "password",
          label: "New password",
          type: "password",
          autoComplete: "new-password",
        },
      ]}
    />
  );
}
