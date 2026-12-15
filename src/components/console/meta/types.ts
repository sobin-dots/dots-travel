export interface MetaAccountDto {
  id: string;
  fbUserId: string;
  name: string;
  pictureUrl: string | null;
  scopes: string[];
  tokenExpiresAt: string | null;
  status: 'active' | 'needs_reauth' | 'revoked' | string;
  lastCheckedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface MetaConnectionDto {
  id: string;
  name: string;
  enabled: boolean;
  metaAccountId: string | null;
  externalPageId: string | null;
  pageName: string | null;
  adAccountId: string | null;
  adAccountName: string | null;
  syncAllCampaigns: boolean;
  campaignIds: string[];
  status: string;
  statusMessage: string | null;
  lastReceivedAt: string | null;
  lastSyncedAt: string | null;
}

export interface MetaStatusDto {
  appConfigured: boolean;
  webhookVerifyTokenConfigured: boolean;
  graphVersion: string;
  oauthCallbackUrl: string;
  webhookUrl: string;
  dataDeletionUrl: string;
  deauthorizeUrl: string;
  privacyPolicyUrl: string;
  termsUrl: string;
  accounts: MetaAccountDto[];
  connections: MetaConnectionDto[];
  missingScopes: string[];
  stats: {
    total: number;
    processed: number;
    pending: number;
    failed: number;
    ignored: number;
  };
}

export interface MetaAdAccountDto {
  id: string;
  accountId: string;
  name: string;
  accountStatus: number;
  currency: string | null;
  businessName: string | null;
}

export interface MetaCampaignDto {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string | null;
  objective: string | null;
}

export interface MetaPageDto {
  id: string;
  name: string;
  category: string | null;
  pictureUrl: string | null;
  tasks: string[];
  canManageLeads: boolean;
  connected: boolean;
  connectionId: string | null;
  enabled: boolean;
  adAccountId: string | null;
  adAccountName: string | null;
  syncAllCampaigns: boolean;
  campaignIds: string[];
  status: string | null;
  statusMessage: string | null;
  lastReceivedAt: string | null;
  lastSyncedAt: string | null;
}

export interface MetaLeadItemDto {
  id: string;
  connectionId: string;
  externalId: string;
  status: string;
  attempts: number;
  error: string | null;
  createdAt: string;
  pageId: string | null;
  pageName: string;
  adAccountId: string | null;
  adAccountName: string | null;
  formId: string | null;
  formName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adId: string | null;
  adName: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  submittedFields?: Record<string, string>;
  leadId: string | null;
  leadStage: string | null;
  leadTemperature: string | null;
  assignedTo: { id: string; name: string } | null;
  duplicateContactFlag: boolean;
}

export interface MetaLeadsResponseDto {
  items: MetaLeadItemDto[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
  stats: {
    total: number;
    processed: number;
    pending: number;
    failed: number;
    ignored: number;
  };
  facets: {
    pages: { connectionId: string; pageId: string | null; name: string }[];
    forms: { id: string; name: string }[];
    campaigns: { id: string; name: string }[];
  };
}
