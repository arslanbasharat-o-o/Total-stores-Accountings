import EmployeeOnboardingForm from "./form";

export default async function EmployeeOnboardingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <EmployeeOnboardingForm token={token} />;
}
