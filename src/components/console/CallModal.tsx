'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Phone,
  Mic,
  PhoneCall,
  MicOff,
  PhoneOff,
  CheckCircle,
  Plus,
  AlertTriangle,
  Volume2,
  Search,
  ChevronDown,
  Check,
  X,
} from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';
import { filterCallableContacts } from '@/lib/telephony/call-callback';

export function CallModal() {
  const {
    showCallModal,
    setShowCallModal,
    webPhoneStatus,
    setWebPhoneStatus,
    webPhoneMuted,
    webPhoneDuration,
    webPhoneError,
    setWebPhoneError,
    formatCallTimer,
    handleStartBrowserCall,
    handleToggleMute,
    handleHangupBrowserCall,
    callMode,
    setCallMode,
    callDestination,
    setCallDestination,
    callFromNumber,
    setCallFromNumber,
    callForwardTo,
    setCallForwardTo,
    callRecord,
    setCallRecord,
    callTranscribe,
    setCallTranscribe,
    callLoading,
    handlePlaceCall,
    numbers,
    staffList,
    contactsList,
    setShowContactModal,
    setReturnToCallModal,
  } = useConsole();

  const [contactDropdownOpen, setContactDropdownOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [selectedBridgeStaffId, setSelectedBridgeStaffId] = useState('');
  const contactDropdownRef = useRef<HTMLDivElement>(null);

  const callableContacts = useMemo(
    () => filterCallableContacts(contactsList, ''),
    [contactsList]
  );

  const filteredContacts = useMemo(
    () => filterCallableContacts(contactsList, contactSearch),
    [contactsList, contactSearch]
  );

  const salesStaff = useMemo(
    () => staffList.filter((member) => member.status === 'active' && member.role === 'sales'),
    [staffList]
  );

  // Default to the first verified contact with a phone number when no destination (e.g. a callback number) is already set
  useEffect(() => {
    if (showCallModal && !callDestination && callableContacts.length > 0) {
      setCallDestination(callableContacts[0].phone);
    }
  }, [showCallModal, callableContacts, callDestination, setCallDestination]);

  useEffect(() => {
    if (!contactDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (contactDropdownRef.current && !contactDropdownRef.current.contains(event.target as Node)) {
        setContactDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [contactDropdownOpen]);

  if (!showCallModal) return null;

  const selectedContact = callableContacts.find((c) => c.phone === callDestination) || null;
  const isSavedContactDestination = Boolean(selectedContact);
  const isUnsavedCallbackDestination = Boolean(callDestination) && !isSavedContactDestination;

  const closeContactDropdown = () => {
    setContactDropdownOpen(false);
    setContactSearch('');
    setHighlightedIndex(0);
  };

  const handleSelectRecipient = (phone: string) => {
    setCallDestination(phone);
    closeContactDropdown();
  };

  const selectedLabel = selectedContact
    ? `${selectedContact.name} (${selectedContact.phone})${selectedContact.company ? ` — ${selectedContact.company}` : ''}`
    : isUnsavedCallbackDestination
      ? `${callDestination} — Callback Number (Unsaved Caller)`
      : '-- Select Contact to Call --';

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Phone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {webPhoneStatus === 'connected'
                  ? 'Live In-Browser Voice Call'
                  : webPhoneStatus === 'calling' || webPhoneStatus === 'ringing'
                    ? 'Calling Customer via WebRTC'
                    : 'Outbound Voice Calling'}
              </h3>
              <p className="text-[11px] text-zinc-400">
                {webPhoneStatus === 'connected'
                  ? 'Connected live via WebRTC • 2-way cloud recording active'
                  : webPhoneStatus === 'calling' || webPhoneStatus === 'ringing'
                    ? 'Waiting for recipient to answer • Cloud recording starts on answer'
                    : 'Connect live with customers & record audio for AI itineraries'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              closeContactDropdown();
              if (webPhoneStatus === 'calling' || webPhoneStatus === 'ringing' || webPhoneStatus === 'connected') {
                handleHangupBrowserCall();
              }
              setShowCallModal(false);
              setWebPhoneStatus((prev: string) =>
                prev === 'idle' || prev === 'logging_in' ? prev : 'ready'
              );
              setWebPhoneError(null);
            }}
            className="text-zinc-500 hover:text-zinc-300 p-1 rounded-lg"
          >
            ✕
          </button>
        </div>

        {/* CALL MODE TABS: BROWSER VS BRIDGE */}
        {webPhoneStatus !== 'calling' && webPhoneStatus !== 'ringing' && webPhoneStatus !== 'connected' && (
          <div className="grid grid-cols-2 gap-2 bg-zinc-950 p-1.5 rounded-xl border border-zinc-800">
            <button
              type="button"
              onClick={() => setCallMode('browser')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition ${
                callMode === 'browser'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>In-Browser Headset</span>
              <span className="text-[9px] bg-emerald-400/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono">1-Leg</span>
            </button>
            <button
              type="button"
              onClick={() => setCallMode('bridge')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition ${
                callMode === 'bridge'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Mobile Phone Bridge</span>
            </button>
          </div>
        )}

        {/* ACTIVE IN-BROWSER CALL INTERFACE */}
        {(webPhoneStatus === 'calling' || webPhoneStatus === 'ringing' || webPhoneStatus === 'connected') ? (
          <div className="py-6 flex flex-col items-center justify-center space-y-5 bg-zinc-950 rounded-xl border border-emerald-900/30 p-6">
            <div className="relative flex items-center justify-center">
              <div className="w-20 h-20 rounded-full bg-emerald-500/15 border-2 border-emerald-500 flex items-center justify-center text-emerald-400">
                <Mic className="w-8 h-8 animate-pulse" />
              </div>
              <div className="absolute -inset-2 rounded-full border border-emerald-400/30 animate-ping pointer-events-none" />
            </div>

            <div className="text-center space-y-1">
              <div className="text-lg font-bold text-white tracking-tight">{callDestination}</div>
              <div className="text-xs text-zinc-400 flex items-center justify-center gap-2">
                {webPhoneStatus === 'calling' && (
                  <span className="text-amber-400 flex items-center gap-1.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                    Connecting to carrier...
                  </span>
                )}
                {webPhoneStatus === 'ringing' && (
                  <span className="text-sky-400 flex items-center gap-1.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                    Ringing customer line...
                  </span>
                )}
                {webPhoneStatus === 'connected' && (
                  <span className="text-emerald-400 font-bold font-mono text-sm flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Live Call In Progress: {formatCallTimer(webPhoneDuration)}
                  </span>
                )}
              </div>
            </div>

            {/* Soundwave animation — active only once recipient answers */}
            {webPhoneStatus === 'connected' ? (
              <div className="flex items-center gap-1.5 h-8">
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-4" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-7 delay-75" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-3 delay-150" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-6 delay-100" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-8 delay-200" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-5 delay-75" />
                <span className="w-1.5 bg-emerald-400 rounded-full animate-bounce h-3 delay-150" />
              </div>
            ) : (
              <div className="flex items-center gap-2 h-8">
                <span className="w-2 h-2 rounded-full bg-sky-400/80 animate-pulse" />
                <span className="w-2 h-2 rounded-full bg-sky-400/60 animate-pulse delay-100" />
                <span className="w-2 h-2 rounded-full bg-sky-400/40 animate-pulse delay-200" />
              </div>
            )}

            <div className="p-2.5 bg-zinc-900 border border-zinc-800 rounded-lg text-[11px] text-zinc-400 text-center max-w-sm">
              {webPhoneStatus === 'connected'
                ? '🎧 Speaking live via your browser microphone. Audio is being recorded on Plivo cloud and will be transcribed for AI itinerary generation.'
                : '📞 Waiting for the customer to pick up. Cloud recording and the live call timer will begin as soon as the call is answered.'}
            </div>

            {/* Call Controls */}
            <div className="flex items-center gap-4 pt-2">
              <button
                type="button"
                onClick={handleToggleMute}
                className={`p-3 rounded-full border transition flex items-center justify-center ${
                  webPhoneMuted
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-400'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-700'
                }`}
                title={webPhoneMuted ? 'Unmute Microphone' : 'Mute Microphone'}
              >
                {webPhoneMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={handleHangupBrowserCall}
                className="px-6 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-rose-600/30 transition hover:scale-105"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Hang Up (End Call)</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {webPhoneError && (
              <div className="p-3 bg-rose-950/40 border border-rose-800/60 rounded-xl text-rose-300 text-xs flex items-center justify-between">
                <span>{webPhoneError}</span>
                <button onClick={() => setWebPhoneError(null)} className="text-rose-400 hover:text-white">✕</button>
              </div>
            )}

            {webPhoneStatus === 'ended' && (
              webPhoneDuration > 0 ? (
                <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-xl text-emerald-300 text-xs flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Call completed ({formatCallTimer(webPhoneDuration)})! Audio recording is now being transcribed for AI travel itinerary generation.</span>
                </div>
              ) : (
                <div className="p-3 bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-400 text-xs flex items-center gap-2">
                  <span>Call ended. No audio recorded.</span>
                </div>
              )
            )}

            {/* From Line */}
            <div>
              <label className="text-zinc-400 block mb-1">From Virtual Line</label>
              <select
                value={callFromNumber}
                onChange={(e) => setCallFromNumber(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200"
              >
                {numbers.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.e164} ({n.friendlyName})
                  </option>
                ))}
              </select>
            </div>

            {/* Recipient Contact */}
            <div ref={contactDropdownRef} className="relative">
              <div className="flex items-center justify-between mb-1">
                <label className="text-zinc-400 block">Recipient Contact</label>
                <button
                  type="button"
                  onClick={() => {
                    closeContactDropdown();
                    setReturnToCallModal(true);
                    setShowCallModal(false);
                    setShowContactModal(true);
                  }}
                  className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Contact
                </button>
              </div>
              {callableContacts.length === 0 && !isUnsavedCallbackDestination ? (
                <div className="p-3 bg-amber-950/40 border border-amber-800/60 rounded-lg text-amber-300 text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">No contacts registered</p>
                      <p className="text-[11px] text-amber-400/80">Company policy requires selecting a verified contact before dialing.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeContactDropdown();
                      setReturnToCallModal(true);
                      setShowCallModal(false);
                      setShowContactModal(true);
                    }}
                    className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-xs font-semibold cursor-pointer"
                  >
                    + Add Verified Contact First
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    role="combobox"
                    aria-controls="recipient-contact-listbox"
                    aria-expanded={contactDropdownOpen}
                    aria-haspopup="listbox"
                    onClick={() => {
                      if (contactDropdownOpen) {
                        closeContactDropdown();
                      } else {
                        setContactSearch('');
                        setHighlightedIndex(0);
                        setContactDropdownOpen(true);
                      }
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 hover:border-zinc-700 focus:border-emerald-500/60 rounded-lg px-2.5 py-2.5 text-left text-zinc-200 flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <span className={`truncate ${callDestination ? 'text-zinc-200' : 'text-zinc-500'}`}>
                      {selectedLabel}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${contactDropdownOpen ? 'rotate-180 text-emerald-400' : ''}`}
                    />
                  </button>

                  {contactDropdownOpen && (
                    <div className="mt-1 bg-zinc-950 border border-zinc-700 rounded-xl shadow-2xl overflow-hidden">
                      <div className="p-2 border-b border-zinc-800 flex items-center gap-2 bg-zinc-900/70">
                        <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                        <input
                          type="text"
                          autoFocus
                          value={contactSearch}
                          onChange={(e) => {
                            setContactSearch(e.target.value);
                            setHighlightedIndex(0);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              closeContactDropdown();
                            } else if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setHighlightedIndex((prev) =>
                                filteredContacts.length > 0 ? Math.min(prev + 1, filteredContacts.length - 1) : 0
                              );
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setHighlightedIndex((prev) => Math.max(prev - 1, 0));
                            } else if (e.key === 'Enter') {
                              e.preventDefault();
                              const target = filteredContacts[highlightedIndex] || filteredContacts[0];
                              if (target) handleSelectRecipient(target.phone);
                            }
                          }}
                          placeholder="Search by name, phone, company, or email..."
                          className="w-full bg-transparent text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
                        />
                        {contactSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setContactSearch('');
                              setHighlightedIndex(0);
                            }}
                            aria-label="Clear contact search"
                            className="text-zinc-500 hover:text-zinc-200 p-0.5 rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div id="recipient-contact-listbox" role="listbox" className="max-h-56 overflow-y-auto py-1">
                        {isUnsavedCallbackDestination &&
                          (!contactSearch.trim() ||
                            callDestination.toLowerCase().includes(contactSearch.trim().toLowerCase()) ||
                            (contactSearch.replace(/\D/g, '').length > 0 &&
                              callDestination.replace(/\D/g, '').includes(contactSearch.replace(/\D/g, '')))) && (
                            <button
                              type="button"
                              role="option"
                              aria-selected={true}
                              onClick={() => handleSelectRecipient(callDestination)}
                              className="w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 bg-amber-950/30 hover:bg-amber-900/40 text-amber-200 border-b border-zinc-800/80 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="font-mono font-medium truncate">{callDestination}</div>
                                <div className="text-[10px] text-amber-300/80">Callback Number (Unsaved Caller)</div>
                              </div>
                              <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            </button>
                          )}

                        {filteredContacts.length === 0 ? (
                          <div className="px-3 py-5 text-center space-y-2">
                            <p className="text-xs text-zinc-400">
                              No contacts match &ldquo;{contactSearch.trim()}&rdquo;
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                closeContactDropdown();
                                setReturnToCallModal(true);
                                setShowCallModal(false);
                                setShowContactModal(true);
                              }}
                              className="text-[11px] text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" /> Add New Contact
                            </button>
                          </div>
                        ) : (
                          filteredContacts.map((c, idx) => {
                            const isSelected = c.phone === callDestination;
                            const isHighlighted = idx === highlightedIndex;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                onClick={() => handleSelectRecipient(c.phone)}
                                className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-emerald-600/20 text-white'
                                    : isHighlighted
                                      ? 'bg-zinc-800/80 text-white'
                                      : 'text-zinc-200 hover:bg-zinc-800/60'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium">
                                    <span>{c.name}</span>
                                    <span className="text-zinc-400 font-mono font-normal"> ({c.phone})</span>
                                  </div>
                                  {c.company && (
                                    <div className="text-[10px] text-zinc-400 truncate">{c.company}</div>
                                  )}
                                </div>
                                {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                              </button>
                            );
                          })
                        )}
                      </div>

                      {contactSearch.trim() && (
                        <div className="px-3 py-1.5 border-t border-zinc-800 bg-zinc-900/60 text-[10px] text-zinc-500 flex items-center justify-between">
                          <span>
                            Showing {filteredContacts.length} of {callableContacts.length} contacts
                          </span>
                          <span>Enter to select • Esc to close</span>
                        </div>
                      )}
                    </div>
                  )}

                  {isUnsavedCallbackDestination && (
                    <p className="text-[11px] text-amber-300/90">
                      Calling back unsaved number <span className="font-mono">{callDestination}</span>. You can save them as an enquiry anytime from Calls or + Add Contact.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* In-Browser Mode Banner */}
            {callMode === 'browser' && (
              <div className="p-3.5 bg-gradient-to-br from-emerald-950/40 to-teal-950/20 border border-emerald-800/50 rounded-xl space-y-2 text-xs text-emerald-300">
                <div className="flex items-center gap-2 font-bold text-white">
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                  <span>Direct In-Browser Voice Calling (WebRTC)</span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  You will speak and listen directly through your computer headset or microphone. Plivo dials the customer&apos;s phone from <span className="font-mono text-emerald-400 font-semibold">{numbers.find((n) => n.id === callFromNumber)?.e164 || numbers[0]?.e164 || 'your active line'}</span> and connects them live to your browser.
                </p>
                <div className="flex items-center gap-2 pt-1 text-[11px] text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Zero Mobile Charges • Single-Leg Cost{callRecord ? ' • Cloud 2-Way Recording' : ''}</span>
                </div>
              </div>
            )}

            {/* Phone-to-Phone Bridge Fields */}
            {callMode === 'bridge' && (
              <div className="p-3.5 bg-indigo-950/40 border border-indigo-800/60 rounded-xl space-y-2">
                <div className="flex items-center gap-1.5 text-indigo-300 font-semibold text-xs">
                  <PhoneCall className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Staff Contact for Mobile Bridge</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Select a sales staff member, then enter their mobile number manually below.
                </p>
                <select
                  aria-label="Select a sales staff member"
                  value={selectedBridgeStaffId}
                  onChange={(e) => {
                    const staffId = e.target.value;
                    setSelectedBridgeStaffId(staffId);
                    const selectedStaff = salesStaff.find((member) => member.id === staffId);
                    if (selectedStaff?.phone) setCallForwardTo(selectedStaff.phone);
                  }}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 text-xs focus:border-indigo-500"
                >
                  <option value="">-- Select sales staff (optional) --</option>
                  {salesStaff.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Staff mobile number"
                  placeholder="Enter mobile number, e.g. +919876543210"
                  value={callForwardTo}
                  onChange={(e) => setCallForwardTo(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-zinc-200 text-xs font-mono focus:border-indigo-500"
                />
                {!callForwardTo && (
                  <p className="text-[11px] text-amber-400">
                    * Enter your mobile phone number above so Plivo can ring your phone to bridge the call.
                  </p>
                )}
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Plivo calls your staff mobile phone first. As soon as you answer, it dials the recipient contact and connects both parties.
                </p>
              </div>
            )}

            <label className="flex items-center justify-between pt-2">
              <span className="text-zinc-300">Record Call</span>
              <input
                type="checkbox"
                checked={callRecord}
                onChange={(e) => {
                  setCallRecord(e.target.checked);
                  if (!e.target.checked) setCallTranscribe(false);
                }}
                className="rounded bg-zinc-950 border-zinc-800 text-emerald-600"
              />
            </label>

            <label className="flex items-center justify-between">
              <span className="text-zinc-300">Transcribe Audio & Generate Itinerary{!callRecord && <span className="ml-2 text-xs text-zinc-500">Requires recording</span>}</span>
              <input
                type="checkbox"
                checked={callRecord && callTranscribe}
                disabled={!callRecord}
                onChange={(e) => setCallTranscribe(e.target.checked)}
                className="rounded bg-zinc-950 border-zinc-800 text-emerald-600"
              />
            </label>

            <div className="flex justify-end gap-3 pt-3 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  closeContactDropdown();
                  setShowCallModal(false);
                }}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-xs"
              >
                Cancel
              </button>

              {callMode === 'browser' ? (
                <button
                  type="button"
                  onClick={handleStartBrowserCall}
                  disabled={webPhoneStatus === 'logging_in' || !callDestination}
                  className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-lg text-xs font-bold shadow-lg shadow-emerald-600/25 flex items-center gap-2 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Mic className="w-4 h-4" />
                  <span>Start In-Browser Call (Connect Mic)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePlaceCall}
                  disabled={callLoading || !callDestination || !callForwardTo}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold shadow-lg shadow-indigo-600/25 flex items-center gap-2 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <PhoneCall className={`w-4 h-4 ${callLoading ? 'animate-pulse' : ''}`} />
                  <span>{callLoading ? 'Initiating Call...' : 'Dial via Mobile Bridge'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
