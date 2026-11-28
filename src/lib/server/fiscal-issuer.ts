import "server-only";

import type {
  FiscalIssuanceRequest,
  FiscalIssuer,
  FiscalIssuerDocumentReference,
  FiscalIssuerFileReferences,
} from "@/lib/fiscal/issuer";

export class FiscalIssuanceDisabledError extends Error {
  constructor() {
    super(
      "A emissão fiscal permanece desativada até a escolha do fornecedor e a validação contábil.",
    );
    this.name = "FiscalIssuanceDisabledError";
  }
}

async function unavailable(): Promise<never> {
  throw new FiscalIssuanceDisabledError();
}

export const disabledFiscalIssuer: FiscalIssuer = {
  provider: "unconfigured",
  enabled: false,
  requestIssuance(
    _input: FiscalIssuanceRequest,
  ): Promise<FiscalIssuerDocumentReference> {
    return unavailable();
  },
  consult(_externalId: string): Promise<FiscalIssuerDocumentReference> {
    return unavailable();
  },
  cancel(_input): Promise<FiscalIssuerDocumentReference> {
    return unavailable();
  },
  fetchFiles(_externalId: string): Promise<FiscalIssuerFileReferences> {
    return unavailable();
  },
};
