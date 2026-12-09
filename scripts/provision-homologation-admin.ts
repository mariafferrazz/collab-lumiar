import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  HomologationAdminError,
  provisionHomologationAdmin,
} from "./lib/homologation-admin";

function operatorPrompt(output: Writable) {
  const prompt = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  const cancellation = new AbortController();
  prompt.on("SIGINT", () => cancellation.abort());
  prompt.on("close", () => cancellation.abort());
  return {
    question: (label: string) =>
      prompt.question(label, { signal: cancellation.signal }),
    close: () => prompt.close(),
  };
}

async function readInput() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new HomologationAdminError("Use um terminal interativo privado.");
  }

  const visible = operatorPrompt(process.stdout);
  let name: string;
  let email: string;
  try {
    name = await visible.question("Nome para a conta de homologação: ");
    email = await visible.question("E-mail administrativo: ");
  } finally {
    visible.close();
  }

  const hidden = operatorPrompt(
    new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    }),
  );
  const readPassword = async (label: string) => {
    process.stdout.write(label);
    try {
      return await hidden.question("");
    } finally {
      process.stdout.write("\n");
    }
  };
  try {
    const password = await readPassword(
      "Senha nova e exclusiva da homologação: ",
    );
    const passwordConfirmation = await readPassword("Repita a senha nova: ");
    return { name, email, password, passwordConfirmation };
  } finally {
    hidden.close();
  }
}

async function main() {
  if (process.argv.slice(2).join(" ") !== "--apply") {
    throw new HomologationAdminError(
      "Use npm run homologacao:admin:create -- --apply.",
    );
  }
  await provisionHomologationAdmin(
    {
      projectId: process.env.RAILWAY_PROJECT_ID,
      environmentId: process.env.RAILWAY_ENVIRONMENT_ID,
      environmentName: process.env.RAILWAY_ENVIRONMENT_NAME,
      databaseUrl: getRequiredServerEnvironmentVariable("DATABASE_URL"),
      marker: getRequiredServerEnvironmentVariable(
        "COLLAB_RAILWAY_DATABASE_MARKER",
      ),
      authOrigin: getRequiredServerEnvironmentVariable("BETTER_AUTH_URL"),
      authSecret: getRequiredServerEnvironmentVariable("BETTER_AUTH_SECRET"),
      approvedEmail: getRequiredServerEnvironmentVariable(
        "COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL",
      ),
    },
    readInput,
  );
  console.log(
    "[homologacao-admin] Conta ADMIN criada. Nenhuma sessão iniciada.",
  );
}

main().catch((error) => {
  console.error(
    "[homologacao-admin]",
    error instanceof HomologationAdminError
      ? error.message
      : "Provisionamento interrompido. Confira as variáveis e permissões de homologação.",
  );
  process.exitCode = 1;
});
