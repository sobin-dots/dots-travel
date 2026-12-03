'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Phone,
  Compass,
  Building2,
  BookUser,
  Inbox,
  UserCheck,
  Users,
  MessageSquare,
  Mic,
  Hash,
  Settings,
  Shield,
  Sparkles,
  TrendingUp,
  Megaphone,
  X,
  Bell,
} from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';

export function ConsoleSidebar() {
  const pathname = usePathname();
  const {
    calls,
    leadsList,
    suppliersList,
    contactsList,
    staffList,
    recordings,
    numbers,
    isMobileMenuOpen,
    setIsMobileMenuOpen,
    incomingCall,
    webPhoneStatus,
    currentOrg,
    currentUser,
  } = useConsole();

  const role = currentOrg?.role?.toLowerCase();
  const isSalesStaff = !role || role === 'sales' || role === 'operator';

  const navItems = [
    { href: '/console', label: 'Overview', icon: Activity, exact: true },
    ...(currentOrg?.role && currentOrg.role !== 'viewer'
      ? [{ href: '/console/sales-cockpit', label: 'Sales Cockpit', icon: TrendingUp }]
      : []),
    ...(currentOrg?.role === 'owner' || currentOrg?.role === 'admin'
      ? [{
          href: '/console/calls',
          label: 'Calls',
          icon: Phone,
          badge: calls.filter((c) => c.status === 'in-progress').length || undefined,
        }]
      : []),
    { href: '/console/leads', label: 'Leads & Itineraries', icon: Compass, count: leadsList.length },
    // { href: '/console/enquiries', label: 'Lead Inbox', icon: Inbox },
    ...(!isSalesStaff ? [{ href: '/console/suppliers', label: 'Suppliers', icon: Building2, count: suppliersList.length }] : []),
    ...(!isSalesStaff ? [{ href: '/console/contacts', label: 'Enquiries', icon: BookUser, count: contactsList.length }] : []),
    ...(currentOrg?.role && currentOrg.role !== 'viewer'
      ? [{ href: '/console/assigned-to-me', label: 'Assigned to me', icon: UserCheck, count: contactsList.filter((c) => c.assignedToId === currentUser?.id).length }]
      : []),
    { href: '/console/notifications', label: 'Notifications', icon: Bell },
    ...(currentOrg?.role === 'owner' || currentOrg?.role === 'admin' ? [{ href: '/console/users', label: 'Staff Team', icon: Users, count: staffList.length }] : []),
    { href: '/console/recordings', label: 'Recordings', icon: Mic, count: recordings.length },
    ...(!isSalesStaff
      ? [
          {
            href: '/console/settings',
            label: 'Settings',
            icon: Settings,
            subItems: [
              { href: '/console/settings', label: 'Platform & BYOK', exact: true },
              { href: '/console/settings/itinerary-rules', label: 'Itinerary Rules', icon: Sparkles },
              { href: '/console/settings/lead-intake', label: 'Lead Intake', icon: BookUser },
              { href: '/console/settings/meta-ads', label: 'Meta Ads', icon: Megaphone },
            ],
          },
          { href: '/console/audit', label: 'Audit Log', icon: Shield },
        ]
      : []),
  ];

  const renderNavList = (isMobile = false) => (
    <nav className="space-y-1">
      {navItems.map((item) => {
        const Icon = item.icon;

        if (item.subItems) {
          const isDomainActive = pathname.startsWith('/console/settings');
          return (
            <div key={item.href} className="space-y-0.5">
              <Link
                href={item.href}
                onClick={() => {
                  if (isMobile) setIsMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition ${isDomainActive && pathname === '/console/settings'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDomainActive
                    ? 'text-zinc-200 bg-zinc-800/50'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                  }`}
              >
                <div className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </div>
              </Link>

              {/* Sub-menu items under Settings domain */}
              <div className="pl-6 space-y-0.5 border-l border-zinc-800/80 ml-4 my-1">
                {item.subItems.map((sub) => {
                  const isSubActive = sub.exact ? pathname === sub.href : pathname.startsWith(sub.href);
                  const SubIcon = sub.icon;
                  return (
                    <Link
                      key={sub.href}
                      href={sub.href}
                      onClick={() => {
                        if (isMobile) setIsMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[11px] font-medium transition ${isSubActive
                        ? 'bg-indigo-600 text-white shadow-sm font-semibold'
                        : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200'
                        }`}
                    >
                      <div className="flex items-center gap-2">
                        {SubIcon && <SubIcon className="w-3 h-3 text-indigo-400 shrink-0" />}
                        <span>{sub.label}</span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        }

        const isActive = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(item.href + '/');

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => {
              if (isMobile) setIsMobileMenuOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition ${isActive
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
              }`}
          >
            <div className="flex items-center gap-2.5">
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </div>
            {item.badge && (
              <span className="bg-emerald-500 text-white text-[10px] px-1.5 py-0.2 rounded-full font-bold animate-pulse">
                {item.badge}
              </span>
            )}
            {item.count !== undefined && !item.badge && (
              <span className="text-[10px] text-zinc-500">{item.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  const renderUserBadge = () => (
    <div className="p-2.5 bg-zinc-900/70 border border-zinc-800 rounded-lg text-[11px] flex items-center gap-2.5">
      <div className="w-7 h-7 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 flex items-center justify-center font-bold text-xs shrink-0 uppercase">
        {(currentUser?.name || currentUser?.email || 'U').slice(0, 1)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold text-white truncate">
            {currentUser?.name || currentUser?.email || 'Signed in user'}
          </span>
          {currentOrg?.role && (
            <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[9px] text-zinc-300 uppercase font-semibold shrink-0">
              {currentOrg.role}
            </span>
          )}
        </div>
        {currentUser?.email && (
          <span className="text-[10px] text-zinc-400 font-mono truncate block">
            {currentUser.email}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden md:flex w-60 border-r border-zinc-800/80 bg-zinc-900/30 p-4 space-y-1 shrink-0 flex-col justify-between">
        {renderNavList(false)}

        <div className="space-y-2">
          {renderUserBadge()}

          <div className="p-2.5 bg-emerald-950/40 border border-emerald-500/30 rounded-lg text-[11px] flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${incomingCall
                  ? 'bg-emerald-400 animate-ping'
                  : webPhoneStatus === 'connected'
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-emerald-400'
                  }`}
              />
              <div className="min-w-0">
                <span className="font-semibold text-white block truncate">
                  {incomingCall ? 'Incoming Call...' : webPhoneStatus === 'connected' ? 'Call in Progress' : 'Inbound Ready'}
                </span>
                <span className="text-[10px] text-zinc-400 font-mono truncate block">
                  {numbers[0]?.e164 || 'Live Line'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-bold shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              LIVE
            </div>
          </div>

          <div className="p-3 bg-zinc-950/60 border border-zinc-800/80 rounded-lg text-[11px] text-zinc-400 space-y-1">
            <div className="font-semibold text-zinc-300">Carrier Security</div>
            <div>HMAC-SHA256 V3: Active</div>
            <div>AES-256-GCM Vault: Locked</div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer & Backdrop */}
      {isMobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <div
            onClick={() => setIsMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-sm transition-opacity"
          />

          {/* Drawer */}
          <aside className="relative w-72 max-w-[85vw] bg-zinc-900 border-r border-zinc-800 p-4 space-y-4 flex flex-col justify-between shadow-2xl z-10 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-zinc-800">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-md bg-indigo-600 flex items-center justify-center font-bold text-xs text-white">
                    P
                  </div>
                  <span className="font-bold text-xs text-white">Plivo Console</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="p-1 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {renderNavList(true)}
            </div>

            <div className="space-y-2">
              {renderUserBadge()}

              <div className="p-2.5 bg-emerald-950/40 border border-emerald-500/30 rounded-lg text-[11px] flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${incomingCall
                      ? 'bg-emerald-400 animate-ping'
                      : webPhoneStatus === 'connected'
                        ? 'bg-emerald-400 animate-pulse'
                        : 'bg-emerald-400'
                      }`}
                  />
                  <div className="min-w-0">
                    <span className="font-semibold text-white block truncate">
                      {incomingCall ? 'Incoming Call...' : webPhoneStatus === 'connected' ? 'Call in Progress' : 'Inbound Ready'}
                    </span>
                    <span className="text-[10px] text-zinc-400 font-mono truncate block">
                  {numbers[0]?.e164 || 'Live Line'}
                </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-bold shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </div>
              </div>


            </div>
          </aside>
        </div>
      )}
    </>
  );
}
