export const institutionalPages = {
  privacy: {
    href: "/politica-de-privacidade",
    label: "Política de privacidade",
  },
  terms: { href: "/termos-de-uso", label: "Termos de uso" },
  returns: { href: "/trocas-e-devolucoes", label: "Trocas e devoluções" },
  delivery: { href: "/politica-de-entrega", label: "Política de entrega" },
  cookies: { href: "/politica-de-cookies", label: "Política de cookies" },
  support: { href: "/atendimento", label: "Atendimento" },
} as const;

export type InstitutionalPageKey = keyof typeof institutionalPages;

export const collabInstagram = {
  href: "https://www.instagram.com/lojacollablumiar/",
  label: "@lojacollablumiar",
} as const;
