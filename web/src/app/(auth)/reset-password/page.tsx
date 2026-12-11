import { AuthForm } from "@/components/ui/auth-form";

export default function ResetPasswordPage() {
  return (
    <AuthForm
      title="Choose a new password"
      subtitle="Use at least 8 characters."
      endpoint="/api/auth/update-password"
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
