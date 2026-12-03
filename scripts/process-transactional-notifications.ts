async function main() {
  if (!process.argv.slice(2).includes("--send")) {
    console.info("Envio transacional desabilitado para esta execução.");
    return;
  }

  const {
    readAdministrativeEmailConfiguration,
    readAdministrativeWhatsAppConfiguration,
  } = await import("@/lib/server/administrative-notification-settings");
  if (
    !readAdministrativeEmailConfiguration() &&
    !readAdministrativeWhatsAppConfiguration()
  ) {
    console.info(
      "Envio administrativo desabilitado ou configuração incompleta.",
    );
    return;
  }

  const { database } = await import("@/lib/server/database");
  try {
    const { transactionalNotificationService } = await import(
      "@/lib/server/notifications"
    );
    const result = await transactionalNotificationService.processPending();
    if (!result.available) {
      console.info("A fila de notificações ainda não está instalada.");
    } else if (result.configured) {
      console.info(JSON.stringify(result));
    }
  } finally {
    await database.$client.end({ timeout: 5 });
  }
}

main().catch(() => {
  console.error("Não foi possível processar a fila de notificações.");
  process.exitCode = 1;
});
