import { Toaster } from "sonner";
import { useThemeStore } from "@hooks/useTheme";

export default function ToastSnackbar() {
  const theme = useThemeStore((s) => s.theme);

  return (
    <Toaster
      position="top-center"
      theme={theme}
      richColors
      toastOptions={{
        style: {
          borderRadius: "14px",
          fontFamily:
            "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Inter\", \"Segoe UI\", sans-serif",
          backdropFilter: "blur(20px) saturate(180%)",
          WebkitBackdropFilter: "blur(20px) saturate(180%)",
        },
      }}
    />
  );
}
