import type { Metadata } from "next";
import Link from "next/link";

import {
  institutionalContent,
  institutionalRevision,
} from "@/data/institutional-content";
import {
  type InstitutionalPageKey,
  institutionalPages,
} from "@/data/institutional-navigation";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { publicPageMetadata } from "@/lib/seo/site";

const textLink =
  "font-semibold text-brand underline decoration-brand/45 underline-offset-4 hover:decoration-brand";

export function institutionalMetadata(page: InstitutionalPageKey): Metadata {
  return publicPageMetadata({
    path: institutionalPages[page].href,
    title: institutionalPages[page].label,
    description: institutionalContent[page].description,
    indexable: page === "support",
  });
}

export function InstitutionalPage({ page }: { page: InstitutionalPageKey }) {
  const { label } = institutionalPages[page];
  const {
    description,
    sections,
    related,
    revision = institutionalRevision,
  } = institutionalContent[page];

  return (
    <main id="conteudo" className="page-shell py-10 sm:py-16">
      <article className="mx-auto max-w-3xl">
        <header>
          <h1 className="font-display text-4xl leading-tight text-brand sm:text-6xl">
            {label}
          </h1>
          <p className="mt-4 text-base leading-7 text-ink sm:text-lg">
            {description}
          </p>
          <p className="mt-5 rounded-xl border border-brand/15 bg-surface px-4 py-3 text-sm leading-6 text-muted">
            {institutionalRevision.notice} Atualizada em{" "}
            <time dateTime={revision.iso}>{revision.label}</time>.
          </p>
        </header>

        <nav aria-label="Seções desta página" className="mt-7">
          <ul className="flex flex-wrap gap-x-5 gap-y-3 text-sm leading-6">
            {sections.map(({ id, title }) => (
              <li key={id}>
                <a className={textLink} href={`#${id}`}>
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-9 grid gap-8">
          {sections.map(({ id, title, paragraphs, points, references }) => (
            <section
              key={id}
              aria-labelledby={id}
              className="border-t border-border pt-6"
            >
              <h2
                id={id}
                className="font-display text-3xl leading-tight text-ink sm:text-4xl"
              >
                {title}
              </h2>
              {points ? (
                <ul className="mt-4 list-disc space-y-3 ps-5 text-base leading-7 text-ink">
                  {points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              ) : null}
              {paragraphs?.map((paragraph) => (
                <p
                  key={paragraph}
                  className="mt-4 text-base leading-7 text-ink"
                >
                  {paragraph}
                </p>
              ))}
              {references ? (
                <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-3 text-sm leading-6">
                  {references.map((ref) => (
                    <li key={ref.href}>
                      <a className={textLink} href={ref.href}>
                        {ref.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>

        <nav
          aria-labelledby="related-institutional"
          className="mt-10 rounded-xl border border-brand/15 bg-surface p-5 sm:p-6"
        >
          <h2
            id="related-institutional"
            className="font-display text-2xl text-ink"
          >
            Veja também
          </h2>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-3 text-sm leading-6">
            {related.map((key) => (
              <li key={key}>
                <Link href={institutionalPages[key].href} className={textLink}>
                  {institutionalPages[key].label}
                </Link>
              </li>
            ))}
            {page === "support" && !isDemoShowcase ? (
              <li>
                <Link href="/minha-conta" className={textLink}>
                  Minha conta
                </Link>
              </li>
            ) : null}
          </ul>
        </nav>
      </article>
    </main>
  );
}
