import type { Metadata } from "next";
import { Cormorant_Garamond, DM_Sans } from "next/font/google";
import { Suspense } from "react";
import { CatalogModeNotice } from "@/components/catalog/catalog-mode-notice";
import { CommerceProvider } from "@/components/commerce/commerce-provider";
import { ScrollToTopOnNavigation } from "@/components/layout/scroll-to-top-on-navigation";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { HOME_DESCRIPTION, isPublicProduction, noIndex } from "@/lib/seo/site";
import { SITE_ORIGIN } from "@/lib/site-origin";

import "./globals.css";

const displayFont = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-collab-display",
  display: "swap",
});

const sansFont = DM_Sans({
  subsets: ["latin"],
  variable: "--font-collab-sans",
  display: "swap",
});

export const metadata: Metadata = {
  ...(isPublicProduction()
    ? { metadataBase: new URL(SITE_ORIGIN) }
    : { robots: noIndex }),
  title: {
    default: "COLLAB Lumiar",
    template: "%s | COLLAB",
  },
  description: HOME_DESCRIPTION,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      data-scroll-behavior="smooth"
      className={`${displayFont.variable} ${sansFont.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <a className="skip-link" href="#conteudo">
          Pular para o conteúdo
        </a>
        {isDemoShowcase ? (
          <aside
            className="bg-brand px-4 py-2 text-center text-sm text-cream"
            aria-label="Aviso da vitrine"
          >
            Vitrine demonstrativa. Produtos, preços e estoque são fictícios.
            Compras, frete e contas estão desativados.
          </aside>
        ) : resolvePublicCatalogSource(process.env) === "demo" ? (
          <CatalogModeNotice />
        ) : null}
        <CommerceProvider>
          <SiteHeader />
          {children}
        </CommerceProvider>
        <SiteFooter />
        <Suspense fallback={null}>
          <ScrollToTopOnNavigation />
        </Suspense>
      </body>
    </html>
  );
}
