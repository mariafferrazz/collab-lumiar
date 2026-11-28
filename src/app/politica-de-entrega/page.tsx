import {
  InstitutionalPage,
  institutionalMetadata,
} from "@/components/layout/institutional-page";

export const metadata = institutionalMetadata("delivery");

export default function DeliveryPolicyPage() {
  return <InstitutionalPage page="delivery" />;
}
