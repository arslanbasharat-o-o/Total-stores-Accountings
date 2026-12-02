import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { PageTitle } from "@/components/page-title";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: DEFAULT_BRAND_NAME, template: `%s | ${DEFAULT_BRAND_NAME}` },
  description: "Accounts payable, payments, payroll imports, and bank reconciliation for multi-store teams.",
};

const themeScript = `(function(){try{var t=localStorage.getItem('tsm.theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme:dark)').matches)){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <ThemeProvider>
          <PageTitle />
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
