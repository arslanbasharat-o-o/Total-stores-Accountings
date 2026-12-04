import type { ComponentType } from "react";
import {
  Banknote,
  CalendarCheck,
  FileBarChart,
  FileText,
  LayoutDashboard,
  Receipt,
  Package,
  Scale,
  Settings,
  ShieldCheck,
  Store,
  Upload,
  Users,
} from "lucide-react";
import { PERMISSIONS } from "@/lib/constants";

export interface NavigationItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  permission?: string;
}

export const APP_NAVIGATION_SECTIONS: { title: string; items: NavigationItem[] }[] = [
  {
    title: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/reports", label: "Reports", icon: FileBarChart, permission: PERMISSIONS.REPORT_VIEW },
    ],
  },
  {
    title: "Bills & payments",
    items: [
      { href: "/payables", label: "Bills", icon: Receipt, permission: PERMISSIONS.PAYABLE_VIEW },
      { href: "/payments", label: "Payments", icon: Banknote, permission: PERMISSIONS.PAYMENT_VIEW },
      { href: "/salaries", label: "Salaries", icon: Upload, permission: PERMISSIONS.SALARY_VIEW },
      { href: "/recurring", label: "Regular bills", icon: CalendarCheck, permission: PERMISSIONS.RECURRING_VIEW },
    ],
  },
  {
    title: "Bank activity",
    items: [
      { href: "/bank-accounts", label: "Bank accounts", icon: Banknote, permission: PERMISSIONS.BANKACCOUNT_VIEW },
      { href: "/bank-statements", label: "Statements", icon: FileText, permission: PERMISSIONS.STATEMENT_VIEW },
      { href: "/reconciliation", label: "Match payments", icon: Scale, permission: PERMISSIONS.RECONCILIATION_VIEW },
    ],
  },
  {
    title: "Stores & team",
    items: [
      { href: "/supplies", label: "Store supplies", icon: Package, permission: PERMISSIONS.SUPPLY_VIEW },
      { href: "/stores", label: "Stores", icon: Store, permission: PERMISSIONS.STORE_VIEW },
      { href: "/employees", label: "Employees", icon: Users, permission: PERMISSIONS.EMPLOYEE_VIEW },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/settings", label: "Settings", icon: Settings, permission: PERMISSIONS.SETTINGS_VIEW },
    ],
  },
];

export const ACCOUNT_NAV_ITEM: NavigationItem = {
  href: "/profile",
  label: "Profile & password",
  icon: ShieldCheck,
};
