import "server-only";

import {
  createFiscalDocumentDraft,
  exportFiscalAccountingCsv,
  getFiscalDashboard,
  recordFiscalSettingsReview,
  saveFiscalSettings,
  saveProductFiscalProfile,
} from "@/lib/fiscal/repository";
import { database } from "@/lib/server/database";
import { disabledFiscalIssuer } from "@/lib/server/fiscal-issuer";

export const fiscalService = {
  dashboard: () => getFiscalDashboard(database),
  saveSettings: (
    input: Parameters<typeof saveFiscalSettings>[1],
    actorUserId: string,
  ) => saveFiscalSettings(database, input, actorUserId),
  recordSettingsReview: (
    input: Parameters<typeof recordFiscalSettingsReview>[1],
    actorUserId: string,
  ) => recordFiscalSettingsReview(database, input, actorUserId),
  saveProductProfile: (
    input: Parameters<typeof saveProductFiscalProfile>[1],
    actorUserId: string,
  ) => saveProductFiscalProfile(database, input, actorUserId),
  createDocumentDraft: (
    input: Parameters<typeof createFiscalDocumentDraft>[1],
    actorUserId: string,
  ) => createFiscalDocumentDraft(database, input, actorUserId),
  exportAccountingCsv: () => exportFiscalAccountingCsv(database),
  issuer: disabledFiscalIssuer,
};
