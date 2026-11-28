import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("terms");

export default function TermsOfUsePage() {
  return <InstitutionalPage page="terms" />;
}
