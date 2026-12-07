'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { leadItineraryIssue } from '@/lib/itinerary-content';
import {
  Compass,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  BookUser,
  Mail,
  CheckCircle2,
  AlertTriangle,
  Mic,
  RefreshCw,
  FileText,
  Edit3,
  Sparkles,
  Building2,
  Plus,
  X,
  DollarSign,
  Plane,
  Send,
  MessageSquare,
  ShieldCheck,
  Calendar,
  Layers,
  HeartHandshake,
  Clock,
  ExternalLink,
  Check,
  AlertCircle,
  FileCheck,
  Search,
  Trash2,
  Loader2,
} from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';
import { EditableItinerary, type ItineraryEditorState } from './EditableItinerary';
import { readItineraryResponse } from '@/lib/itinerary-response';
import { ItineraryComparison } from './ItineraryComparison';
import { isComparisonRequest } from '@/lib/itinerary-comparison';

function TabNavWithArrows({ children }: { children: React.ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    window.addEventListener('resize', updateScrollState);
    return () => window.removeEventListener('resize', updateScrollState);
  }, [updateScrollState]);

  const scrollTabs = (dir: 'left' | 'right') => {
    scrollRef.current?.scrollBy({ left: dir === 'left' ? -240 : 240, behavior: 'smooth' });
  };

  return (
    <div className="relative bg-zinc-950 border-b border-zinc-800 flex items-center shrink-0">
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollTabs('left')}
          aria-label="Scroll tabs left"
          className="absolute left-1 z-10 p-1.5 rounded-lg bg-zinc-900/95 border border-zinc-700/80 text-zinc-300 hover:text-white hover:bg-zinc-800 shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      )}
      <div
        ref={scrollRef}
        onScroll={updateScrollState}
        className="px-4 sm:px-6 flex items-center gap-1 overflow-x-auto py-2 w-full [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollTabs('right')}
          aria-label="Scroll tabs right"
          className="absolute right-1 z-10 p-1.5 rounded-lg bg-zinc-900/95 border border-zinc-700/80 text-zinc-300 hover:text-white hover:bg-zinc-800 shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function LeadDetailDrawer() {
  const {
    selectedLead,
    setSelectedLead,
    setLeadsList,
    bearerToken,
    authFetch,
    suppliersList,
    setShowSupplierModal,
    leadRevisionNotes,
    setLeadRevisionNotes,
    leadCustomerEmail,
    setLeadCustomerEmail,
    leadSelectedSupplierId,
    setLeadSelectedSupplierId,
    leadRevising,
    handleUpdateLeadStatus,
    handleReviseItinerary,
    fetchData,
  } = useConsole();

  const inFlightDrawerRef = React.useRef<Set<string>>(new Set());
  const runDrawerExclusive = async (key: string, fn: () => Promise<void>) => {
    if (inFlightDrawerRef.current.has(key)) return;
    inFlightDrawerRef.current.add(key);
    try {
      await fn();
    } finally {
      inFlightDrawerRef.current.delete(key);
    }
  };

  // Active Drawer Tab
  const [activeTab, setActiveTab] = useState<'itinerary' | 'comparison' | 'send_itinerary' | 'procurement' | 'pricing' | 'flights' | 'dispatch' | 'lifecycle'>('itinerary');
  const [downloadFormat, setDownloadFormat] = useState('pdf');
  const [comparisonInstructions, setComparisonInstructions] = useState('');
  const [comparisonLeadId, setComparisonLeadId] = useState<string | null>(null);
  const openComparison = () => { if (selectedLead) { setComparisonLeadId(selectedLead.id); setActiveTab('comparison'); } };
  const [editorState, setEditorState] = useState<ItineraryEditorState>({ dirty: false, saving: false });
  const [manualSaveMessage, setManualSaveMessage] = useState('');
  const manualEditInProgress = editorState.dirty || editorState.saving;

  const closeDrawer = () => {
    if (editorState.saving) return;
    if (editorState.dirty && !window.confirm('Discard your unsaved itinerary changes?')) return;
    setEditorState({ dirty: false, saving: false });
    setSelectedLead(null);
  };

  useEffect(() => {
    if (!editorState.dirty) return;
    const protectDraft = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protectDraft);
    return () => window.removeEventListener('beforeunload', protectDraft);
  }, [editorState.dirty]);

  // Send Itinerary (Customer & Supplier) tab state
  const [sendingToCustomer, setSendingToCustomer] = useState(false);
  const [sendingToSupplier, setSendingToSupplier] = useState(false);
  const [sendingToBoth, setSendingToBoth] = useState(false);
  const [sendItineraryMsg, setSendItineraryMsg] = useState('');
  const [sendItineraryError, setSendItineraryError] = useState('');

  // Procurement / Supplier Quotes state (P2-01, P2-02)
  const [supplierQuotes, setSupplierQuotes] = useState<any[]>([]);
  const [comparisonMatrix, setComparisonMatrix] = useState<any>(null);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [showAddQuoteForm, setShowAddQuoteForm] = useState(false);
  const [newQuoteSupplierId, setNewQuoteSupplierId] = useState('');
  const [newQuoteCost, setNewQuoteCost] = useState<string>('');
  const [newQuoteHotelTier, setNewQuoteHotelTier] = useState('');
  const [newQuoteInclusions, setNewQuoteInclusions] = useState('');
  const [newQuoteCancellation, setNewQuoteCancellation] = useState('');

  // CPQ Pricing & Margins state (P2-03, P2-04, P2-07, P2-09)
  const [customerQuotes, setCustomerQuotes] = useState<any[]>([]);
  const [marginType, setMarginType] = useState<'percentage' | 'fixed_dollar'>('percentage');
  const [marginValue, setMarginValue] = useState<string>('');
  const [taxPercentage, setTaxPercentage] = useState<string>('');
  const [floorGuardrailMin, setFloorGuardrailMin] = useState<string>('');
  const [pricingNetCost, setPricingNetCost] = useState<number>(0);
  const [savingQuote, setSavingQuote] = useState(false);

  // Flights state (P2-05)
  const [tripFlights, setTripFlights] = useState<any[]>([]);
  const [gdsSearchResults, setGdsSearchResults] = useState<any[]>([]);
  const [loadingFlights, setLoadingFlights] = useState(false);
  const [showManualFlightForm, setShowManualFlightForm] = useState(false);
  const [manualAirline, setManualAirline] = useState('');
  const [manualFlightNo, setManualFlightNo] = useState('');
  const [manualOrigin, setManualOrigin] = useState('');
  const [manualDest, setManualDest] = useState('');
  const [manualCabin, setManualCabin] = useState('economy');
  const [manualPnr, setManualPnr] = useState('');
  const [manualDepartureDate, setManualDepartureDate] = useState('');
  const [manualArrivalDate, setManualArrivalDate] = useState('');
  const [manualBaggage, setManualBaggage] = useState('');
  const [manualTicketCost, setManualTicketCost] = useState('');
  const [manualFareRules, setManualFareRules] = useState('');
  const [manualPnrSearching, setManualPnrSearching] = useState(false);
  const [savingManualFlight, setSavingManualFlight] = useState(false);
  const [flightActionMsg, setFlightActionMsg] = useState('');

  // Dispatch & Email Automation state (P2-11, P2-12, P2-13, P2-14, P2-15, P2-16)
  const [dispatching, setDispatching] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  const [scheduleFollowUps, setScheduleFollowUps] = useState(true);
  const [dispatchSuccessMsg, setDispatchSuccessMsg] = useState('');
  const [automationLogs, setAutomationLogs] = useState<any[]>([]);

  // Lifecycle state (P2-18, P2-19, P2-20, P2-21, P2-22, P2-23)
  const [confirmingBooking, setConfirmingBooking] = useState(false);
  const [paymentMilestones, setPaymentMilestones] = useState<any[]>([]);
  const [visaChecklist, setVisaChecklist] = useState<any[]>([]);
  const [newVisaDocName, setNewVisaDocName] = useState('');
  const [newVisaDocDesc, setNewVisaDocDesc] = useState('');
  const [addingVisaDoc, setAddingVisaDoc] = useState(false);
  const [lifecycleSuccessMsg, setLifecycleSuccessMsg] = useState('');

  // Per-button loading states for immediate click feedback
  const [savingSupplierQuote, setSavingSupplierQuote] = useState(false);
  const [selectingQuoteId, setSelectingQuoteId] = useState<string | null>(null);
  const [chasingRfp, setChasingRfp] = useState(false);
  const [attachingFlightKey, setAttachingFlightKey] = useState<string | null>(null);
  const [deletingFlightId, setDeletingFlightId] = useState<string | null>(null);
  const [remindingPaymentId, setRemindingPaymentId] = useState<string | null>(null);
  const [togglingVisaId, setTogglingVisaId] = useState<string | null>(null);
  const [sendingPreDepMilestone, setSendingPreDepMilestone] = useState<string | null>(null);
  const [sendingCsat, setSendingCsat] = useState(false);
  const [sendingLoyalty, setSendingLoyalty] = useState(false);

  const computeReturnDateFromDep = (depStr: string, days: string | number): string => {
    const numDays = Number(days);
    if (!depStr || !numDays || numDays < 1) return '';
    const d = new Date(depStr);
    if (isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + Math.max(0, numDays - 1));
    return d.toISOString().split('T')[0];
  };

  // Trip Parameters editing state (no fallback defaults when blank)
  const [editBudget, setEditBudget] = useState<string>('');
  const [editDepartureDate, setEditDepartureDate] = useState<string>(
    selectedLead?.departureDate ? new Date(selectedLead.departureDate).toISOString().split('T')[0] : ''
  );
  const [editReturnDate, setEditReturnDate] = useState<string>(
    selectedLead?.returnDate ? new Date(selectedLead.returnDate).toISOString().split('T')[0] : ''
  );
  const [editDurationDays, setEditDurationDays] = useState<string>(
    selectedLead?.durationDays != null ? String(selectedLead.durationDays) : ''
  );
  const [editDestination, setEditDestination] = useState<string>(selectedLead?.destination || '');
  const [editAdults, setEditAdults] = useState<string>(
    selectedLead?.headcountAdults != null ? String(selectedLead.headcountAdults) : ''
  );
  const [editChildren, setEditChildren] = useState<string>(
    selectedLead?.headcountChildren != null ? String(selectedLead.headcountChildren) : ''
  );
  const [editHotelTier, setEditHotelTier] = useState<string>(selectedLead?.hotelTier || '');
  const [savingParams, setSavingParams] = useState(false);
  const [paramsSuccessMsg, setParamsSuccessMsg] = useState('');

  // Synchronize state when selectedLead changes
  useEffect(() => {
    if (!selectedLead) return;
    const depStr = selectedLead.departureDate
      ? new Date(selectedLead.departureDate).toISOString().split('T')[0]
      : '';
    const dur = selectedLead.durationDays != null ? String(selectedLead.durationDays) : '';
    const retStr = selectedLead.returnDate
      ? new Date(selectedLead.returnDate).toISOString().split('T')[0]
      : depStr && dur
      ? computeReturnDateFromDep(depStr, dur)
      : '';

    setEditBudget(selectedLead.targetBudget ? String(Number(selectedLead.targetBudget)) : '');
    setEditDepartureDate(depStr);
    setEditReturnDate(retStr);
    setEditDurationDays(dur);
    setEditDestination(selectedLead.destination || '');
    setEditAdults(selectedLead.headcountAdults != null ? String(selectedLead.headcountAdults) : '');
    setEditChildren(selectedLead.headcountChildren != null ? String(selectedLead.headcountChildren) : '');
    setEditHotelTier(selectedLead.hotelTier || '');
    setParamsSuccessMsg('');
    setSendItineraryMsg('');
    setSendItineraryError('');
  }, [
    selectedLead?.id,
    selectedLead?.updatedAt,
    selectedLead?.destination,
    selectedLead?.durationDays,
    selectedLead?.departureDate,
    selectedLead?.returnDate,
    selectedLead?.headcountAdults,
    selectedLead?.headcountChildren,
    selectedLead?.hotelTier,
  ]);

  // Reset tab and quote states when switching to a different lead
  useEffect(() => {
    setActiveTab('itinerary');
    setComparisonLeadId(null);
    setComparisonInstructions('');
    setEditorState({ dirty: false, saving: false });
    setManualSaveMessage('');
    setSupplierQuotes(Array.isArray(selectedLead?.supplierQuotations) ? selectedLead.supplierQuotations : []);
    setCustomerQuotes(Array.isArray(selectedLead?.quotations) ? selectedLead.quotations : []);
    setComparisonMatrix(null);
    setPricingNetCost(0);
    setMarginValue('');
    setTaxPercentage('');
    setFloorGuardrailMin('');
    setNewQuoteSupplierId('');
    setNewQuoteCost('');
    setNewQuoteHotelTier('');
    setNewQuoteInclusions('');
    setNewQuoteCancellation('');
    setManualAirline('');
    setManualFlightNo('');
    setManualOrigin('');
    setManualDest('');
    setManualPnr('');
    setManualDepartureDate('');
    setManualArrivalDate('');
    setManualBaggage('');
    setManualTicketCost('');
    setManualFareRules('');
  }, [selectedLead?.id]);

  const handleSaveTripParams = async () => {
    if (!selectedLead || manualEditInProgress) return;
    await runDrawerExclusive(`save-params:${selectedLead.id}`, async () => {
      setSavingParams(true);
      setParamsSuccessMsg('');
      try {
        const payload: Record<string, any> = {
          departureDate: editDepartureDate || null,
          returnDate: editReturnDate || computeReturnDateFromDep(editDepartureDate, editDurationDays) || null,
          durationDays: editDurationDays !== '' ? Number(editDurationDays) : null,
          destination: editDestination.trim(),
          headcountAdults: editAdults !== '' ? Number(editAdults) : null,
          headcountChildren: editChildren !== '' ? Number(editChildren) : null,
          hotelTier: editHotelTier || null,
          currency: 'INR',
          regenerateItinerary: true,
        };
        if (supplierQuotes.length > 0 && editBudget !== '') {
          payload.targetBudget = Number(editBudget);
        }

        const res = await authFetch(`/api/v1/leads/${selectedLead.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
        const data = await readItineraryResponse<{ lead?: typeof selectedLead; error?: string }>(res);
        if (res.ok && data.lead) {
          setSelectedLead((current: any) => current?.id === data.lead.id ? data.lead : current);
          setParamsSuccessMsg('✓ Itinerary regenerated. Dashboard and PDF use the saved programme.');
          if (fetchData) fetchData();
          setTimeout(() => setParamsSuccessMsg(''), 4000);
        } else {
          alert(data.error || 'Failed to update parameters');
        }
      } catch (err: any) {
        alert(err.message || 'Error updating parameters');
      } finally {
        setSavingParams(false);
      }
    });
  };

  // Fetch contextual lead data on drawer open (prioritizing core quote state first, then deferred tab data)
  useEffect(() => {
    if (!selectedLead?.id) return;

    let isMounted = true;
    const leadId = selectedLead.id;

    const fetchLeadSubData = async () => {
      try {
        // Phase 1: Core quote state needed for header badges & pricing gate
        const [qRes, custQRes] = await Promise.all([
          authFetch(`/api/v1/leads/${leadId}/supplier-quotes`),
          authFetch(`/api/v1/leads/${leadId}/customer-quotes`),
        ]);

        if (!isMounted) return;

        if (qRes.ok) {
          const data = await qRes.json();
          const fetchedQuotes = data.quotes || [];
          setSupplierQuotes(fetchedQuotes);
          const selectedOrLatest =
            fetchedQuotes.find((q: any) => q.status === 'selected') || fetchedQuotes[0];
          setPricingNetCost(selectedOrLatest?.totalNetCost ? Number(selectedOrLatest.totalNetCost) : 0);
        }
        if (custQRes.ok) {
          const data = await custQRes.json();
          const fetchedCustQuotes = data.quotations || [];
          setCustomerQuotes(fetchedCustQuotes);
          if (fetchedCustQuotes[0]?.finalSellingPrice != null) {
            setEditBudget(String(Number(fetchedCustQuotes[0].finalSellingPrice)));
          }
        }

        // Phase 2: Secondary tab data fetched non-blockingly in the background
        const [matrixRes, flightsRes, autoRes, payRes, visaRes] = await Promise.all([
          authFetch(`/api/v1/leads/${leadId}/supplier-quotes/compare`),
          authFetch(`/api/v1/leads/${leadId}/flights`),
          authFetch(`/api/v1/leads/${leadId}/automations`),
          authFetch(`/api/v1/leads/${leadId}/payments`),
          authFetch(`/api/v1/leads/${leadId}/visa`),
        ]);

        if (!isMounted) return;

        if (matrixRes.ok) {
          const data = await matrixRes.json();
          setComparisonMatrix(data.matrix || null);
        }
        if (flightsRes.ok) {
          const data = await flightsRes.json();
          setTripFlights(data.flights || []);
        }
        if (autoRes.ok) {
          const data = await autoRes.json();
          setAutomationLogs(data.automations || []);
        }
        if (payRes.ok) {
          const data = await payRes.json();
          setPaymentMilestones(data.milestones || []);
        }
        if (visaRes.ok) {
          const data = await visaRes.json();
          setVisaChecklist(data.checklist || []);
        }
      } catch (err) {
        console.warn('Error loading lead sub-data:', err);
      }
    };

    fetchLeadSubData();

    return () => {
      isMounted = false;
    };
  }, [selectedLead?.id]);

  if (!selectedLead) return null;

  // Real-time Pricing Calculations (P2-04)
  const numericMarginValue = marginValue !== '' ? Number(marginValue) : 0;
  const numericTaxPercentage = taxPercentage !== '' ? Number(taxPercentage) : 0;
  const numericFloorGuardrail = floorGuardrailMin !== '' ? Number(floorGuardrailMin) : 0;
  const calcMarginAmount = marginType === 'percentage'
    ? (pricingNetCost * numericMarginValue) / 100
    : numericMarginValue;
  const calcSubtotal = pricingNetCost + calcMarginAmount;
  const calcTaxAmount = (calcSubtotal * numericTaxPercentage) / 100;
  const calcFinalPrice = calcSubtotal + calcTaxAmount;
  const effectiveMarginPercent = pricingNetCost > 0 ? (calcMarginAmount / pricingNetCost) * 100 : 0;
  const isFloorApproved = effectiveMarginPercent >= numericFloorGuardrail;

  // Handler: Add Inbound Supplier Quotation (P2-01)
  const handleAddSupplierQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuoteSupplierId) {
      alert('Please select a supplier');
      return;
    }
    const parsedNetCost = Number(newQuoteCost);
    if (!parsedNetCost || parsedNetCost <= 0) {
      alert('Please enter a valid Total Net Cost from the supplier');
      return;
    }

    await runDrawerExclusive(`add-supplier-quote:${selectedLead.id}`, async () => {
      setSavingSupplierQuote(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/supplier-quotes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            supplierId: newQuoteSupplierId,
            totalNetCost: parsedNetCost,
            hotelTier: newQuoteHotelTier || undefined,
            cancellationPolicy: newQuoteCancellation.trim() || undefined,
            inclusions: newQuoteInclusions.trim()
              ? newQuoteInclusions.split(',').map((s) => s.trim()).filter(Boolean)
              : [],
            lineItems: [],
          }),
        });

        if (res.ok) {
          setShowAddQuoteForm(false);
          setNewQuoteCost('');
          const data = await res.json();
          const updatedSupplierQuotes = [
            data.quote,
            ...supplierQuotes.filter((q) => q.id !== data.quote.id),
          ];
          setSupplierQuotes(updatedSupplierQuotes);
          setPricingNetCost(parsedNetCost);
          setSelectedLead((prev: any) => (prev ? { ...prev, supplierQuotations: updatedSupplierQuotes } : prev));
          // Refresh comparison matrix and global leads list
          const matrixRes = await authFetch(`/api/v1/leads/${selectedLead.id}/supplier-quotes/compare`);
          if (matrixRes.ok) {
            const mData = await matrixRes.json();
            setComparisonMatrix(mData.matrix || null);
          }
          if (fetchData) fetchData();
          alert('Supplier quotation recorded! You can now click "Generate Quote" in the Pricing & Margins tab.');
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to record supplier quotation');
        }
      } catch (err: any) {
        alert(err.message || 'Error recording quotation');
      } finally {
        setSavingSupplierQuote(false);
      }
    });
  };

  // Handler: Send Revised / New Itinerary PDF to Customer via Email
  const handleSendItineraryToCustomer = async () => {
    if (!selectedLead || manualEditInProgress) return;
    if (!leadCustomerEmail || !leadCustomerEmail.includes('@')) {
      setSendItineraryError('Please enter a valid customer email address.');
      return;
    }
    await runDrawerExclusive(`send-itinerary-cust:${selectedLead.id}`, async () => {
      setSendingToCustomer(true);
      setSendItineraryMsg('');
      setSendItineraryError('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            target: 'customer',
            customerEmail: leadCustomerEmail,
          }),
        });
        const data = await res.json();
        if (res.ok) {
          if (data.lead) {
            setSelectedLead((prev: any) => ({ ...prev, ...data.lead }));
          }
          setSendItineraryMsg(data.message || `Revised/new Itinerary PDF attached and sent to customer (${leadCustomerEmail}) via email.`);
          if (fetchData) fetchData();
        } else {
          setSendItineraryError(data.error || 'Failed to send itinerary email to customer.');
        }
      } catch (err: any) {
        setSendItineraryError(err.message || 'Error sending itinerary email to customer.');
      } finally {
        setSendingToCustomer(false);
      }
    });
  };

  // Handler: Send Itinerary PDF to Supplier via Email to Request Quote
  const handleSendItineraryToSupplier = async () => {
    if (!selectedLead || manualEditInProgress) return;
    if (!leadSelectedSupplierId) {
      setSendItineraryError('Please select a partner supplier first.');
      return;
    }
    await runDrawerExclusive(`send-itinerary-supp:${selectedLead.id}`, async () => {
      setSendingToSupplier(true);
      setSendItineraryMsg('');
      setSendItineraryError('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            target: 'supplier',
            supplierId: leadSelectedSupplierId,
          }),
        });
        const data = await res.json();
        if (res.ok) {
          if (data.lead) {
            setSelectedLead((prev: any) => ({ ...prev, ...data.lead }));
          }
          setSendItineraryMsg(data.message || `Itinerary PDF attached and sent via email to supplier to get quote.`);
          if (fetchData) fetchData();
        } else {
          setSendItineraryError(data.error || 'Failed to send itinerary email to supplier.');
        }
      } catch (err: any) {
        setSendItineraryError(err.message || 'Error sending itinerary email to supplier.');
      } finally {
        setSendingToSupplier(false);
      }
    });
  };

  // Handler: Send Itinerary PDF to Both Customer & Supplier via Email
  const handleSendItineraryToBoth = async () => {
    if (!selectedLead || manualEditInProgress) return;
    if (!leadCustomerEmail || !leadCustomerEmail.includes('@')) {
      setSendItineraryError('Please enter a valid customer email address.');
      return;
    }
    if (!leadSelectedSupplierId) {
      setSendItineraryError('Please select a partner supplier to request a quote.');
      return;
    }
    await runDrawerExclusive(`send-itinerary-both:${selectedLead.id}`, async () => {
      setSendingToBoth(true);
      setSendItineraryMsg('');
      setSendItineraryError('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            target: 'both',
            customerEmail: leadCustomerEmail,
            supplierId: leadSelectedSupplierId,
          }),
        });
        const data = await res.json();
        if (res.ok) {
          if (data.lead) {
            setSelectedLead((prev: any) => ({ ...prev, ...data.lead }));
          }
          setSendItineraryMsg(data.message || `Itinerary PDF dispatched to both customer (${leadCustomerEmail}) and supplier via email.`);
          if (fetchData) fetchData();
        } else {
          setSendItineraryError(data.error || 'Failed to dispatch itinerary emails.');
        }
      } catch (err: any) {
        setSendItineraryError(err.message || 'Error dispatching itinerary emails.');
      } finally {
        setSendingToBoth(false);
      }
    });
  };

  // Handler: Select Winning Supplier Quote (P2-02)
  const handleSelectWinningQuote = async (quoteId: string) => {
    await runDrawerExclusive(`select-winning-quote:${quoteId}`, async () => {
      setSelectingQuoteId(quoteId);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/supplier-quotes/${quoteId}/select`, {
          method: 'POST',
        });
        if (res.ok) {
          const data = await res.json();
          setPricingNetCost(Number(data.quote.totalNetCost));
          const updatedSupplierQuotes = supplierQuotes.map((q) =>
            q.id === quoteId ? { ...q, status: 'selected' } : { ...q, status: 'rejected' }
          );
          setSupplierQuotes(updatedSupplierQuotes);
          setComparisonMatrix((prev: any) =>
            prev?.quotes
              ? {
                  ...prev,
                  quotes: prev.quotes.map((q: any) => ({
                    ...q,
                    isSelected: q.id === quoteId,
                  })),
                }
              : prev
          );
          setSelectedLead((prev: any) => (prev ? { ...prev, supplierQuotations: updatedSupplierQuotes } : prev));
          if (fetchData) fetchData();
          alert(`Supplier quotation selected as winning quote!`);
        }
      } catch (err: any) {
        alert(err.message || 'Error selecting quote');
      } finally {
        setSelectingQuoteId(null);
      }
    });
  };

  // Handler: Save Customer Quotation Version (P2-03, P2-04, P2-07, P2-09)
  const handleSaveCustomerQuote = async () => {
    await runDrawerExclusive(`save-cust-quote:${selectedLead.id}`, async () => {
      setSavingQuote(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/customer-quotes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            supplierNetTotal: pricingNetCost,
            marginType,
            marginValue: numericMarginValue,
            taxPercentage: numericTaxPercentage,
            floorGuardrailMin: numericFloorGuardrail,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const updatedCustQuotes = [
            data.quotation,
            ...customerQuotes.filter((q) => q.id !== data.quotation.id),
          ];
          setCustomerQuotes(updatedCustQuotes);
          if (data.quotation?.finalSellingPrice != null) {
            setEditBudget(String(Number(data.quotation.finalSellingPrice)));
          }
          setSelectedLead((prev: any) =>
            prev
              ? {
                  ...prev,
                  quotations: updatedCustQuotes,
                  targetBudget: data.quotation?.finalSellingPrice ?? prev.targetBudget,
                }
              : prev
          );
          if (fetchData) fetchData();
          alert(`Customer quotation v${data.quotation.version} calculated and saved!`);
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to save customer quotation');
        }
      } catch (err: any) {
        alert(err.message || 'Error communicating with pricing engine');
      } finally {
        setSavingQuote(false);
      }
    });
  };

  // Handler: GDS Live Flight Search (P2-05)
  const handleSearchGdsFlights = async () => {
    await runDrawerExclusive(`search-gds:${selectedLead.id}`, async () => {
      setLoadingFlights(true);
      try {
        const destCode = selectedLead.destination.toLowerCase().includes('dubai') ? 'DXB' :
                         selectedLead.destination.toLowerCase().includes('paris') ? 'CDG' :
                         selectedLead.destination.toLowerCase().includes('tokyo') ? 'HND' : 'DXB';
        const res = await authFetch(`/api/v1/flights/search?origin=JFK&destination=${destCode}&cabinClass=business`);
        if (res.ok) {
          const data = await res.json();
          setGdsSearchResults(data.flights || []);
        }
      } catch (err) {
        console.warn('Flight search error:', err);
      } finally {
        setLoadingFlights(false);
      }
    });
  };

  // Handler: Attach Flight to Trip File (P2-05)
  const handleAttachFlight = async (flightData: any) => {
    const flightKey = `${flightData.airline}-${flightData.flightNumber}`;
    await runDrawerExclusive(`attach-flight:${flightKey}`, async () => {
      setAttachingFlightKey(flightKey);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/flights`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(flightData),
        });

        if (res.ok) {
          const data = await res.json();
          setTripFlights((prev) => [
            data.flight,
            ...prev.filter((f) => f.id !== data.flight.id),
          ]);
          setFlightActionMsg(`Flight ${flightData.flightNumber} attached to trip!`);
        }
      } catch (err: any) {
        alert(err.message || 'Error attaching flight');
      } finally {
        setAttachingFlightKey(null);
      }
    });
  };

  // Handler: Lookup GDS PNR Reservation (P2-05)
  const handleLookupPnr = async (pnrOverride?: string) => {
    const codeToSearch = (pnrOverride || manualPnr || '').trim();
    if (!codeToSearch) {
      alert('Please enter a PNR code to look up (e.g. EMR882, QR702, BA178, SQ25, AI102)');
      return;
    }
    await runDrawerExclusive(`lookup-pnr:${codeToSearch}`, async () => {
      setManualPnrSearching(true);
      setFlightActionMsg('');
      try {
        const res = await authFetch(`/api/v1/flights/pnr-lookup?pnr=${encodeURIComponent(codeToSearch)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.flight) {
            setManualPnr(data.flight.pnr || codeToSearch);
            setManualAirline(data.flight.airline || manualAirline);
            setManualFlightNo(data.flight.flightNumber || manualFlightNo);
            setManualOrigin(data.flight.origin || manualOrigin);
            setManualDest(data.flight.destination || manualDest);
            setManualCabin(data.flight.cabinClass || manualCabin);
            setManualBaggage(data.flight.baggageAllowance || manualBaggage);
            setManualTicketCost(data.flight.ticketCost !== undefined ? String(data.flight.ticketCost) : manualTicketCost);
            setManualFareRules(data.flight.fareRules || manualFareRules);
            if (data.flight.departureTime) {
              setManualDepartureDate(new Date(data.flight.departureTime).toISOString().slice(0, 16));
            }
            if (data.flight.arrivalTime) {
              setManualArrivalDate(new Date(data.flight.arrivalTime).toISOString().slice(0, 16));
            }
            setFlightActionMsg(`Verified PNR: ${data.flight.pnr} with ${data.flight.airline} (${data.flight.status}). Flight schedule prefilled!`);
          }
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to lookup PNR');
        }
      } catch (err: any) {
        alert(err.message || 'Error looking up PNR');
      } finally {
        setManualPnrSearching(false);
      }
    });
  };

  // Handler: Save / Attach Manual PNR Flight (P2-05)
  const handleSaveManualFlight = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!manualFlightNo.trim() || !manualAirline.trim() || !manualOrigin.trim() || !manualDest.trim() || !manualDepartureDate || !manualArrivalDate) {
      alert('Please fill in Airline, Flight Number, Origin, Destination, Departure Schedule, and Arrival Schedule.');
      return;
    }
    if (new Date(manualDepartureDate).getTime() < Date.now()) {
      alert('Departure Schedule cannot be in the past.');
      return;
    }
    if (new Date(manualArrivalDate).getTime() <= new Date(manualDepartureDate).getTime()) {
      alert('Arrival Schedule must be after Departure Schedule.');
      return;
    }
    await runDrawerExclusive(`save-manual-flight:${selectedLead.id}`, async () => {
      setSavingManualFlight(true);
      setFlightActionMsg('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/flights`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            pnr: manualPnr.trim().toUpperCase() || undefined,
            airline: manualAirline.trim(),
            flightNumber: manualFlightNo.trim(),
            origin: manualOrigin.trim().toUpperCase(),
            destination: manualDest.trim().toUpperCase(),
            departureTime: new Date(manualDepartureDate).toISOString(),
            arrivalTime: new Date(manualArrivalDate).toISOString(),
            cabinClass: manualCabin,
            baggageAllowance: manualBaggage.trim() || undefined,
            ticketCost: manualTicketCost ? Number(manualTicketCost) : null,
            fareRules: manualFareRules.trim() || undefined,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          setTripFlights((prev) => [
            data.flight,
            ...prev.filter((f) => f.id !== data.flight.id),
          ]);
          setShowManualFlightForm(false);
          setFlightActionMsg(`Flight ${data.flight.flightNumber} (PNR: ${data.flight.pnr}) attached to trip successfully!`);
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to attach manual flight');
        }
      } catch (err: any) {
        alert(err.message || 'Error saving manual flight');
      } finally {
        setSavingManualFlight(false);
      }
    });
  };

  // Handler: Delete / Detach Flight from Trip
  const handleDeleteFlight = async (flightId: string) => {
    if (!confirm('Remove this flight schedule from the trip file?')) return;
    await runDrawerExclusive(`delete-flight:${flightId}`, async () => {
      setDeletingFlightId(flightId);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/flights?flightId=${flightId}`, {
          method: 'DELETE',
        });
        if (res.ok) {
          setTripFlights((prev) => prev.filter((f) => f.id !== flightId));
          setFlightActionMsg('Flight schedule removed from trip.');
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to remove flight');
        }
      } catch (err: any) {
        alert(err.message || 'Error removing flight');
      } finally {
        setDeletingFlightId(null);
      }
    });
  };

  // Handler: Email Quotation Dispatch (P2-12, P2-13, P2-14, P2-15)
  const handleDispatchQuotation = async () => {
    if (manualEditInProgress) return;
    await runDrawerExclusive(`dispatch-quote:${selectedLead.id}`, async () => {
      setDispatching(true);
      setDispatchSuccessMsg('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/send-quotation`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            sendEmail,
            scheduleAutomatedFollowUps: scheduleFollowUps,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          setDispatchSuccessMsg(`Quotation dispatched successfully via Email with ${data.results?.automatedFollowUpsScheduled || 3} automated follow-ups scheduled!`);
          fetchData();
        } else {
          const err = await res.json();
          alert(err.error || 'Failed to dispatch quotation');
        }
      } catch (err: any) {
        alert(err.message || 'Error dispatching quotation');
      } finally {
        setDispatching(false);
      }
    });
  };

  // Handler: Supplier RFP Chasing (P2-16)
  const handleChaseRfp = async () => {
    await runDrawerExclusive(`chase-rfp:${selectedLead.id}`, async () => {
      setChasingRfp(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/supplier-rfp-chase`, {
          method: 'POST',
        });
        if (res.ok) {
          alert('Automated SLA warning RFP reminders dispatched to partner suppliers!');
        }
      } catch (err: any) {
        alert(err.message || 'Error chasing RFPs');
      } finally {
        setChasingRfp(false);
      }
    });
  };

  // Handler: Confirm Booking & Handover (P2-18)
  const handleConfirmBooking = async () => {
    await runDrawerExclusive(`confirm-booking:${selectedLead.id}`, async () => {
      setConfirmingBooking(true);
      setLifecycleSuccessMsg('');
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/confirm-booking`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            specialInstructions: 'VIP Concierge fulfillment requested with meet & greet',
          }),
        });

        if (res.ok) {
          const data = await res.json();
          setLifecycleSuccessMsg(`Booking confirmed (${data.bookingReference})! Handed over to fulfillment desk and voucher PDF generated.`);
          fetchData();
        }
      } catch (err: any) {
        alert(err.message || 'Error confirming booking');
      } finally {
        setConfirmingBooking(false);
      }
    });
  };

  // Handler: Send Payment Reminder (P2-19)
  const handleSendPaymentReminder = async (paymentId: string) => {
    await runDrawerExclusive(`remind-payment:${paymentId}`, async () => {
      setRemindingPaymentId(paymentId);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/payments/${paymentId}/remind`, {
          method: 'POST',
        });
        if (res.ok) {
          alert('Automated Email payment reminder dispatched with secure checkout link!');
        }
      } catch (err: any) {
        alert(err.message || 'Error sending payment reminder');
      } finally {
        setRemindingPaymentId(null);
      }
    });
  };

  // Handler: Toggle Visa Document Status (P2-20)
  const handleToggleVisaStatus = async (requirementId: string, currentStatus: string) => {
    const nextStatus = currentStatus === 'verified' ? 'pending' : currentStatus === 'pending' ? 'submitted' : 'verified';
    await runDrawerExclusive(`toggle-visa:${requirementId}`, async () => {
      setTogglingVisaId(requirementId);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/visa`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ requirementId, status: nextStatus }),
        });
        if (res.ok) {
          setVisaChecklist((prev) =>
            prev.map((d) => (d.id === requirementId ? { ...d, status: nextStatus } : d))
          );
        }
      } catch (err: any) {
        alert(err.message || 'Error updating visa document');
      } finally {
        setTogglingVisaId(null);
      }
    });
  };

  // Handler: Add Custom Visa Requirement Document (P2-20)
  const handleAddVisaDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVisaDocName.trim()) return;
    await runDrawerExclusive(`add-visa:${selectedLead.id}`, async () => {
      setAddingVisaDoc(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/visa`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            documentName: newVisaDocName.trim(),
            description: newVisaDocDesc.trim() || undefined,
            mandatory: true,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.requirement) {
            setVisaChecklist((prev) => [...prev, data.requirement]);
          }
          setNewVisaDocName('');
          setNewVisaDocDesc('');
        }
      } catch (err: any) {
        alert(err.message || 'Error adding visa document');
      } finally {
        setAddingVisaDoc(false);
      }
    });
  };

  // Handler: Pre-Departure Briefing (P2-21)
  const handleSendPreDeparture = async (milestone: string) => {
    await runDrawerExclusive(`pre-dep:${selectedLead.id}:${milestone}`, async () => {
      setSendingPreDepMilestone(milestone);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/pre-departure`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ milestone }),
        });
        if (res.ok) {
          alert(`Pre-departure ${milestone} briefing package dispatched to customer via Email!`);
        }
      } catch (err: any) {
        alert(err.message || 'Error dispatching briefing');
      } finally {
        setSendingPreDepMilestone(null);
      }
    });
  };

  // Handler: Post-Trip CSAT
  const handleSendCsat = async () => {
    await runDrawerExclusive(`csat:${selectedLead.id}`, async () => {
      setSendingCsat(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/csat`, {
          method: 'POST',
        });
        if (res.ok) {
          alert('Post-trip CSAT & NPS survey invitation dispatched via Email!');
        }
      } catch (err: any) {
        alert(err.message || 'Error dispatching survey');
      } finally {
        setSendingCsat(false);
      }
    });
  };

  // Handler: Loyalty Marketing (P2-23)
  const handleSendLoyalty = async () => {
    await runDrawerExclusive(`loyalty:${selectedLead.id}`, async () => {
      setSendingLoyalty(true);
      try {
        const res = await authFetch(`/api/v1/leads/${selectedLead.id}/loyalty-trigger`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ campaignType: 'anniversary', promotionalDiscount: 500 }),
        });
        if (res.ok) {
          alert('$500 VIP Member Anniversary reward dispatched to customer via Email!');
        }
      } catch (err: any) {
        alert(err.message || 'Error dispatching loyalty reward');
      } finally {
        setSendingLoyalty(false);
      }
    });
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-6xl max-h-[96vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3 border-b border-zinc-800 bg-zinc-900/90 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20 shrink-0">
              <Compass className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 min-w-0">
                <h3 title={selectedLead.title} className="text-base font-bold text-white tracking-tight truncate">{selectedLead.title}</h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-semibold uppercase shrink-0">
                  {selectedLead.stage || 'new_inquiry'}
                </span>
              </div>
              <div className="text-xs text-indigo-400 flex items-center gap-2 mt-0.5 flex-wrap">
                <span>{selectedLead.destination || 'Unspecified'}</span>
                <span className="text-zinc-600">•</span>
                <span className="text-zinc-400 font-mono text-[11px]">#{selectedLead.id.slice(0, 8)}</span>
                <span className="text-zinc-600">•</span>
                <span className="text-zinc-300 font-mono text-[11px]">
                  {selectedLead.durationDays || 5} Days • {selectedLead.headcountAdults || 1} Adults
                  {selectedLead.headcountChildren > 0 ? `, ${selectedLead.headcountChildren} Children` : ''}
                </span>
                {supplierQuotes.length > 0 && (
                  <>
                    <span className="text-zinc-600">•</span>
                    <span className="text-emerald-400 font-mono font-semibold">
                      {customerQuotes.length > 0 && customerQuotes[0]?.finalSellingPrice != null
                        ? `Quote: ₹${Number(customerQuotes[0].finalSellingPrice).toLocaleString('en-IN')}`
                        : `Supplier Net: ₹${Number(
                            (supplierQuotes.find((q: any) => q.status === 'selected') || supplierQuotes[0])?.totalNetCost || 0
                          ).toLocaleString('en-IN')}`}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* PDF Downloads & Close */}
          <div className="flex items-center gap-2 flex-wrap self-end md:self-auto shrink-0">
            <label className="text-xs text-zinc-400">Download format<select aria-label="Itinerary download format" value={downloadFormat} onChange={e => setDownloadFormat(e.target.value)} className="ml-2 rounded border border-zinc-700 bg-zinc-900 p-1"><option value="pdf">PDF</option><option value="docx">Word (.docx)</option></select></label>
            <a
              href={leadItineraryIssue(selectedLead) || savingParams || manualEditInProgress ? undefined : downloadFormat === 'docx' ? `/api/v1/leads/${selectedLead.id}/export?format=docx&token=${bearerToken}` : `/api/v1/leads/${selectedLead.id}/pdf?token=${bearerToken}`}
              aria-disabled={!!leadItineraryIssue(selectedLead) || savingParams || manualEditInProgress}
              target="_blank"
              rel="noreferrer"
              className="text-xs bg-red-950/60 hover:bg-red-900/80 text-red-200 px-3 py-1.5 rounded-lg border border-red-700/60 flex items-center gap-1.5 transition font-semibold shadow-sm shadow-red-900/20"
              title="Download Executive Itinerary Proposal PDF (without Sample Quotation)"
            >
              <Download className="w-3.5 h-3.5 text-red-400" />
              <span>{downloadFormat === 'docx' ? 'Download Word itinerary' : 'Itinerary Proposal PDF'}</span>
            </a>
            {supplierQuotes.length > 0 && customerQuotes.length > 0 && (
              <a
                href={manualEditInProgress ? undefined : `/api/v1/leads/${selectedLead.id}/quotation-pdf?token=${bearerToken}`}
                aria-disabled={manualEditInProgress}
                target="_blank"
                rel="noreferrer"
                className="text-xs bg-indigo-950/70 hover:bg-indigo-900/90 text-indigo-200 px-3 py-1.5 rounded-lg border border-indigo-600/60 flex items-center gap-1.5 transition font-semibold shadow-sm shadow-indigo-900/20"
                title="Download Branded Customer Quotation Document"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                <span>Quote PDF</span>
              </a>
            )}
            <button
              type="button"
              onClick={closeDrawer}
              disabled={editorState.saving}
              aria-label="Close lead details"
              className="text-zinc-400 hover:text-white p-1.5 rounded-lg hover:bg-zinc-800 text-lg leading-none transition ml-1"
            >
              ✕
            </button>
          </div>
        </div>

        {manualEditInProgress && <div role="status" className="px-4 sm:px-6 py-2 text-xs text-amber-200 bg-amber-950/30 border-b border-amber-800/40">{editorState.saving ? 'Saving itinerary…' : <>You have unsaved itinerary changes. <button type="button" onClick={() => setActiveTab('itinerary')} className="underline font-semibold">Return to itinerary</button> to save or cancel before sharing or revising with AI.</>}</div>}
        {manualSaveMessage && <p role="status" className="px-4 sm:px-6 py-2 text-xs text-emerald-300 bg-emerald-950/30">{manualSaveMessage}</p>}

        {/* Tab Navigation */}
        <TabNavWithArrows>
          <button type="button" onClick={openComparison} className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${activeTab === 'comparison' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'}`}><Layers className="inline w-3.5 h-3.5 mr-1" />Compare itineraries</button>
          <button
            type="button"
            onClick={() => setActiveTab('itinerary')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'itinerary'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Itinerary & Revisions{editorState.dirty ? ' • Unsaved' : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('send_itinerary')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'send_itinerary'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Send Itinerary & Request Quote</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('procurement')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'procurement'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Supplier Quotes & Matrix</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pricing')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'pricing'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <DollarSign className="w-3.5 h-3.5" />
            <span>Pricing & Margins</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('flights')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'flights'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Plane className="w-3.5 h-3.5" />
            <span>Flights & Operations</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dispatch')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'dispatch'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Dispatch & Drips</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('lifecycle')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
              activeTab === 'lifecycle'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <HeartHandshake className="w-3.5 h-3.5" />
            <span>Lifecycle & Fulfillment</span>
          </button>
        </TabNavWithArrows>

        {/* Tab Contents */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {comparisonLeadId === selectedLead.id && <div hidden={activeTab !== 'comparison'}><ItineraryComparison key={selectedLead.id} lead={selectedLead} initialInstructions={comparisonInstructions} disabled={manualEditInProgress || savingParams || leadRevising} onMainChanged={lead => { setSelectedLead((previous: any) => previous?.id === lead.id ? { ...previous, ...lead } : previous); setLeadsList((previous: any[]) => previous.map(item => item.id === lead.id ? { ...item, ...lead } : item)); fetchData(); }} /></div>}
          {/* TAB 1: ITINERARY & AI REVISION (kept mounted when hidden so inline drafts are never lost across tab switches) */}
          <div hidden={activeTab !== 'itinerary'}>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Contact Details, Audio & Speech Transcript */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <BookUser className="w-3.5 h-3.5 text-emerald-400" />
                      Client Details
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">
                      Party: {selectedLead.headcountAdults || 1} Adults
                      {selectedLead.headcountChildren > 0 ? `, ${selectedLead.headcountChildren} Children` : ''}
                      {selectedLead.headcountInfants > 0 ? `, ${selectedLead.headcountInfants} Infants` : ''}
                    </span>
                  </div>
                  <div className="text-xs space-y-1">
                    <div className="font-semibold text-zinc-200">
                      {(selectedLead.contact?.name && selectedLead.contact.name !== 'Valued Client'
                        ? selectedLead.contact.name
                        : selectedLead.metadata?.customerName && selectedLead.metadata.customerName !== 'Valued Client'
                        ? selectedLead.metadata.customerName
                        : (selectedLead.customerEmail || selectedLead.contact?.email)
                        ? String(selectedLead.customerEmail || selectedLead.contact?.email)
                            .split('@')[0]
                            .replace(/[._-]+/g, ' ')
                            .replace(/\b\w/g, (c) => c.toUpperCase())
                        : 'Customer')}
                    </div>
                    <div className="text-zinc-400 font-mono text-[11px]">
                      {selectedLead.contact?.phone ||
                        selectedLead.metadata?.customerPhone ||
                        (selectedLead.call
                          ? selectedLead.call.direction === 'outbound'
                            ? selectedLead.call.to
                            : selectedLead.call.from
                          : '—')}
                    </div>
                    <div className="text-zinc-400 text-[11px]">
                      {selectedLead.customerEmail || selectedLead.contact?.email || '—'}
                    </div>
                  </div>
                </div>

                {/* Trip Parameters Editor */}
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                      {supplierQuotes.length > 0 ? 'Trip & Quotation Parameters' : 'Trip Parameters'}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400 bg-zinc-800/80 px-2 py-0.5 rounded">
                      Syncs with Proposal PDF
                    </span>
                  </div>

                  {paramsSuccessMsg && (
                    <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{paramsSuccessMsg}</span>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {/* Quotation Amount — only displayed after supplier quote is received */}
                    {supplierQuotes.length > 0 && (
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Quotation Amount (₹ INR)
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 font-bold text-xs">
                            ₹
                          </span>
                          <input
                            type="number"
                            value={editBudget}
                            onChange={(e) => setEditBudget(e.target.value)}
                            placeholder="Enter quoted amount"
                            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-7 pr-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    )}

                    {/* Stay Dates */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Stay Departure
                        </label>
                        <input
                          type="date"
                          value={editDepartureDate}
                          onChange={(e) => {
                            const nextDep = e.target.value;
                            setEditDepartureDate(nextDep);
                            const durNum = Number(editDurationDays);
                            if (nextDep && durNum >= 1) {
                              setEditReturnDate(computeReturnDateFromDep(nextDep, durNum));
                            }
                          }}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Stay Return
                        </label>
                        <input
                          type="date"
                          value={editReturnDate}
                          onChange={(e) => {
                            const nextRet = e.target.value;
                            setEditReturnDate(nextRet);
                            if (editDepartureDate && nextRet) {
                              const diffDays =
                                Math.round(
                                  (new Date(nextRet).getTime() - new Date(editDepartureDate).getTime()) / 86400000
                                ) + 1;
                              if (diffDays >= 1 && diffDays <= 60) {
                                setEditDurationDays(String(diffDays));
                              }
                            }
                          }}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Duration & Destination */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Duration (Days)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={editDurationDays}
                          placeholder="—"
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditDurationDays(val);
                            const nextDur = parseInt(val, 10);
                            if (editDepartureDate && !isNaN(nextDur) && nextDur >= 1) {
                              setEditReturnDate(computeReturnDateFromDep(editDepartureDate, nextDur));
                            }
                          }}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Destination
                        </label>
                        <input
                          type="text"
                          value={editDestination}
                          onChange={(e) => setEditDestination(e.target.value)}
                          placeholder="Destination"
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Travellers (Adults & Children) */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Adults
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={editAdults}
                          placeholder="—"
                          onChange={(e) => setEditAdults(e.target.value)}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Children
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={editChildren}
                          placeholder="—"
                          onChange={(e) => setEditChildren(e.target.value)}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                        />
                      </div>
                    </div>

                    {/* Hotel Tier */}
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                        Hotel Category / Tier
                      </label>
                      <select
                        value={editHotelTier}
                        onChange={(e) => setEditHotelTier(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                      >
                        <option value="">-- Select Hotel Tier --</option>
                        <option value="standard_3star">3-star Standard Hotel</option>
                        <option value="luxury_5star">5-star Luxury Hotel</option>
                        <option value="boutique_4star">4-star Boutique Hotel</option>
                        <option value="chalet_villa">Private Villa & Chalet</option>
                      </select>
                    </div>

                    {/* Save Button */}
                    <button
                      type="button"
                      onClick={handleSaveTripParams}
                      disabled={savingParams || leadRevising || manualEditInProgress}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 px-3 rounded-lg text-xs flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer shadow-md shadow-emerald-600/20"
                    >
                      {savingParams ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      <span>{savingParams ? 'Generating Itinerary...' : 'Save Parameters & Generate Itinerary'}</span>
                    </button>
                  </div>
                </div>

                {/* Call Audio Recording */}
                {selectedLead.call?.recordings && selectedLead.call.recordings.length > 0 && (
                  <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Mic className="w-3.5 h-3.5 text-emerald-400" />
                        Source Call Audio
                      </span>
                      {(selectedLead.call.startedAt || selectedLead.call.createdAt) && (
                        <span className="text-[10px] text-zinc-400 font-mono flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5 text-indigo-400" />
                          {new Date(selectedLead.call.startedAt || selectedLead.call.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })}
                        </span>
                      )}
                    </div>
                    <audio
                      controls
                      className="w-full h-8 rounded bg-zinc-900"
                      src={`/api/v1/recordings/${selectedLead.call.recordings[0].id}/stream`}
                    />
                  </div>
                )}

                {/* Call Speech Transcript */}
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-indigo-400" />
                      Verbatim Call Transcript
                    </span>
                    {(selectedLead.call?.transcriptions?.[0]?.createdAt || selectedLead.call?.startedAt || selectedLead.call?.createdAt) && (
                      <span className="text-[10px] text-zinc-400 font-mono flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5 text-indigo-400" />
                        {new Date(
                          selectedLead.call.transcriptions?.[0]?.createdAt ||
                          selectedLead.call.startedAt ||
                          selectedLead.call.createdAt
                        ).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>
                    )}
                  </div>
                  <div className="bg-zinc-900 p-3 rounded-lg border border-zinc-800 text-xs font-mono text-zinc-300 max-h-48 overflow-y-auto whitespace-pre-line leading-relaxed">
                    {selectedLead.call?.transcriptions?.[0]?.text || '(No transcript available)'}
                  </div>
                </div>
              </div>

              {/* Right Column: Visual Itinerary & AI Revision */}
              <div className="lg:col-span-7 space-y-5">
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800">
                  {selectedLead.metadata?.itineraryNeedsRegeneration && (
                    <div role="alert" className="mb-3 rounded-lg border border-amber-500/40 p-3 text-xs text-amber-200">
                      Trip parameters have changed. Save parameters and regenerate before sending or downloading.
                    </div>
                  )}
                  <EditableItinerary
                    key={selectedLead.id}
                    lead={selectedLead}
                    disabled={savingParams || leadRevising}
                    onStateChange={setEditorState}
                    onSaved={(lead) => {
                      setSelectedLead((current: any) => current?.id === lead.id ? { ...current, ...lead } : current);
                      setLeadsList((current: any[]) => current.map(item => item.id === lead.id ? { ...item, ...lead } : item));
                      setEditorState({ dirty: false, saving: false });
                      setManualSaveMessage('Itinerary saved. Downloads and emails will use your changes.');
                      fetchData();
                    }}
                  />
                </div>

                {/* Prompt for Corrections & Revisions (P2-08) */}
                <div className="bg-gradient-to-br from-indigo-950/30 to-zinc-950 p-4 rounded-xl border border-indigo-500/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-indigo-400" />
                      Revise Itinerary with AI
                    </span>
                    <span className="text-[10px] text-indigo-300 font-medium">Hotel Swaps & Route Changes</span>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="e.g. Upgrade hotel to 5-star beachfront suite, swap day 2 museum for private catamaran cruise..."
                    value={leadRevisionNotes}
                    onChange={(e) => setLeadRevisionNotes(e.target.value)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 resize-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => { if (isComparisonRequest(leadRevisionNotes)) { setComparisonInstructions(leadRevisionNotes); openComparison(); } else handleReviseItinerary(); }}
                      disabled={leadRevising || savingParams || manualEditInProgress || !!leadItineraryIssue(selectedLead) || !leadRevisionNotes.trim()}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition disabled:opacity-50 cursor-pointer"
                    >
                      {leadRevising ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3 text-amber-300" />}
                      <span>{leadRevising ? 'Revising...' : 'Revise with AI'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* TAB 2 (NEXT TO ITINERARY & REVISIONS): SEND REVISED/NEW ITINERARY TO CUSTOMER & SEND TO SUPPLIER TO GET QUOTE */}
          {activeTab === 'send_itinerary' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Mail className="w-4 h-4 text-indigo-400" />
                    Send Revised / New Itinerary to Customer & Supplier (Email with PDF Attachment)
                  </h4>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Step 1: Email the revised or newly generated Itinerary PDF to the customer for review. Step 2: Email the Itinerary PDF to a partner supplier to request their net quote.
                  </p>
                </div>
                <a
                  href={manualEditInProgress ? undefined : `/api/v1/leads/${selectedLead.id}/pdf?type=customer&token=${bearerToken}`}
                  aria-disabled={manualEditInProgress}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-1.5 rounded-lg border border-zinc-700 flex items-center gap-1.5 transition shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Preview Attached Itinerary PDF</span>
                </a>
              </div>

              {sendItineraryMsg && (
                <div className="p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{sendItineraryMsg}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('procurement')}
                    className="text-[11px] bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white px-2.5 py-1 rounded font-semibold transition shrink-0"
                  >
                    Go to Supplier Quotes &rarr;
                  </button>
                </div>
              )}

              {sendItineraryError && (
                <div className="p-3 bg-rose-950/80 border border-rose-500/40 rounded-xl text-xs text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{sendItineraryError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* STEP 1: SEND REVISED / NEW ITINERARY TO CUSTOMER */}
                <div className="bg-zinc-950 p-5 rounded-xl border border-zinc-800 flex flex-col justify-between space-y-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-500/30 text-indigo-400 flex items-center justify-center font-mono text-xs font-bold">
                          01
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white">Send Revised / New Itinerary to Customer</div>
                          <div className="text-[11px] text-zinc-400">Dispatches email with the Itinerary PDF attached</div>
                        </div>
                      </div>
                      {selectedLead.customerSentAt && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/50">
                          Sent {new Date(selectedLead.customerSentAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1 font-medium">
                          Customer Recipient Email *
                        </label>
                        <input
                          type="email"
                          value={leadCustomerEmail}
                          onChange={(e) => setLeadCustomerEmail(e.target.value)}
                          placeholder="customer@example.com"
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                        />
                      </div>

                      <div className="p-3 bg-zinc-900/70 rounded-lg border border-zinc-800/80 space-y-1 text-[11px] text-zinc-400">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-zinc-300">Attachment:</span>
                          <span className="font-mono text-indigo-300">
                            {(selectedLead.destination || 'Destination').replace(/[^a-zA-Z0-9]/g, '_')}_Itinerary.pdf
                          </span>
                        </div>
                        <div>
                          Includes Cover, Trip Overview, Guest Preferences, Day-by-Day Itinerary, Accommodation, Inclusions, Exclusions, and Company Details (without Sample Quotation sheet).
                        </div>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSendItineraryToCustomer}
                    disabled={sendingToCustomer || manualEditInProgress || !leadCustomerEmail.trim()}
                    className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition shadow-md shadow-indigo-600/20 disabled:opacity-50 cursor-pointer"
                  >
                    {sendingToCustomer ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Sending Itinerary PDF to Customer...</span>
                      </>
                    ) : (
                      <>
                        <Mail className="w-3.5 h-3.5" />
                        <span>Send Revised / New Itinerary to Customer (Email PDF)</span>
                      </>
                    )}
                  </button>
                </div>

                {/* STEP 2: SEND ITINERARY TO SUPPLIER TO GET QUOTE */}
                <div className="bg-zinc-950 p-5 rounded-xl border border-zinc-800 flex flex-col justify-between space-y-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/30 text-amber-400 flex items-center justify-center font-mono text-xs font-bold">
                          02
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white">Send Itinerary to Supplier to Get Quote</div>
                          <div className="text-[11px] text-zinc-400">Dispatches RFQ email with the Itinerary PDF attached</div>
                        </div>
                      </div>
                      {selectedLead.supplierSentAt && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/50">
                          RFQ Sent {new Date(selectedLead.supplierSentAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] text-zinc-400 font-medium">
                            Select Partner Supplier (DMC / Hotel / Operator) *
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowSupplierModal(true)}
                            className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" /> Add Supplier
                          </button>
                        </div>
                        <select
                          value={leadSelectedSupplierId}
                          onChange={(e) => setLeadSelectedSupplierId(e.target.value)}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                        >
                          <option value="">-- Select Partner Supplier --</option>
                          {suppliersList.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.category}) — {s.email}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="p-3 bg-zinc-900/70 rounded-lg border border-zinc-800/80 space-y-1 text-[11px] text-zinc-400">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-zinc-300">Attachment:</span>
                          <span className="font-mono text-amber-300">
                            RFQ_{(selectedLead.destination || 'Destination').replace(/[^a-zA-Z0-9]/g, '_')}_Quotation.pdf
                          </span>
                        </div>
                        <div>
                          Sends the full itinerary specification PDF to the supplier requesting net contracted rates, room availability, and booking terms.
                        </div>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSendItineraryToSupplier}
                    disabled={sendingToSupplier || manualEditInProgress || !leadSelectedSupplierId}
                    className="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition shadow-md shadow-amber-600/20 disabled:opacity-50 cursor-pointer"
                  >
                    {sendingToSupplier ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Sending Itinerary PDF to Supplier...</span>
                      </>
                    ) : (
                      <>
                        <Building2 className="w-3.5 h-3.5" />
                        <span>Send Itinerary to Supplier to Get Quote (Email PDF)</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Combined One-Click Send to Both */}
              <div className="bg-zinc-950/90 p-4 rounded-xl border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-zinc-400">
                  Want to dispatch both emails simultaneously? Click to email the revised Itinerary PDF to the customer and the RFQ Itinerary PDF to the selected supplier at once.
                </div>
                <button
                  type="button"
                  onClick={handleSendItineraryToBoth}
                  disabled={sendingToBoth || manualEditInProgress || !leadCustomerEmail.trim() || !leadSelectedSupplierId}
                  className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {sendingToBoth ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>{sendingToBoth ? 'Sending Both...' : 'Send to Both Customer & Supplier'}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: SUPPLIER QUOTES & MATRIX (P2-01, P2-02, P2-16) */}
          {activeTab === 'procurement' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-amber-400" />
                    Supplier Quotation Management & Comparison Matrix
                  </h4>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Capture inbound DMC quotes with line items, compare options side-by-side, and chase slow RFPs.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleChaseRfp}
                    disabled={chasingRfp}
                    className="text-xs bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 px-3 py-1.5 rounded-lg border border-amber-500/30 font-medium transition flex items-center gap-1.5 disabled:opacity-50"
                    title="Send automated reminders to slow-responding suppliers before SLA breach"
                  >
                    {chasingRfp ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>{chasingRfp ? 'Chasing RFPs...' : 'Chase Outstanding RFPs'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddQuoteForm(!showAddQuoteForm)}
                    className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 shadow-md shadow-indigo-600/20"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Supplier Quote</span>
                  </button>
                </div>
              </div>

              {/* Add Quote Inline Form */}
              {showAddQuoteForm && (
                <form onSubmit={handleAddSupplierQuote} className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-4">
                  <div className="text-xs font-bold text-white">Record New Supplier Quotation</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Select Supplier *</label>
                      <select
                        required
                        value={newQuoteSupplierId}
                        onChange={(e) => setNewQuoteSupplierId(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white"
                      >
                        <option value="">-- Choose Supplier --</option>
                        {suppliersList.map((s) => (
                          <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Total Net Cost (₹ INR) *</label>
                      <input
                        type="number"
                        required
                        min="1"
                        value={newQuoteCost}
                        onChange={(e) => setNewQuoteCost(e.target.value)}
                        placeholder="e.g. 145000"
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Hotel Category</label>
                      <select
                        value={newQuoteHotelTier}
                        onChange={(e) => setNewQuoteHotelTier(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white"
                      >
                        <option value="">-- Select Hotel Category --</option>
                        <option value="luxury_5star">5-Star Luxury Resort</option>
                        <option value="boutique_4star">4-Star Boutique</option>
                        <option value="chalet_villa">Private Luxury Villa</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Inclusions (Comma separated)</label>
                    <input
                      type="text"
                      value={newQuoteInclusions}
                      onChange={(e) => setNewQuoteInclusions(e.target.value)}
                      placeholder="e.g. Daily Breakfast, Return Airport Transfers"
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddQuoteForm(false)}
                      className="px-3 py-1.5 bg-zinc-800 text-zinc-300 text-xs rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingSupplierQuote}
                      className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition disabled:opacity-50"
                    >
                      {savingSupplierQuote && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{savingSupplierQuote ? 'Saving Quote...' : 'Save Supplier Quote'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Side-by-Side Comparison Matrix (P2-02) */}
              {comparisonMatrix?.quotes?.length > 0 ? (
                <div className="bg-zinc-950 rounded-xl border border-zinc-800 overflow-hidden">
                  <div className="p-3 bg-zinc-900/60 border-b border-zinc-800 flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-indigo-400" />
                      Side-by-Side Quotation Comparison Matrix
                    </span>
                    <span className="text-[10px] text-zinc-400 font-mono">
                      Lowest Net: ₹{comparisonMatrix.lowestCost?.toLocaleString('en-IN')} INR
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[700px]">
                      <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
                        <tr>
                          <th className="py-2.5 px-3">Supplier Name</th>
                          <th className="py-2.5 px-3">Net Cost</th>
                          <th className="py-2.5 px-3">Cost Delta</th>
                          <th className="py-2.5 px-3">Hotel Tier</th>
                          <th className="py-2.5 px-3">Inclusions</th>
                          <th className="py-2.5 px-3 text-right">Procurement Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                        {comparisonMatrix.quotes.map((q: any) => (
                          <tr key={q.id} className={q.isLowestCost ? 'bg-emerald-950/20' : ''}>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-white flex items-center gap-1.5">
                                <span>{q.supplierName}</span>
                                {q.isLowestCost && (
                                  <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono">
                                    Best Rate
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-zinc-500 font-mono">{q.quoteReference}</span>
                            </td>
                            <td className="py-3 px-3 font-mono font-bold text-emerald-400">
                              ₹{q.totalNetCost.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px]">
                              {q.isLowestCost ? (
                                <span className="text-zinc-500">Baseline</span>
                              ) : (
                                <span className="text-amber-400">+₹{q.deltaFromLowest.toLocaleString('en-IN')} (+{q.deltaPercentage}%)</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-[11px] capitalize">
                              {q.hotelTier ? q.hotelTier.replace('_', ' ') : 'Standard'}
                            </td>
                            <td className="py-3 px-3 text-[11px] text-zinc-400 max-w-xs truncate">
                              {q.inclusions?.join(', ') || 'Standard package'}
                            </td>
                            <td className="py-3 px-3 text-right">
                              {q.isSelected ? (
                                <span className="text-[10px] text-emerald-400 font-semibold px-2 py-1 rounded bg-emerald-950/80 border border-emerald-800/40">
                                  Selected Winner
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSelectWinningQuote(q.id)}
                                  disabled={selectingQuoteId === q.id}
                                  className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1 rounded transition inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  {selectingQuoteId === q.id && <Loader2 className="w-3 h-3 animate-spin" />}
                                  <span>{selectingQuoteId === q.id ? 'Selecting...' : 'Select Winning Quote'}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="py-8 bg-zinc-950 border border-zinc-800 rounded-xl text-center text-xs text-zinc-500">
                  No supplier quotations recorded yet. Click "Add Supplier Quote" above or send RFQs.
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PRICING & MARGIN ENGINE (P2-03, P2-04, P2-07, P2-09) */}
          {activeTab === 'pricing' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-emerald-400" />
                    Staff Manual Margin Entry & Real-Time Selling Price Engine
                  </h4>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Dynamic calculation combining supplier net cost, manual margins, tax rates, and floor guardrail thresholds.
                  </p>
                </div>

                {supplierQuotes.length > 0 && customerQuotes.length > 0 && (
                  <a
                    href={manualEditInProgress ? undefined : `/api/v1/leads/${selectedLead.id}/quotation-pdf?token=${bearerToken}`}
                    aria-disabled={manualEditInProgress}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-2 rounded-lg font-semibold flex items-center gap-1.5 transition shadow-md shadow-indigo-600/20 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Quote PDF (v{customerQuotes[0]?.version || 1})</span>
                  </a>
                )}
              </div>

              {supplierQuotes.length === 0 && (
                <div className="p-3.5 bg-amber-950/60 border border-amber-500/40 rounded-xl text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Please feed a quote from a supplier in <strong>Supplier Quotes &amp; Matrix</strong> first, then click <strong>Generate Quote</strong> below to unlock the <strong>Quote PDF</strong> button.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('procurement')}
                    className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded-lg font-semibold transition shrink-0 cursor-pointer"
                  >
                    Feed Supplier Quote &rarr;
                  </button>
                </div>
              )}

              {/* Pricing Formula Card & Calculator */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Inputs Column (6 cols) */}
                <div className="lg:col-span-6 bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-4">
                  <div className="text-xs font-bold text-white border-b border-zinc-800/80 pb-2">
                    Adjust Pricing & Margin Parameters
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Supplier Procurement Net Cost (₹ INR)</label>
                    <input
                      type="number"
                      value={pricingNetCost}
                      onChange={(e) => setPricingNetCost(Number(e.target.value))}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                    />
                  </div>

                  {/* Margin Type Selector */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Margin Mode</label>
                      <select
                        value={marginType}
                        onChange={(e) => setMarginType(e.target.value as any)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white"
                      >
                        <option value="percentage">% Percentage</option>
                        <option value="fixed_dollar">₹ Fixed Amount</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        {marginType === 'percentage' ? 'Margin Value (%)' : 'Margin Amount (₹)'}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        value={marginValue}
                        placeholder="0"
                        onChange={(e) => setMarginValue(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                      />
                    </div>
                  </div>

                  {/* Tax Rate & Floor Guardrail */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Taxes / Fees (%)</label>
                      <input
                        type="number"
                        step="0.5"
                        value={taxPercentage}
                        placeholder="0"
                        onChange={(e) => setTaxPercentage(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Floor Guardrail Min (%)</label>
                      <input
                        type="number"
                        step="1"
                        value={floorGuardrailMin}
                        placeholder="0"
                        onChange={(e) => setFloorGuardrailMin(e.target.value)}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs text-white font-mono"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveCustomerQuote}
                    disabled={savingQuote || supplierQuotes.length === 0}
                    className="w-full py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-lg text-xs font-semibold shadow-md transition disabled:opacity-50 cursor-pointer"
                  >
                    {savingQuote
                      ? 'Generating Quote...'
                      : supplierQuotes.length === 0
                      ? 'Feed Supplier Quote First to Generate Quote'
                      : 'Generate Quote (v' + ((customerQuotes[0]?.version || 0) + 1) + ')'}
                  </button>
                </div>

                {/* Real-time Formula Breakdown Column (6 cols) */}
                <div className="lg:col-span-6 bg-zinc-950 p-4 rounded-xl border border-zinc-800 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2">
                      <span className="text-xs font-bold text-white">Live Selling Price Breakdown</span>
                      {isFloorApproved ? (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                          <Check className="w-2.5 h-2.5" /> Guardrail Passed ({effectiveMarginPercent.toFixed(1)}%)
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/30 flex items-center gap-1">
                          <AlertTriangle className="w-2.5 h-2.5" /> Margin Below Floor ({effectiveMarginPercent.toFixed(1)}% &lt; {numericFloorGuardrail}%)
                        </span>
                      )}
                    </div>

                    <div className="space-y-2 text-xs font-mono">
                      <div className="flex items-center justify-between py-1 text-zinc-400">
                        <span>Supplier Net Cost:</span>
                        <span>₹{pricingNetCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                      <div className="flex items-center justify-between py-1 text-indigo-300">
                        <span>Staff Margin ({effectiveMarginPercent.toFixed(1)}%):</span>
                        <span>+₹{calcMarginAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                      <div className="flex items-center justify-between py-1 text-zinc-400 border-t border-zinc-800/80 pt-1">
                        <span>Subtotal before Tax:</span>
                        <span>₹{calcSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                      <div className="flex items-center justify-between py-1 text-zinc-400">
                        <span>Taxes & Compliance ({numericTaxPercentage}%):</span>
                        <span>+₹{calcTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-zinc-900/80 p-3 rounded-lg border border-zinc-800 mt-4 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold">Final Customer Selling Price</div>
                      <div className="text-xl font-bold font-mono text-emerald-400">
                        ₹{calcFinalPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })} INR
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-zinc-500">Real-time CPQ</span>
                  </div>
                </div>
              </div>

              {/* Version History & Diff Audit Log (P2-09) */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  Quotation Version History & Audit Log
                </span>
                {customerQuotes.length === 0 ? (
                  <div className="py-4 text-center text-xs text-zinc-500">No quotation versions created yet.</div>
                ) : (
                  <div className="space-y-2">
                    {customerQuotes.map((q) => (
                      <div key={q.id} className="p-3 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-white flex items-center gap-2">
                            <span>Version {q.versionLabel || `v${q.version}`}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 uppercase font-mono">
                              {q.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                            Net: ₹{Number(q.supplierNetTotal).toLocaleString('en-IN')} • Margin: ₹{Number(q.marginAmount).toLocaleString('en-IN')} • Tax: ₹{Number(q.taxAmount).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="text-sm font-bold text-emerald-400">
                            ₹{Number(q.finalSellingPrice).toLocaleString('en-IN')} INR
                          </div>
                          {q.diff?.hasChanged && (
                            <div className="text-[10px] text-indigo-400">
                              Diff: {q.diff.priceDelta > 0 ? `+` : ''}₹{q.diff.priceDelta.toLocaleString('en-IN')}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: FLIGHT OPERATIONS (P2-05) */}
          {activeTab === 'flights' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Plane className="w-4 h-4 text-sky-400" />
                    Flight Operations & GDS Schedules
                  </h4>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Live flight aggregator search with 1-click attachment or manual PNR / ticket cost entry.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSearchGdsFlights}
                    disabled={loadingFlights}
                    className="text-xs bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 px-3 py-1.5 rounded-lg border border-sky-500/30 font-medium transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingFlights ? 'animate-spin' : ''}`} />
                    <span>Search GDS Flights</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualFlightForm(!showManualFlightForm)}
                    className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-md shadow-indigo-600/20"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showManualFlightForm ? 'Close Manual PNR' : 'Manual PNR Entry'}</span>
                  </button>
                </div>
              </div>

              {flightActionMsg && (
                <div className="p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{flightActionMsg}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFlightActionMsg('')}
                    className="text-emerald-400 hover:text-emerald-200 text-xs font-bold"
                  >
                    &times;
                  </button>
                </div>
              )}

              {/* Manual PNR Entry Form Card */}
              {showManualFlightForm && (
                <div className="bg-gradient-to-br from-indigo-950/40 via-zinc-900 to-zinc-950 p-4 sm:p-5 rounded-xl border border-indigo-500/40 shadow-xl space-y-4">
                  <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                        <Plane className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white flex items-center gap-2">
                          <span>Manual PNR Flight Entry & GDS Ingestion</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-semibold">
                            Flight Operations
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Enter passenger booking PNR to auto-fetch airline GDS record, or manually specify schedules and fares.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowManualFlightForm(false)}
                      className="p-1 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                      title="Close form"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* PNR Code & GDS Lookup Bar */}
                  <div className="bg-zinc-900/90 p-3.5 rounded-lg border border-indigo-500/30 space-y-2">
                    <label className="text-[11px] font-bold text-zinc-200 uppercase tracking-wider flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        PNR Reservation Code (GDS / Airline Record Locator)
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400 font-normal">
                        e.g. 6-character alphanumeric
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={manualPnr}
                        onChange={(e) => setManualPnr(e.target.value.toUpperCase())}
                        placeholder="Enter PNR code (e.g. EMR882, QR702, BA178)"
                        className="flex-1 bg-zinc-950 border border-zinc-700/80 rounded-lg px-3 py-2 text-xs font-mono font-bold tracking-wider text-emerald-400 focus:outline-none focus:border-indigo-500 uppercase"
                      />
                      <button
                        type="button"
                        onClick={() => handleLookupPnr()}
                        disabled={manualPnrSearching || !manualPnr.trim()}
                        className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer shadow-md shrink-0"
                        title="Query GDS reservation systems to auto-fill flight details"
                      >
                        {manualPnrSearching ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Querying GDS...</span>
                          </>
                        ) : (
                          <>
                            <Search className="w-3.5 h-3.5" />
                            <span>Lookup PNR</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Flight Details Input Grid */}
                  <form onSubmit={handleSaveManualFlight} className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Airline Name</label>
                        <input
                          type="text"
                          value={manualAirline}
                          onChange={(e) => setManualAirline(e.target.value)}
                          placeholder="e.g. Emirates"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 font-medium focus:outline-none focus:border-indigo-500"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Flight Number</label>
                        <input
                          type="text"
                          value={manualFlightNo}
                          onChange={(e) => setManualFlightNo(e.target.value.toUpperCase())}
                          placeholder="e.g. EK 202"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 font-mono font-semibold focus:outline-none focus:border-indigo-500 uppercase"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Origin Airport</label>
                        <input
                          type="text"
                          value={manualOrigin}
                          onChange={(e) => setManualOrigin(e.target.value.toUpperCase())}
                          placeholder="e.g. JFK"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 font-mono uppercase focus:outline-none focus:border-indigo-500"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Destination Airport</label>
                        <input
                          type="text"
                          value={manualDest}
                          onChange={(e) => setManualDest(e.target.value.toUpperCase())}
                          placeholder="e.g. DXB"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 font-mono uppercase focus:outline-none focus:border-indigo-500"
                          required
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Cabin Class</label>
                        <select
                          value={manualCabin}
                          onChange={(e) => setManualCabin(e.target.value)}
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500"
                        >
                          <option value="economy">Economy</option>
                          <option value="premium_economy">Premium Economy</option>
                          <option value="business">Business Class</option>
                          <option value="first">First Class</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Ticket Cost (₹ INR)</label>
                        <input
                          type="number"
                          step="1"
                          value={manualTicketCost}
                          onChange={(e) => setManualTicketCost(e.target.value)}
                          placeholder="e.g. 38500"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-emerald-400 font-mono font-bold focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Departure Schedule</label>
                        <input
                          type="datetime-local"
                          min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                          value={manualDepartureDate}
                          onChange={(e) => setManualDepartureDate(e.target.value)}
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 text-xs font-mono focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Arrival Schedule</label>
                        <input
                          type="datetime-local"
                          min={manualDepartureDate || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                          value={manualArrivalDate}
                          onChange={(e) => setManualArrivalDate(e.target.value)}
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 text-xs font-mono focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Baggage Allowance</label>
                        <input
                          type="text"
                          value={manualBaggage}
                          onChange={(e) => setManualBaggage(e.target.value)}
                          placeholder="e.g. 2x 32kg check-in + 14kg cabin"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">Fare Rules & Booking Notes</label>
                        <input
                          type="text"
                          value={manualFareRules}
                          onChange={(e) => setManualFareRules(e.target.value)}
                          placeholder="e.g. Refundable with fee, seat 12K assigned"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Submit Actions */}
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                      <button
                        type="button"
                        onClick={() => setShowManualFlightForm(false)}
                        className="px-3.5 py-1.5 text-xs text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingManualFlight}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs flex items-center gap-1.5 transition shadow-lg shadow-emerald-600/20 disabled:opacity-50 cursor-pointer"
                      >
                        {savingManualFlight ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Attaching Flight...</span>
                          </>
                        ) : (
                          <>
                            <Plane className="w-3.5 h-3.5" />
                            <span>Attach Flight with PNR ({manualPnr || 'PNR'})</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Attached Flights Table */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Plane className="w-3.5 h-3.5 text-sky-400" />
                    <span>Confirmed Flights for this Trip</span>
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400">
                    {tripFlights.length} flight schedule{tripFlights.length === 1 ? '' : 's'} attached
                  </span>
                </div>
                {tripFlights.length === 0 ? (
                  <div className="py-6 text-center text-xs text-zinc-500">
                    No flight schedules attached yet. Search GDS flights or enter manual PNR above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {tripFlights.map((f) => (
                      <div key={f.id} className="p-3 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs hover:border-zinc-700 transition">
                        <div>
                          <div className="font-semibold text-white flex items-center gap-2 flex-wrap">
                            <span>{f.airline} • {f.flightNumber}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 uppercase font-mono">
                              {f.cabinClass}
                            </span>
                            {f.pnr && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/60 font-bold">
                                PNR: {f.pnr}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                            {f.origin} &rarr; {f.destination} • Dep: {new Date(f.departureTime).toLocaleDateString()} • Baggage: {f.baggageAllowance}
                          </div>
                          {f.fareRules && (
                            <div className="text-[10px] text-zinc-500 mt-0.5 italic">
                              {f.fareRules}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          {f.ticketCost && (
                            <div className="font-mono font-bold text-emerald-400">
                              ₹{Number(f.ticketCost).toLocaleString('en-IN')} INR
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteFlight(f.id)}
                            disabled={deletingFlightId === f.id}
                            className="p-1.5 text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"
                            title="Remove flight from trip"
                          >
                            {deletingFlightId === f.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* GDS Live Search Results */}
              {gdsSearchResults.length > 0 && (
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                  <span className="text-xs font-bold text-white">GDS Aggregator Live Results</span>
                  <div className="space-y-2">
                    {gdsSearchResults.map((gds, idx) => {
                      const flightKey = `${gds.airline}-${gds.flightNumber}`;
                      const isAttaching = attachingFlightKey === flightKey;
                      return (
                      <div key={idx} className="p-3 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-white flex items-center gap-2">
                            <span>{gds.airline} • {gds.flightNumber}</span>
                            <span className="text-[10px] font-mono text-zinc-400">{gds.aircraft}</span>
                          </div>
                          <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                            {gds.origin} &rarr; {gds.destination} • {gds.duration} • {gds.baggageAllowance}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-emerald-400 text-sm">
                            ₹{gds.ticketCost.toLocaleString('en-IN')}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAttachFlight(gds)}
                            disabled={isAttaching}
                            className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded text-xs font-medium transition flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {isAttaching && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>{isAttaching ? 'Attaching...' : 'Attach to Trip'}</span>
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: DISPATCH & EMAIL DRIPS (P2-11 - P2-15) */}
          {activeTab === 'dispatch' && (
            <div className="space-y-6">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Send className="w-4 h-4 text-violet-400" />
                  Email Quotation Dispatch & Automated Drip Cadences
                </h4>
                <p className="text-xs text-zinc-400 mt-0.5">
                  1-click delivery via Email with PDF attachment + automated follow-up drips (Day 1, 3, 5).
                </p>
              </div>

              {dispatchSuccessMsg && (
                <div className="p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>{dispatchSuccessMsg}</span>
                </div>
              )}

              {/* Dispatch Controls */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-4">
                <div className="text-xs font-bold text-white border-b border-zinc-800/80 pb-2">
                  One-Click Email Quotation Delivery
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="p-3 rounded-lg border border-zinc-800 bg-zinc-900 flex items-center gap-2 cursor-pointer hover:border-zinc-700">
                    <input
                      type="checkbox"
                      checked={sendEmail}
                      onChange={(e) => setSendEmail(e.target.checked)}
                      className="rounded text-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">Two-Way Email</div>
                      <div className="text-[10px] text-zinc-400">Proposal PDF attachment</div>
                    </div>
                  </label>

                  <label className="p-3 rounded-lg border border-zinc-800 bg-zinc-900 flex items-center gap-2 cursor-pointer hover:border-zinc-700">
                    <input
                      type="checkbox"
                      checked={scheduleFollowUps}
                      onChange={(e) => setScheduleFollowUps(e.target.checked)}
                      className="rounded text-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">Automated Drips</div>
                      <div className="text-[10px] text-zinc-400">Scheduled Day 1, 3, 5 cadences</div>
                    </div>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleDispatchQuotation}
                  disabled={dispatching || manualEditInProgress || !sendEmail}
                  className="w-full py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white rounded-lg text-xs font-semibold shadow-lg shadow-indigo-600/20 transition flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {dispatching ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Dispatching via Email...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Quotation via Email</span>
                    </>
                  )}
                </button>
              </div>

              {/* Automation Logs & Scheduled Cadences */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  Scheduled & Dispatched Follow-Up Automations
                </span>
                {automationLogs.length === 0 ? (
                  <div className="py-4 text-center text-xs text-zinc-500">
                    No automation logs yet. Dispatching a quote will automatically schedule Day 1, 3, 5 cadences.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {automationLogs.map((log) => (
                      <div key={log.id} className="p-2.5 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-white flex items-center gap-1.5">
                            <span className="capitalize">{log.type.replace(/_/g, ' ')}</span>
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-indigo-300 font-mono uppercase">
                              {log.channel}
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-400 font-mono">
                            Recipient: {log.recipient} • Scheduled: {new Date(log.scheduledFor).toLocaleDateString()}
                          </div>
                        </div>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                          log.status === 'sent' ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40' : 'bg-amber-950 text-amber-400 border border-amber-800/40'
                        }`}>
                          {log.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: LIFECYCLE & FULFILLMENT (P2-18 - P2-23) */}
          {activeTab === 'lifecycle' && (
            <div className="space-y-6">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <HeartHandshake className="w-4 h-4 text-emerald-400" />
                  Booking Handover, Payments, Visa & Retention
                </h4>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Convert accepted quotes to confirmed bookings, track payment milestones, verify visa documents, and trigger pre/post-trip cadences.
                </p>
              </div>

              {lifecycleSuccessMsg && (
                <div className="p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>{lifecycleSuccessMsg}</span>
                </div>
              )}

              {/* 1. Booking Confirmation & Handover (P2-18) */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-white">Booking Confirmation & Operational Handover</div>
                  <div className="text-[11px] text-zinc-400">
                    Status: {selectedLead.bookingReference ? `Confirmed (${selectedLead.bookingReference})` : 'Pending Acceptance'}
                  </div>
                </div>
                {!selectedLead.bookingReference ? (
                  <button
                    type="button"
                    onClick={handleConfirmBooking}
                    disabled={confirmingBooking}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-md transition disabled:opacity-50"
                  >
                    {confirmingBooking ? 'Confirming...' : 'Confirm Booking & Handover'}
                  </button>
                ) : (
                  <span className="bg-emerald-950 text-emerald-400 border border-emerald-800/60 px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Booking Confirmed ({selectedLead.bookingReference})</span>
                  </span>
                )}
              </div>

              {/* 2. Payment Milestones (P2-19) */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                  Payment Milestones & Automated Reminder Links
                </span>
                {paymentMilestones.length === 0 ? (
                  <div className="py-4 text-center text-xs text-zinc-500">
                    Milestones will generate automatically upon booking confirmation (30% deposit, 70% balance).
                  </div>
                ) : (
                  <div className="space-y-2">
                    {paymentMilestones.map((m) => (
                      <div key={m.id} className="p-3 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-white">{m.title}</div>
                          <div className="text-[10px] text-zinc-400 font-mono">
                            Due: {new Date(m.dueDate).toLocaleDateString()} • Reminders sent: {m.reminderSentCount || 0}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-emerald-400">
                            ₹{Number(m.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-mono uppercase ${
                            m.status === 'paid' ? 'bg-emerald-950 text-emerald-400' : 'bg-amber-950 text-amber-400'
                          }`}>
                            {m.status}
                          </span>
                          {m.status !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => handleSendPaymentReminder(m.id)}
                              disabled={remindingPaymentId === m.id}
                              className="text-xs bg-indigo-600/30 hover:bg-indigo-600 text-indigo-300 hover:text-white px-2.5 py-1 rounded transition inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              {remindingPaymentId === m.id && <Loader2 className="w-3 h-3 animate-spin" />}
                              <span>{remindingPaymentId === m.id ? 'Sending...' : 'Remind'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Visa Checklist (P2-20) */}
              <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
                  Visa Document Checklist & Verification
                </span>

                <form onSubmit={handleAddVisaDocument} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={newVisaDocName}
                    onChange={(e) => setNewVisaDocName(e.target.value)}
                    placeholder="Document name (e.g. Original Passport)"
                    required
                    className="sm:col-span-5 bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={newVisaDocDesc}
                    onChange={(e) => setNewVisaDocDesc(e.target.value)}
                    placeholder="Requirement notes (optional)"
                    className="sm:col-span-5 bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={addingVisaDoc || !newVisaDocName.trim()}
                    className="sm:col-span-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg px-2.5 py-1.5 text-xs font-semibold flex items-center justify-center gap-1 transition disabled:opacity-50 cursor-pointer"
                  >
                    {addingVisaDoc ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                    <span>Add</span>
                  </button>
                </form>

                {visaChecklist.length === 0 ? (
                  <div className="py-4 text-center text-xs text-zinc-500">
                    No visa checklist items added yet. Enter required documents above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visaChecklist.map((doc) => (
                      <div key={doc.id} className="p-2.5 bg-zinc-900 rounded-lg border border-zinc-800 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-white">{doc.documentName}</div>
                          {doc.description && <div className="text-[10px] text-zinc-400">{doc.description}</div>}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleVisaStatus(doc.id, doc.status)}
                          disabled={togglingVisaId === doc.id}
                          className={`text-[10px] font-mono px-2.5 py-1 rounded transition uppercase inline-flex items-center gap-1 disabled:opacity-50 ${
                            doc.status === 'verified'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                              : doc.status === 'submitted'
                              ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                              : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                          }`}
                        >
                          {togglingVisaId === doc.id && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{doc.status} (Click to toggle)</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Pre/Post-Trip Cadences & Loyalty (P2-21, P2-22, P2-23) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-zinc-950 p-3.5 rounded-xl border border-zinc-800 space-y-2">
                  <div className="text-xs font-bold text-white">Pre-Departure</div>
                  <p className="text-[10px] text-zinc-400">Weather, packing guide, 24/7 hotline</p>
                  <div className="flex gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSendPreDeparture('T-7')}
                      disabled={Boolean(sendingPreDepMilestone)}
                      className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs rounded transition flex-1 flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      {sendingPreDepMilestone === 'T-7' && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Send T-7</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendPreDeparture('T-3')}
                      disabled={Boolean(sendingPreDepMilestone)}
                      className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs rounded transition flex-1 flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      {sendingPreDepMilestone === 'T-3' && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Send T-3</span>
                    </button>
                  </div>
                </div>

                <div className="bg-zinc-950 p-3.5 rounded-xl border border-zinc-800 space-y-2">
                  <div className="text-xs font-bold text-white">Post-Trip CSAT</div>
                  <p className="text-[10px] text-zinc-400">Ratings, reviews, testimonial permissions</p>
                  <button
                    type="button"
                    onClick={handleSendCsat}
                    disabled={sendingCsat}
                    className="w-full mt-1 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-amber-300 text-xs rounded transition flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {sendingCsat && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{sendingCsat ? 'Sending Survey...' : 'Send CSAT Survey (T+1)'}</span>
                  </button>
                </div>

                <div className="bg-zinc-950 p-3.5 rounded-xl border border-zinc-800 space-y-2">
                  <div className="text-xs font-bold text-white">Loyalty & Retention</div>
                  <p className="text-[10px] text-zinc-400">$500 anniversary credit & recommendations</p>
                  <button
                    type="button"
                    onClick={handleSendLoyalty}
                    disabled={sendingLoyalty}
                    className="w-full mt-1 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-emerald-300 text-xs rounded transition flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {sendingLoyalty && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{sendingLoyalty ? 'Sending Offer...' : 'Trigger Anniversary Offer'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sequential Tab Footer */}
        {(() => {
          const orderedTabs = [
            { id: 'comparison', label: 'Compare itineraries' },
            { id: 'itinerary', label: 'Itinerary & Revisions' },
            { id: 'send_itinerary', label: 'Send Itinerary & Request Quote' },
            { id: 'procurement', label: 'Supplier Quotes & Matrix' },
            { id: 'pricing', label: 'Pricing & Margins' },
            { id: 'flights', label: 'Flights & Operations' },
            { id: 'dispatch', label: 'Dispatch & Drips' },
            { id: 'lifecycle', label: 'Lifecycle & Fulfillment' },
          ] as const;
          const idx = orderedTabs.findIndex((t) => t.id === activeTab);
          const prevTab = idx > 0 ? orderedTabs[idx - 1] : null;
          const nextTab = idx >= 0 && idx < orderedTabs.length - 1 ? orderedTabs[idx + 1] : null;
          return (
            <div className="px-4 sm:px-6 py-2.5 border-t border-zinc-800 bg-zinc-950/90 flex items-center justify-between shrink-0">
              <button
                type="button"
                disabled={!prevTab}
                onClick={() => prevTab && setActiveTab(prevTab.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>{prevTab ? `Previous: ${prevTab.label}` : 'Previous'}</span>
              </button>
              <button
                type="button"
                disabled={!nextTab}
                onClick={() => nextTab && setActiveTab(nextTab.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40 disabled:pointer-events-none transition"
              >
                <span>{nextTab ? `Next: ${nextTab.label}` : 'Next'}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
