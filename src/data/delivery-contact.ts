const pickupAddress = process.env.DELIVERY_PICKUP_ADDRESS?.trim();
const whatsappNumber = process.env.DELIVERY_WHATSAPP_NUMBER?.trim() ?? "";

export const deliveryContact =
  pickupAddress && /^[1-9][0-9]{10,14}$/u.test(whatsappNumber)
    ? {
        pickupAddress,
        whatsapp: {
          label: "WhatsApp da COLLAB",
          href: `https://wa.me/${whatsappNumber}`,
        },
      }
    : undefined;
