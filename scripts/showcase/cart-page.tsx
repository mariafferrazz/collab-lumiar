import type { Metadata } from "next";
import { CartPageContent } from "@/components/commerce/cart-page-content";
import { CartView } from "@/components/commerce/cart-view";

export const metadata: Metadata = { title: "Carrinho demonstrativo" };

export default function CartPage() {
  return (
    <CartPageContent>
      <CartView />
    </CartPageContent>
  );
}
