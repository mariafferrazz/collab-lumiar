import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("support");

export default function SupportPage() {
  return <InstitutionalPage page="support" />;
}
