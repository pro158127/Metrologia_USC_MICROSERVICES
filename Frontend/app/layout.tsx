import { auth } from "@/app/Login/types/auth"; // 👈 IMPORTANTE: Importa tu función auth de NextAuth v5
import type { Metadata } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import SessionWrapper from "./componets/session";
import { DbProvider } from "./componets/tables_recharge";
import { IdleMonitor } from "./componets/timer_session";
import "./globals.css";
const geistSans = localFont({
  src: "./fonts/geist-latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Metrología USC | MetroSoft",
  description: "Sistema de gestión del laboratorio de Metrología USC.",
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/favicon.ico",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

// Convertimos el RootLayout en una función asíncrona para leer la sesión en el servidor
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {

  // 🚀 Traemos la sesión directamente desde las cookies del servidor en tiempo de renderizado
  const session = await auth();

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* 🎯 Le inyectamos la sesión directo al Wrapper */}
        <SessionWrapper session={session}>
          <DbProvider>
            {children}
            <IdleMonitor />
            <Toaster position="top-right" richColors />

          </DbProvider>
        </SessionWrapper>
      </body>
    </html>
  );
}
