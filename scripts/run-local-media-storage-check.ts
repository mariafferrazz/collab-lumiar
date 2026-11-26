import {
  buildLocalAdminProcessEnvironment,
  readLocalAdminEnvironment,
} from "./lib/local-admin-environment";

async function main() {
  const { environment } = await readLocalAdminEnvironment();
  Object.assign(
    process.env,
    buildLocalAdminProcessEnvironment(environment, process.env),
  );

  await import("./local-media-storage-check.mjs");
}

void main();
