import "server-only";

export const PRIVATE_ENVIRONMENT_VARIABLES = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "AUTH_EMAIL_PROVIDER",
  "AUTH_EMAIL_FROM",
  "RESEND_API_KEY",
  "MERCADO_PAGO_ACCESS_TOKEN",
  "MERCADO_PAGO_WEBHOOK_SECRET",
  "MERCADO_PAGO_ENVIRONMENT",
  "MERCADO_PAGO_RETURN_BASE_URL",
  "MERCADO_PAGO_COLLECTOR_ID",
  "MERCADO_PAGO_CHECKOUT_ENABLED",
  "MELHOR_ENVIO_CLIENT_ID",
  "MELHOR_ENVIO_CLIENT_SECRET",
  "MELHOR_ENVIO_ACCESS_TOKEN",
  "MELHOR_ENVIO_REFRESH_TOKEN",
  "MELHOR_ENVIO_ENVIRONMENT",
  "MELHOR_ENVIO_ORIGIN_POSTAL_CODE",
  "MELHOR_ENVIO_APP_NAME",
  "MELHOR_ENVIO_TECHNICAL_EMAIL",
  "MELHOR_ENVIO_REDIRECT_URI",
  "INSTAGRAM_USER_ID",
  "INSTAGRAM_ACCESS_TOKEN",
  "INSTAGRAM_CREDENTIALS_FILE",
  "INSTAGRAM_APP_ID",
  "INSTAGRAM_APP_SECRET",
  "INSTAGRAM_REDIRECT_URI",
  "MEDIA_STORAGE_MODE",
  "MEDIA_S3_ENDPOINT",
  "MEDIA_S3_REGION",
  "MEDIA_S3_BUCKET",
  "MEDIA_S3_ACCESS_KEY_ID",
  "MEDIA_S3_SECRET_ACCESS_KEY",
  "MEDIA_S3_FORCE_PATH_STYLE",
] as const;

export type PrivateEnvironmentVariable =
  (typeof PRIVATE_ENVIRONMENT_VARIABLES)[number];

export function getRequiredServerEnvironmentVariable(
  name: PrivateEnvironmentVariable,
): string {
  const value = process.env[name];

  if (!value?.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }

  return value;
}

export function getOptionalServerEnvironmentVariable(
  name: string,
): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}
