import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { RailwayAdminError } from "./first-railway-admin";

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

export async function readRailwayAdminInput(environmentLabel: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new RailwayAdminError("Use um terminal interativo privado.");
  }

  const visible = operatorPrompt(process.stdout);
  let name: string;
  let email: string;
  try {
    name = await visible.question(`Nome para a conta de ${environmentLabel}: `);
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
      `Senha nova e exclusiva de ${environmentLabel}: `,
    );
    const passwordConfirmation = await readPassword("Repita a senha nova: ");
    return { name, email, password, passwordConfirmation };
  } finally {
    hidden.close();
  }
}
