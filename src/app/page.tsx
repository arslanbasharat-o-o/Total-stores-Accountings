import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { defaultHomeForUser } from "@/lib/auth/access";

export default async function RootPage() {
  const user = await getCurrentUser();
  redirect(user ? defaultHomeForUser(user) : "/login");
}