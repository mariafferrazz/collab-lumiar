export interface FiscalIssuanceRequest {
  documentId: string;
  idempotencyKey: string;
}

export interface FiscalIssuerDocumentReference {
  externalId: string;
  status: string;
}

export interface FiscalIssuerAuthorization
  extends FiscalIssuerDocumentReference {
  provider: string;
  documentNumber: string | null;
  series: string | null;
  accessKey: string | null;
  authorizationProtocol: string;
  issuedAt: Date;
  issuerEventId: string;
  payloadSha256: string;
}

export interface FiscalIssuerFileReferences {
  xmlStorageKey: string | null;
  auxiliaryStorageKey: string | null;
}

export interface FiscalIssuer {
  readonly provider: string;
  readonly enabled: boolean;
  requestIssuance(
    input: FiscalIssuanceRequest,
  ): Promise<FiscalIssuerDocumentReference>;
  consult(externalId: string): Promise<FiscalIssuerDocumentReference>;
  cancel(input: {
    externalId: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<FiscalIssuerDocumentReference>;
  fetchFiles(externalId: string): Promise<FiscalIssuerFileReferences>;
}
