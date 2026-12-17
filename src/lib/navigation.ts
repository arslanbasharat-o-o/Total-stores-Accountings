import type { ComponentType } from "react";
import {
  BadgeDollarSign,
  Banknote,
  Coins,
  FileBarChart,
  FileText,
  Home,
  Landmark,
  LayoutDashboard,
  Package,
  Scale,
  Settings,
  ShieldCheck,
  Store,
  Users,
  Wifi,
  Zap,
} from "lucide-react";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import {
  hasCashPermission,
  hasCategoryPermission,
  hasPermission,
  hasSalaryPermission,
  type AuthUser,
} from "@/lib/auth/access";

export interface NavigationItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  permission?: string;
  isAllowed?: (user: AuthUser | null) => boolean;
}

export const APP_NAVIGATION_SECTIONS: { title: string; items: NavigationItem[] }[] = [
  {
    title: "Overview",
    items: [
      {
        href: "/dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        permission: PERMISSIONS.DASHBOARD_VIEW,
        isAllowed: (user) =>
          hasPermission(user, PERMISSIONS.DASHBOARD_VIEW) ||
          (user !== null &&
            user.roleKey !== ROLE_KEYS.EMPLOYEE &&
            user.roleKey !== ROLE_KEYS.SUPPLY_REQUESTER &&
            hasPermission(user, PERMISSIONS.REPORT_VIEW)),
      },
      { href: "/reports", label: "Reports", icon: FileBarChart, permission: PERMISSIONS.REPORT_VIEW },
    ],
  },
  {
    title: "Store operations",
    items: [
      {
        href: "/cash",
        label: "Cash management",
        icon: Coins,
        permission: PERMISSIONS.CASH_VIEW,
        isAllowed: (user) => hasCashPermission(user, "view"),
      },
      { href: "/supplies", label: "Store supplies", icon: Package, permission: PERMISSIONS.SUPPLY_VIEW },
    ],
  },
  {
    title: "Expenses",
    items: [
      {
        href: "/payables?category=RENT",
        label: "Rent",
        icon: Home,
        permission: PERMISSIONS.PAYABLE_RENT_VIEW,
        isAllowed: (user) => hasCategoryPermission(user, "RENT", "view"),
      },
      {
        href: "/payables?category=ELECTRICITY",
        label: "Electricity",
        icon: Zap,
        permission: PERMISSIONS.PAYABLE_ELECTRICITY_VIEW,
        isAllowed: (user) => hasCategoryPermission(user, "ELECTRICITY", "view"),
      },
      {
        href: "/payables?category=INTERNET",
        label: "Internet",
        icon: Wifi,
        permission: PERMISSIONS.PAYABLE_INTERNET_VIEW,
        isAllowed: (user) => hasCategoryPermission(user, "INTERNET", "view"),
      },
      {
        href: "/salaries",
        label: "Salaries",
        icon: BadgeDollarSign,
        permission: PERMISSIONS.SALARY_VIEW,
        isAllowed: (user) => hasSalaryPermission(user, "view"),
      },
    ],
  },
  {
    title: "Bank activity",
    items: [
      { href: "/payments", label: "Payments", icon: Banknote, permission: PERMISSIONS.PAYMENT_VIEW },
      { href: "/bank-accounts", label: "Bank accounts", icon: Landmark, permission: PERMISSIONS.BANKACCOUNT_VIEW },
      { href: "/bank-statements", label: "Statements", icon: FileText, permission: PERMISSIONS.STATEMENT_VIEW },
      { href: "/reconciliation", label: "Match payments", icon: Scale, permission: PERMISSIONS.RECONCILIATION_VIEW },
    ],
  },
  {
    title: "Stores & team",
    items: [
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
  label: "Profile & details",
  icon: ShieldCheck,
};
