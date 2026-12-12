import type { Metadata, MetadataRoute } from "next";

import {
  collabInstagram,
  institutionalPages,
} from "@/data/institutional-navigation";
import { isSafePublicImageReference } from "@/lib/catalog/source-config";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { SITE_ORIGIN } from "@/lib/site-origin";

export const SITE_NAME = "COLLAB Lumiar";
export const HOME_TITLE = "COLLAB Lumiar | Artesanato e loja colaborativa";
export const HOME_DESCRIPTION =
  "Conheça a COLLAB, loja colaborativa de artesanato e produtos autorais de artistas de Lumiar, Nova Friburgo e região.";

export const noIndex = { index: false, follow: false } as const;
const privatePaths = [
  "/admin",
  "/api",
  "/media/admin",
  "/minha-conta",
  "/entrar",
  "/cadastro",
  "/recuperar-senha",
  "/redefinir-senha",
  "/verificar-email",
  "/pagamento",
  "/carrinho",
  "/favoritos",
];

export function isPrivateSeoPath(path: string) {
  const normalized = path.toLowerCase();
  return privatePaths.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function isPublicProduction(
  environment: Record<string, string | undefined> = process.env,
) {
  return (
    !isDemoShowcase &&
    environment.NODE_ENV === "production" &&
    environment.RAILWAY_ENVIRONMENT_NAME === "production" &&
    environment.CATALOG_DATA_SOURCE?.trim() === "persisted-railway" &&
    environment.BETTER_AUTH_URL?.trim().replace(/\/$/u, "") === SITE_ORIGIN
  );
}

export function siteRobots(indexable: boolean): MetadataRoute.Robots {
  return indexable
    ? {
        rules: {
          userAgent: "*",
          allow: "/",
          disallow: ["/api/", "/media/admin/"],
        },
        sitemap: siteUrl("/sitemap.xml"),
      }
    : { rules: { userAgent: "*", disallow: "/" } };
}

export function siteUrl(path: string) {
  return new URL(path, SITE_ORIGIN).href;
}

export function catalogSeoPath(
  collection: "artistas" | "categorias" | "produtos",
  segment: string,
) {
  return `/${collection}/${encodeURIComponent(segment)}`;
}

function publicSeoImage(src: string | null) {
  if (
    src &&
    (isSafePublicImageReference(src) ||
      /^\/media\/public\/[0-9a-f-]{36}\/(card|gallery|large|artist_profile)$/iu.test(
        src,
      ) ||
      src === "/brand/collab-logo.png")
  ) {
    return siteUrl(src);
  }
  return undefined;
}

export function publicPageMetadata({
  path,
  title,
  description,
  image,
  indexable = true,
}: {
  path: string;
  title: string;
  description: string;
  image?: { src: string | null; alt: string };
  indexable?: boolean;
}): Metadata {
  if (!isPublicProduction()) return { title, description, robots: noIndex };
  const url = siteUrl(path);
  const imageUrl = publicSeoImage(
    image?.src ?? "/images/collab-hero-poster.webp",
  );
  return {
    title,
    description,
    ...(indexable ? {} : { robots: noIndex }),
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      locale: "pt_BR",
      siteName: SITE_NAME,
      title,
      description,
      ...(imageUrl
        ? {
            images: [
              { url: imageUrl, alt: image?.src ? image.alt : SITE_NAME },
            ],
          }
        : {}),
    },
  };
}

export const publicSitemapPaths = [
  "/",
  "/produtos",
  "/artistas",
  "/categorias",
  institutionalPages.support.href,
] as const;

export const homeStructuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": siteUrl("/#website"),
      url: siteUrl("/"),
      name: SITE_NAME,
      inLanguage: "pt-BR",
      publisher: { "@id": siteUrl("/#organization") },
    },
    {
      "@type": "Organization",
      "@id": siteUrl("/#organization"),
      url: siteUrl("/"),
      name: SITE_NAME,
      description: HOME_DESCRIPTION,
      logo: siteUrl("/brand/collab-logo.png"),
      sameAs: [collabInstagram.href],
      areaServed: [
        { "@type": "Place", name: "Lumiar, Nova Friburgo, RJ" },
        { "@type": "City", name: "Nova Friburgo, RJ" },
      ],
    },
  ],
};

export function productStructuredData(product: {
  slug: string;
  name: string;
  description: string;
  material: string;
  images: readonly { src: string | null }[];
}) {
  const url = siteUrl(catalogSeoPath("produtos", product.slug));
  const images = product.images
    .map(({ src }) => publicSeoImage(src))
    .filter(Boolean);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#produto`,
    url,
    name: product.name,
    description: product.description,
    ...(product.material ? { material: product.material } : {}),
    ...(images.length ? { image: images } : {}),
  };
}

export function serializeStructuredData(value: object) {
  return JSON.stringify(value).replace(/</gu, "\\u003c");
}
