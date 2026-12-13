import { serializeStructuredData } from "@/lib/seo/site";

export function StructuredData({ value }: { value: object }) {
  return (
    <script
      type="application/ld+json"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: O serializador escapa toda abertura de tag.
      dangerouslySetInnerHTML={{ __html: serializeStructuredData(value) }}
    />
  );
}
