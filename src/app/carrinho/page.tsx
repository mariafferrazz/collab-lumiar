import type { Metadata } from "next";
import { Suspense } from "react";

import { CartPageContent } from "@/components/commerce/cart-page-content";
import { CartView } from "@/components/commerce/cart-view";
import { readSession } from "@/lib/server/auth-session";
import { customerAccount } from "@/lib/server/customer-account";

export const metadata: Metadata = {
  title: "Carrinho",
  description: "Revise produtos, variações e quantidades salvas no carrinho.",
};

async function CartWithCustomerPostalCode() {
  const session = await readSession();
  let defaultPostalCode: string | undefined;
  if (session) {
    try {
      const addresses = await customerAccount.addresses(session.user.id);
      defaultPostalCode =
        addresses.find(({ isDefault }) => isDefault)?.postalCode ??
        addresses[0]?.postalCode;
    } catch {
      defaultPostalCode = undefined;
    }
  }
  return <CartView defaultPostalCode={defaultPostalCode} />;
}

export default function CartPage() {
  return (
    <CartPageContent>
      <Suspense fallback={<CartView />}>
        <CartWithCustomerPostalCode />
      </Suspense>
    </CartPageContent>
  );
}
