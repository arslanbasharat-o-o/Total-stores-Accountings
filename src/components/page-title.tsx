"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";

const PAGE_TITLES: Record<string, string> = {
  "/": "Dashboard",
  "/dashboard": "Dashboard",
  "/payables": "Expenses",
  "/payments": "Payments",
  "/cash": "Cash management",
  "/salaries": "Salaries",
  "/recurring": "Schedules",
  "/bank-accounts": "Bank accounts",
  "/bank-statements": "Statements",
  "/reconciliation": "Match payments",
  "/reports": "Reports",
  "/supplies": "Store supplies",
  "/stores": "Stores",
  "/employees": "Employees",
  "/profile": "Profile",
  "/settings": "Settings",
  "/login": "Sign in",
  "/forgot-password": "Reset password",
  "/reset-password": "Choose a password",
};

export function PageTitle() {
  const pathname = usePathname();

  useEffect(() => {
    const title = PAGE_TITLES[pathname] ?? DEFAULT_BRAND_NAME;
    document.title = title === DEFAULT_BRAND_NAME ? DEFAULT_BRAND_NAME : `${title} | ${DEFAULT_BRAND_NAME}`;
  }, [pathname]);

  return null;
}
