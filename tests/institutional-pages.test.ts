import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import SupportPage from "@/app/atendimento/page";
import CookiePolicyPage from "@/app/politica-de-cookies/page";
import DeliveryPolicyPage from "@/app/politica-de-entrega/page";
import PrivacyPolicyPage from "@/app/politica-de-privacidade/page";
import TermsOfUsePage from "@/app/termos-de-uso/page";
import ReturnsPolicyPage from "@/app/trocas-e-devolucoes/page";
import { institutionalMetadata } from "@/components/layout/institutional-page";
import { SiteFooter } from "@/components/layout/site-footer";
import {
  institutionalContent,
  institutionalRevision,
} from "@/data/institutional-content";
import {
  collabInstagram,
  type InstitutionalPageKey,
  institutionalPages,
} from "@/data/institutional-navigation";
import {
  CART_STORAGE_KEY,
  FAVORITES_STORAGE_KEY,
} from "@/lib/commerce/storage";

const pageComponents = {
  privacy: PrivacyPolicyPage,
  terms: TermsOfUsePage,
  returns: ReturnsPolicyPage,
  delivery: DeliveryPolicyPage,
  cookies: CookiePolicyPage,
  support: SupportPage,
};

test("renderiza as seis rotas com navegação interna e SEO de prévia", () => {
  for (const key of Object.keys(pageComponents) as InstitutionalPageKey[]) {
    const html = renderToStaticMarkup(createElement(pageComponents[key]));
    const metadata = institutionalMetadata(key);
    assert.equal(metadata.title, institutionalPages[key].label);
    assert.ok(metadata.description);
    assert.deepEqual(metadata.robots, { index: false, follow: true });
    assert.ok(html.includes('id="conteudo"'));
    assert.ok(html.includes(institutionalPages[key].label));
    assert.ok(html.includes(`dateTime="${institutionalRevision.iso}"`));
    assert.ok(html.includes(institutionalRevision.notice));
    const { sections, related } = institutionalContent[key];
    assert.equal(new Set(sections.map(({ id }) => id)).size, sections.length);
    for (const { id } of sections) {
      assert.ok(html.includes(`id="${id}"`) && html.includes(`href="#${id}"`));
    }
    for (const relatedKey of related) {
      assert.ok(html.includes(`href="${institutionalPages[relatedKey].href}"`));
    }
  }
});

test("o rodapé aponta diretamente para as seis rotas institucionais", () => {
  const html = renderToStaticMarkup(createElement(SiteFooter));
  for (const { href } of Object.values(institutionalPages)) {
    assert.ok(html.includes(`href="${href}"`), href);
  }
});

test("o atendimento usa somente o canal público existente e não recebe dados", () => {
  const html = renderToStaticMarkup(createElement(SupportPage));
  assert.ok(html.includes(`href="${collabInstagram.href}"`));
  assert.ok(html.includes('href="/minha-conta"'));
  assert.match(html, /canal formal/u);
  for (const Page of Object.values(pageComponents)) {
    const markup = renderToStaticMarkup(createElement(Page));
    assert.doesNotMatch(
      markup,
      /<form\b|<input\b|(?:mailto|tel):|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|RESEND_API_KEY|DATABASE_URL/u,
    );
  }
});

test("a política descreve o armazenamento real sem controle fictício de consentimento", () => {
  const html = renderToStaticMarkup(createElement(CookiePolicyPage));
  assert.ok(html.includes(CART_STORAGE_KEY));
  assert.ok(html.includes(FAVORITES_STORAGE_KEY));
  assert.ok(html.includes("collab.session_token"));
  assert.doesNotMatch(html, /<button\b|gtag\(|pixel\.js/u);
});
