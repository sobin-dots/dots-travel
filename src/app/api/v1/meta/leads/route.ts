import { NextRequest } from 'next/server';
import { type Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { authenticateRequest } from '@/lib/api-auth';
import {
  extractMetaContactFields,
  formatLeadIntakeError,
  isDummyMetaValue,
  parseMetaTimestamp,
} from '@/lib/lead-intake/normalize';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const organizationId = auth!.organizationId;
    const sp = req.nextUrl.searchParams;
    const page = Math.max(1, Number(sp.get('page') || '1') || 1);
    const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize') || '25') || 25));
    const status = (sp.get('status') || '').trim();
    const connectionId = (sp.get('connectionId') || '').trim();
    const pageId = (sp.get('pageId') || '').trim();
    const formId = (sp.get('formId') || '').trim();
    const campaignId = (sp.get('campaignId') || '').trim();
    const from = (sp.get('from') || '').trim();
    const to = (sp.get('to') || '').trim();
    const q = (sp.get('q') || '').trim();

    const where: Prisma.LeadSubmissionWhereInput = {
      organizationId,
      connection: {
        provider: 'meta',
        ...(pageId ? { externalPageId: pageId } : {}),
      },
      ...(connectionId ? { connectionId } : {}),
    };

    if (status) {
      if (status === 'pending') {
        where.status = { in: ['pending', 'processing'] };
      } else {
        where.status = status;
      }
    }

    if (from || to) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (from) {
        const d = new Date(from);
        if (!Number.isNaN(d.getTime())) createdAt.gte = d;
      }
      if (to) {
        const d = new Date(to);
        if (!Number.isNaN(d.getTime())) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
            d.setUTCHours(23, 59, 59, 999);
          }
          createdAt.lte = d;
        }
      }
      if (Object.keys(createdAt).length > 0) {
        where.createdAt = createdAt;
      }
    }

    const andFilters: Prisma.LeadSubmissionWhereInput[] = [];
    if (formId) {
      andFilters.push({
        OR: [
          { lead: { formId } },
          { payload: { path: ['form_id'], equals: formId } },
        ],
      });
    }
    if (campaignId) {
      andFilters.push({
        OR: [
          { lead: { campaignId } },
          { payload: { path: ['campaign_id'], equals: campaignId } },
        ],
      });
    }
    if (q) {
      andFilters.push({
        OR: [
          { externalId: { contains: q, mode: 'insensitive' } },
          { lead: { title: { contains: q, mode: 'insensitive' } } },
          { lead: { customerEmail: { contains: q, mode: 'insensitive' } } },
          { lead: { formName: { contains: q, mode: 'insensitive' } } },
          { lead: { campaignName: { contains: q, mode: 'insensitive' } } },
          { lead: { contact: { name: { contains: q, mode: 'insensitive' } } } },
          { lead: { contact: { phone: { contains: q, mode: 'insensitive' } } } },
          { lead: { contact: { email: { contains: q, mode: 'insensitive' } } } },
        ],
      });
    }
    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    const [totalCount, rows, statusGroups, orgConnections, leadFacets] = await Promise.all([
      db.leadSubmission.count({ where }),
      db.leadSubmission.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          connectionId: true,
          externalId: true,
          status: true,
          attempts: true,
          error: true,
          payload: true,
          leadId: true,
          createdAt: true,
          connection: {
            select: {
              id: true,
              name: true,
              externalPageId: true,
              pageName: true,
              adAccountId: true,
              adAccountName: true,
              formNames: true,
            },
          },
          lead: {
            select: {
              id: true,
              title: true,
              status: true,
              stage: true,
              temperature: true,
              formId: true,
              formName: true,
              campaignId: true,
              campaignName: true,
              adId: true,
              adName: true,
              customerEmail: true,
              duplicateContactFlag: true,
              assignedTo: { select: { id: true, name: true } },
              contact: { select: { id: true, name: true, phone: true, email: true } },
              metadata: true,
            },
          },
        },
      }),
      db.leadSubmission.groupBy({
        by: ['status'],
        where: { organizationId, connection: { provider: 'meta' } },
        _count: { _all: true },
      }),
      db.leadConnection.findMany({
        where: { organizationId, provider: 'meta' },
        select: {
          id: true,
          name: true,
          externalPageId: true,
          pageName: true,
          formNames: true,
        },
        orderBy: { name: 'asc' },
      }),
      db.lead.findMany({
        where: { organizationId, source: 'meta' },
        select: {
          formId: true,
          formName: true,
          campaignId: true,
          campaignName: true,
        },
        distinct: ['formId', 'campaignId'],
        take: 100,
      }),
    ]);

    const stats = { total: 0, processed: 0, pending: 0, failed: 0, ignored: 0 };
    for (const grp of statusGroups) {
      const c = grp._count._all;
      stats.total += c;
      if (grp.status === 'processed') stats.processed += c;
      else if (grp.status === 'pending' || grp.status === 'processing') stats.pending += c;
      else if (grp.status === 'failed') stats.failed += c;
      else if (grp.status === 'ignored') stats.ignored += c;
    }

    const formsMap = new Map<string, string>();
    const campaignsMap = new Map<string, string>();
    for (const conn of orgConnections) {
      if (conn.formNames && typeof conn.formNames === 'object' && !Array.isArray(conn.formNames)) {
        for (const [fId, fName] of Object.entries(conn.formNames as Record<string, unknown>)) {
          if (typeof fName === 'string' && fName.trim()) {
            formsMap.set(fId, fName.trim());
          }
        }
      }
    }
    for (const lf of leadFacets) {
      if (lf.formId && lf.formName && !formsMap.has(lf.formId)) {
        formsMap.set(lf.formId, lf.formName);
      }
      if (lf.campaignId) {
        campaignsMap.set(lf.campaignId, lf.campaignName || lf.campaignId);
      }
    }

    const items = rows.map((row) => {
      const payloadObj =
        row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
          ? (row.payload as Record<string, unknown>)
          : {};
      const leadMeta =
        row.lead?.metadata &&
        typeof row.lead.metadata === 'object' &&
        !Array.isArray(row.lead.metadata)
          ? (row.lead.metadata as Record<string, unknown>)
          : {};
      const connForms =
        row.connection.formNames &&
        typeof row.connection.formNames === 'object' &&
        !Array.isArray(row.connection.formNames)
          ? (row.connection.formNames as Record<string, string>)
          : {};

      const extracted = extractMetaContactFields(payloadObj.field_data);
      const rawFormAnswers =
        leadMeta.formAnswers &&
        typeof leadMeta.formAnswers === 'object' &&
        !Array.isArray(leadMeta.formAnswers)
          ? Object.fromEntries(
              Object.entries(leadMeta.formAnswers as Record<string, unknown>)
                .filter(([, v]) => v != null && String(v).trim() !== '')
                .map(([k, v]) => [k, String(v).trim()])
            )
          : {};
      const submittedFields =
        Object.keys(extracted.answers).length > 0 ? extracted.answers : rawFormAnswers;

      const resolvedFormId =
        row.lead?.formId || (payloadObj.form_id ? String(payloadObj.form_id) : null);
      const resolvedFormName =
        row.lead?.formName ||
        (typeof payloadObj.form_name === 'string' && payloadObj.form_name.trim()
          ? payloadObj.form_name.trim()
          : null) ||
        (resolvedFormId ? connForms[resolvedFormId] || null : null);
      const resolvedCampaignId =
        row.lead?.campaignId ||
        (payloadObj.campaign_id ? String(payloadObj.campaign_id) : null);
      const resolvedCampaignName =
        row.lead?.campaignName ||
        (typeof payloadObj.campaign_name === 'string' && payloadObj.campaign_name.trim()
          ? payloadObj.campaign_name.trim()
          : null) ||
        (resolvedCampaignId ? campaignsMap.get(resolvedCampaignId) || null : null);

      return {
        id: row.id,
        connectionId: row.connectionId,
        externalId: row.externalId,
        status: row.status,
        attempts: row.attempts,
        error: row.error ? formatLeadIntakeError(row.error) : null,
        createdAt: (parseMetaTimestamp(payloadObj.created_time) ?? row.createdAt).toISOString(),
        pageId:
          row.connection.externalPageId ||
          (payloadObj.page_id ? String(payloadObj.page_id) : null),
        pageName: row.connection.pageName || row.connection.name,
        adAccountId: row.connection.adAccountId,
        adAccountName: row.connection.adAccountName,
        formId: resolvedFormId,
        formName: resolvedFormName,
        campaignId: resolvedCampaignId,
        campaignName: resolvedCampaignName,
        adId: row.lead?.adId || (payloadObj.ad_id ? String(payloadObj.ad_id) : null),
        adName:
          row.lead?.adName ||
          (typeof payloadObj.ad_name === 'string' && payloadObj.ad_name.trim()
            ? payloadObj.ad_name.trim()
            : null),
        customerName:
          row.lead?.contact?.name ||
          (typeof leadMeta.customerName === 'string' ? leadMeta.customerName : null) ||
          extracted.name ||
          null,
        customerPhone:
          row.lead?.contact?.phone ||
          (typeof leadMeta.customerPhone === 'string' ? leadMeta.customerPhone : null) ||
          extracted.phone ||
          (extracted.rawPhone && !isDummyMetaValue(extracted.rawPhone) ? extracted.rawPhone : null) ||
          null,
        customerEmail:
          row.lead?.contact?.email ||
          row.lead?.customerEmail ||
          extracted.email ||
          null,
        submittedFields: Object.keys(submittedFields).length > 0 ? submittedFields : undefined,
        leadId: row.leadId,
        leadStage: row.lead?.stage || null,
        leadTemperature: row.lead?.temperature || null,
        assignedTo: row.lead?.assignedTo || null,
        duplicateContactFlag: row.lead?.duplicateContactFlag ?? false,
      };
    });

    return metaJson({
      items,
      pagination: {
        page,
        pageSize,
        totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      },
      stats,
      facets: {
        pages: orgConnections.map((c) => ({
          connectionId: c.id,
          pageId: c.externalPageId,
          name: c.pageName || c.name,
        })),
        forms: Array.from(formsMap.entries()).map(([id, name]) => ({ id, name })),
        campaigns: Array.from(campaignsMap.entries()).map(([id, name]) => ({ id, name })),
      },
    });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to load Meta leads');
  }
}
