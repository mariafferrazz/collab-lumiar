import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("returns");

export default function ReturnsPolicyPage() {
  return <InstitutionalPage page="returns" />;
}
