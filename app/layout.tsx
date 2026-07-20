import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:5173";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  const metadataBase = new URL(`${protocol}://${host}`);

  return {
    metadataBase,
    title: "觅文 · 把想看的故事，说给 Agent 听",
    description: "用标签与可控的 AI 偏好记忆，跨站发现更合心意的小说。",
    openGraph: {
      title: "觅文 · 智能小说发现",
      description: "组合标签，也可以直接说给 Agent 听。",
      type: "website",
      locale: "zh_CN",
      images: [{ url: "/og.png", width: 1536, height: 1024, alt: "觅文小说发现 Agent" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "觅文 · 智能小说发现",
      description: "把想看的故事，说给 Agent 听。",
      images: ["/og.png"],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
