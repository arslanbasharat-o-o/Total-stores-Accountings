"use client";

import { Toaster as SonnerToaster, toast } from "sonner";
import { Check } from "lucide-react";
import { useTheme } from "@/components/theme-provider";

export function Toaster() {
  const { theme } = useTheme();
  return (
    <SonnerToaster
      theme={theme}
      position="bottom-right"
      richColors
      closeButton
      className="app-toaster"
      duration={3000}
      visibleToasts={3}
      icons={{
        success: <span className="app-toast-success-icon"><Check className="size-4" strokeWidth={2} /></span>,
      }}
      toastOptions={{
        className: "border border-border bg-card text-card-foreground shadow-neu font-sans text-sm",
      }}
    />
  );
}

export { toast };
