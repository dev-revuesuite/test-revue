import { ThemeProvider } from "@/components/theme-provider"
import { authFontClassName } from "@/lib/fonts"

export default function PublicLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      forcedTheme="light"
      disableTransitionOnChange
    >
      <div className={authFontClassName}>{children}</div>
    </ThemeProvider>
  )
}
