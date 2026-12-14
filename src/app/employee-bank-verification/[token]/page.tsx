import EmployeeBankVerificationForm from "./form";

export default async function EmployeeBankVerificationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <EmployeeBankVerificationForm token={token} />;
}
