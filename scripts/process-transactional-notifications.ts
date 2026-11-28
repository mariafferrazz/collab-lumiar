async function main() {
  if (!process.argv.slice(2).includes("--send")) {
    console.info("Envio transacional desabilitado para esta execução.");
    return;
  }

  const { readResendEmailConfiguration } = await import(
    "@/lib/server/auth-settings"
  );
  try {
    const configuration = readResendEmailConfiguration();
    if (new URL(configuration.trustedOrigin).protocol !== "https:") {
      throw new Error("HTTPS obrigatório.");
    }
  } catch {
    console.info("Envio transacional indisponível. Verifique a configuração.");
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
