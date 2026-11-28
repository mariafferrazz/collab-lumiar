import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("privacy");

export default function PrivacyPolicyPage() {
  return <InstitutionalPage page="privacy" />;
}
