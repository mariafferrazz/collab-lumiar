import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("cookies");

export default function CookiePolicyPage() {
  return <InstitutionalPage page="cookies" />;
}
