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
          borderRadius: "16px",
          fontFamily: "Plus Jakarta Sans, sans-serif",
        },
      }}
    />
  );
}
