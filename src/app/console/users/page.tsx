'use client';

import React, { useState } from 'react';
import { Pencil, Trash2, Users, UserPlus } from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';

export default function UsersPage() {
  const {
    staffList,
    currentUser,
    currentOrg,
    setShowStaffModal,
    currentOrg,
    authFetch,
    fetchData,
  } = useConsole();
  const [editingMember, setEditingMember] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState('sales');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canManageStaff = currentOrg?.role === 'owner' || currentOrg?.role === 'admin';

  const startEditing = (member: any) => {
    setEditingMember(member);
    setEditName(member.name);
    setEditEmail(member.email);
    setEditRole(member.role === 'admin' ? 'admin' : 'sales');
    setError('');
  };

  const saveMember = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingMember || saving) return;
    setSaving(true);
    setError('');
    try {
      const response = await authFetch(`/api/v1/users/${editingMember.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim(), email: editEmail.trim(), role: editRole }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not update staff member');
      setEditingMember(null);
      await fetchData();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update staff member');
    } finally {
      setSaving(false);
    }
  };

  const removeMember = async (member: any) => {
    if (!window.confirm(`Remove ${member.name} from this staff team? Their account and history will be retained.`)) return;
    setError('');
    try {
      const response = await authFetch(`/api/v1/users/${member.id}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not remove staff member');
      await fetchData();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove staff member');
    }
  };

  const canManageStaff = currentOrg?.role === 'owner' || currentOrg?.role === 'admin';

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-400 shrink-0" />
            Staff Team Management
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Admins can provision staff members who can log in with their own accounts to make calls and handle operations.
          </p>
        </div>
        {canManageStaff && (
          <button
            type="button"
            onClick={() => setShowStaffModal(true)}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 shadow-md transition self-start sm:self-auto"
          >
            <UserPlus className="w-3.5 h-3.5" /> Add Staff Member
          </button>
        )}
      </div>

      <div className="bg-zinc-900/40 border border-zinc-800/80 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="bg-zinc-900/80 border-b border-zinc-800 text-zinc-400 font-medium">
              <tr>
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Account Status</th>
                <th className="py-3 px-4">Joined Date</th>
                <th className="py-3 px-4">Last Login</th>
                {canManageStaff && <th className="py-3 px-4">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
              {staffList.length === 0 ? (
                <tr>
                  <td colSpan={canManageStaff ? 6 : 5} className="py-8 text-center text-zinc-500">
                    No staff members registered.
                  </td>
                </tr>
              ) : (
                staffList.map((member) => (
                  <tr key={member.id} className="hover:bg-zinc-800/30 transition">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-zinc-100 flex items-center gap-2">
                        <span>{member.name}</span>
                        {currentUser?.email === member.email && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-950 text-indigo-400 border border-indigo-800/60 font-mono">
                            You
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono mt-0.5">{member.email}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                          member.role === 'owner' || member.role === 'admin'
                            ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                            : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                        }`}
                      >
                        {member.role === 'operator' ? 'sales' : member.role}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="px-2 py-0.5 rounded text-[10px] bg-zinc-800 text-zinc-300 font-medium capitalize">
                        {member.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-zinc-400">
                      {new Date(member.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-500">
                      {member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString() : 'Never logged in'}
                    </td>
                    {canManageStaff && (
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => startEditing(member)} disabled={member.role === 'owner' && currentOrg?.role !== 'owner'} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40" aria-label={`Edit ${member.name}`}>
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button type="button" onClick={() => removeMember(member)} disabled={member.id === currentUser?.id || member.role === 'owner'} className="inline-flex items-center gap-1 rounded border border-rose-900/70 px-2 py-1 text-rose-300 hover:bg-rose-950/50 disabled:opacity-40" aria-label={`Remove ${member.name}`}>
                            <Trash2 className="h-3 w-3" /> Remove
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}

      {editingMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={saveMember} className="w-full max-w-md space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h3 className="text-lg font-semibold text-white">Edit staff member</h3>
            <label className="block text-xs text-zinc-400">Full name
              <input required minLength={2} maxLength={100} value={editName} onChange={(event) => setEditName(event.target.value)} className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2.5 text-sm text-white" />
            </label>
            <label className="block text-xs text-zinc-400">Work email
              <input required type="email" maxLength={254} value={editEmail} onChange={(event) => setEditEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2.5 text-sm text-white" />
            </label>
            <label className="block text-xs text-zinc-400">Role
              <select value={editRole} onChange={(event) => setEditRole(event.target.value)} className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2.5 text-sm text-white">
                <option value="sales">Sales / Staff</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
            <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
              <button type="button" onClick={() => setEditingMember(null)} className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-200">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save changes'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
