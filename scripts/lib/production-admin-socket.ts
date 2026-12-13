import { connect } from "node:net";
import type postgres from "postgres";
import { PRODUCTION } from "./production-target";

export function productionAdminSocket(
  value: string | undefined,
): postgres.Options["socket"] {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!/^[0-9]{4,5}$/u.test(value) || port <= 1024 || port > 65535) {
    throw new Error("A porta do túnel privado de produção é inválida.");
  }
  // Only the transport changes. Postgres.js keeps the destination and TLS
  // from the validated production DSN and negotiates TLS over this socket.
  return (_options, host, targetPort) => {
    if (host !== PRODUCTION.host || String(targetPort) !== PRODUCTION.port) {
      throw new Error("Destino do socket PostgreSQL divergente.");
    }
    return new Promise((resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port });
      socket.once("error", reject);
      socket.setTimeout(5000, () =>
        socket.destroy(new Error("Túnel PostgreSQL indisponível.")),
      );
      socket.once("connect", () => {
        socket.setTimeout(0);
        socket.removeListener("error", reject);
        // net.Socket has separate overloads for end() and end(bytes).
        resolve(socket as unknown as postgres.SocketLike);
      });
    });
  };
}
