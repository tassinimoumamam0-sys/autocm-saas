import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "AutoCM — Automatisation YouTube",
    template: "%s · AutoCM",
  },
  description:
    "AutoCM crée et publie automatiquement des vidéos YouTube dans le cloud : script Gemini, voix off, montage FFmpeg et publication via GitHub Actions.",
  applicationName: "AutoCM",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1f4f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0a110e" },
  ],
};

const themeInitScript = `(function(){try{var s=localStorage.getItem('autocm-theme');var t=(s==='dark'||s==='light')?s:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
