import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ leads: [] as { id: string; title: string; stage: string | null }[] }));

vi.mock('@/context/ConsoleContext', () => ({
  useConsole: () => ({ leadsList: state.leads }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

import LeadsPage from '@/app/console/leads/page';

describe('lead Kanban grouping', () => {
  it('shows enquiry-only statuses in New Inquiry and preserves other pipeline columns', () => {
    state.leads = [
      { id: '1', title: 'Sam jo', stage: 'warm' },
      { id: '2', title: 'Contacted lead', stage: 'contacted' },
      { id: '3', title: 'Unanswered lead', stage: 'call_unanswered' },
      { id: '4', title: 'WhatsApp lead', stage: 'whatsapp_sent' },
      { id: '5', title: 'Cold lead', stage: 'cold' },
      { id: '6', title: 'Missing stage lead', stage: null },
      { id: '7', title: 'Quote lead', stage: 'quote_sent' },
    ];

    const markup = renderToStaticMarkup(createElement(LeadsPage));
    const newInquiryColumn = markup.slice(markup.indexOf('New Inquiry'), markup.indexOf('Quote Prep'));
    const quoteSentColumn = markup.slice(markup.indexOf('Quote Sent'), markup.indexOf('Negotiation'));

    for (const lead of state.leads.slice(0, 6)) {
      expect(newInquiryColumn).toContain(lead.title);
    }
    expect(newInquiryColumn).not.toContain('Quote lead');
    expect(quoteSentColumn).toContain('Quote lead');
  });
});
