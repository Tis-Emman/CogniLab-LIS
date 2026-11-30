'use client';

import { useState, useEffect } from 'react';
import { Plus, Edit2, Trash2, Lock, Shield, Loader, PenLine, AlertTriangle, CheckCircle2, Save, KeyRound, Eye, EyeOff, X, Check, XCircle, Wand2, Copy } from 'lucide-react';
import { fetchUsers, updateUser, logActivity } from '@/lib/database';
import { roleLabel } from '@/lib/roles';
import { createStaffAccount, deleteStaffAccount, resetStaffPassword } from '@/lib/adminApi';
import { useAuth } from '@/lib/authContext';
import { ADMIN_DEPARTMENT, LAB_DEPARTMENTS, isValidDepartment } from '@/config/constants';
import SignatureUpload from '@/components/SignatureUpload';
import {
  CREDENTIALS, cleanNameInput, credentialsIn, formatLicense, generatePassword, isValidEmail,
  isValidLicense, licenseExpiryStatus, licenseInput, passwordProblem, printedName, tidyName, LICENSE_DIGITS,
} from '@/lib/userInput';
import {
  PathologistSettings, fetchPathologist, fetchSignatureImages, fetchSignatureStatus,
  removeUserSignature, saveUserSignature, savePathologist,
} from '@/lib/signatures';
import { useBusy } from '@/components/BusyProvider';

type Role = 'member' | 'senior_medtech' | 'admin' | 'doctor';

interface User {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  department: string;
  status: 'active' | 'inactive';
  join_date: string;
  last_login: string | null;
  encryption_key: string;
  signatory_name?: string | null;
  license_no?: string | null;
  license_expiry?: string | null;
  signature_file?: string | null;
}

const isStaffRole = (r: string) => r === 'member' || r === 'senior_medtech';

/** The department a role starts with when the role is changed. */
const departmentForRole = (role: Role, current: string) => {
  if (role === 'admin') return ADMIN_DEPARTMENT;
  if (isStaffRole(role)) return (LAB_DEPARTMENTS as readonly string[]).includes(current) ? current : '';
  return current;
};

const EMPTY_FORM = {
  full_name: '',
  email: '',
  role: 'member' as Role,
  department: '',
  signatory_name: '',
  license_no: '',
  license_expiry: '',
  /** Credentials ticked for the printed name */
  credentials: ['RMT'] as string[],
  /** True once the printed name was typed by hand (then it isn't auto-filled anymore) */
  printedEdited: false,
};

const fmtDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit', timeZone: 'Asia/Manila' }) : '';

export default function UserManagementPage() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const { user: me } = useAuth();
  const runBusy = useBusy();
  const [tempPassword, setTempPassword] = useState('');
  const [showTempPassword, setShowTempPassword] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formData, setFormData] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Signatures (migration 016): user_id -> date uploaded
  const [sigStatus, setSigStatus] = useState<Record<string, string>>({});
  const [sigSetupError, setSigSetupError] = useState<string | null>(null);
  // Signature in the open form: the current image, and whether it was changed
  const [formSig, setFormSig] = useState<{ image: string | null; legacy: string | null; changed: boolean; loading: boolean }>(
    { image: null, legacy: null, changed: false, loading: false },
  );

  // Pathologist (printed on every report)
  const [pathologist, setPathologist] = useState<PathologistSettings | null>(null);
  const [pathForm, setPathForm] = useState<{ name: string; license: string; image: string | null; imageChanged: boolean }>(
    { name: '', license: '', image: null, imageChanged: false },
  );
  const [pathSaving, setPathSaving] = useState(false);
  const [pathMessage, setPathMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Reset password (temporary password; changed on next sign-in)
  const [resetFor, setResetFor] = useState<User | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    loadUsers();
    loadPathologist();
  }, []);

  const loadUsers = async () => {
    setLoading(true);
    const [data, sig] = await Promise.all([fetchUsers(), fetchSignatureStatus()]);
    setUsers(data);
    setSigStatus(sig.status);
    setSigSetupError(sig.error ?? null);
    setLoading(false);
  };

  const loadPathologist = async () => {
    const { pathologist: p } = await fetchPathologist();
    setPathologist(p);
    setPathForm({ name: p.name, license: p.license, image: p.signatureImage, imageChanged: false });
  };

  // ── Live input checks ─────────────────────────────────────────────────────
  const emailIssue = (v: string): string | null => {
    const e = v.trim().toLowerCase();
    if (!e) return 'Email is required';
    if (!isValidEmail(e)) return 'Enter a valid email, e.g. name@cognilab.com';
    const other = users.find((u) => u.email?.toLowerCase() === e && u.id !== editingId);
    return other ? `Already used by ${other.full_name}` : null;
  };
  const licenseIssue = (v: string): string | null => {
    if (!v) return null; // optional, but warned about in the users list
    if (!isValidLicense(v)) return `The PRC license number has ${LICENSE_DIGITS} digits (you entered ${v.length})`;
    const other = users.find((u) => u.license_no === v && u.id !== editingId);
    return other ? `Already used by ${other.full_name}` : null;
  };
  /** Full name changes keep the printed name in step until it's edited by hand */
  const setFullName = (full_name: string) =>
    setFormData((f) => ({ ...f, full_name, signatory_name: f.printedEdited ? f.signatory_name : printedName(full_name, f.credentials) }));
  const toggleCredential = (c: string) =>
    setFormData((f) => {
      const credentials = f.credentials.includes(c) ? f.credentials.filter((x) => x !== c) : CREDENTIALS.filter((x) => x === c || f.credentials.includes(x));
      return { ...f, credentials, signatory_name: f.printedEdited ? f.signatory_name : printedName(f.full_name, credentials) };
    });

  const validateForm = () => {
    const newErrors: Record<string, string> = {};
    if (!tidyName(formData.full_name)) newErrors.full_name = 'Full name is required';
    const emailProblem = emailIssue(formData.email);
    if (emailProblem) newErrors.email = emailProblem;
    const licenseProblem = licenseIssue(formData.license_no);
    if (isStaffRole(formData.role) && licenseProblem) newErrors.license_no = licenseProblem;
    if (!formData.department.trim()) newErrors.department = 'Department is required';
    else if (!isValidDepartment(formData.role, formData.department)) newErrors.department = 'Choose a department from the list';
    const pwProblem = !editingId ? passwordProblem(tempPassword) : null;
    if (pwProblem) newErrors.tempPassword = pwProblem;
    if (editingId && editingId === me?.id) {
      const original = users.find((u) => u.id === editingId);
      if (original && original.role !== formData.role) newErrors.role = "You can't change your own role";
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  /** Saves (or removes) the signature in the form for this user. */
  const applySignature = async (userId: string, name: string, hadUpload: boolean) => {
    if (!formSig.changed) return;
    if (formSig.image) {
      const { error } = await saveUserSignature(userId, formSig.image, me, name);
      if (error) throw new Error(`The user was saved, but the signature was not: ${error}`);
    } else if (hadUpload) {
      const { error } = await removeUserSignature(userId, me, name);
      if (error) throw new Error(`The user was saved, but the signature was not removed: ${error}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setSubmitting(true);
    setPageError(null);
    const staff = isStaffRole(formData.role);
    try {
      if (editingId) {
        // Email is the login and can't be changed here (it would break the sign-in)
        await updateUser(editingId, {
          full_name: tidyName(formData.full_name),
          role: formData.role,
          department: formData.department,
          ...(staff
            ? {
                signatory_name: formData.signatory_name.trim() || null,
                license_no: formData.license_no || null,
                license_expiry: formData.license_expiry || null,
                // A new upload (or removal) replaces the old public file
                ...(formSig.changed ? { signature_file: null } : {}),
              }
            : {}),
        });
        if (staff) await applySignature(editingId, formData.full_name.trim(), !!sigStatus[editingId]);
        setNotice(`${formData.full_name.trim()} updated.`);
      } else {
        // Creates the login too (temporary password, changed on first sign-in)
        const res = await createStaffAccount({
          full_name: tidyName(formData.full_name),
          email: formData.email.trim().toLowerCase(),
          role: formData.role,
          department: formData.department,
          password: tempPassword,
        });
        const newId: string | undefined = res?.user?.id;
        if (staff && newId) {
          if (formData.signatory_name.trim() || formData.license_no || formData.license_expiry) {
            await updateUser(newId, {
              signatory_name: formData.signatory_name.trim() || null,
              license_no: formData.license_no || null,
              license_expiry: formData.license_expiry || null,
            });
          }
          await applySignature(newId, formData.full_name.trim(), false);
        }
        setNotice(`${formData.full_name.trim()} can now sign in with ${formData.email.trim().toLowerCase()} and the temporary password. They'll be asked to change it on first sign-in.`);
      }
      await loadUsers();
      resetForm();
    } catch (error: any) {
      console.error('Error saving user:', error);
      setPageError(error?.message || 'Could not save the user.');
      await loadUsers();
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setFormData(EMPTY_FORM);
    setFormSig({ image: null, legacy: null, changed: false, loading: false });
    setErrors({});
    setShowForm(false);
    setEditingId(null);
    setTempPassword('');
  };

  const handleEdit = async (user: User) => {
    setFormData({
      full_name: user.full_name,
      email: user.email,
      role: user.role,
      department: user.role === 'admin' ? ADMIN_DEPARTMENT : user.department || '',
      signatory_name: user.signatory_name || '',
      license_no: user.license_no || '',
      license_expiry: user.license_expiry || '',
      credentials: credentialsIn(user.signatory_name),
      printedEdited: !!user.signatory_name && user.signatory_name !== printedName(user.full_name, credentialsIn(user.signatory_name)),
    });
    setErrors({});
    setEditingId(user.id);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (isStaffRole(user.role)) {
      setFormSig({ image: null, legacy: user.signature_file || null, changed: false, loading: true });
      const { images } = await fetchSignatureImages([user.id]);
      setFormSig({ image: images[user.id] || null, legacy: user.signature_file || null, changed: false, loading: false });
    } else {
      setFormSig({ image: null, legacy: null, changed: false, loading: false });
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this user and their login? They will no longer be able to sign in.')) return;
    return await runBusy("Deleting user…", async () => {
      try {
        await deleteStaffAccount(id); // removes the profile AND the login
        setPageError(null);
      } catch (err: any) {
        setPageError(err.message);
      }
      await loadUsers();
    });
  };

  const openReset = (u: User) => {
    setResetFor(u);
    setResetPassword('');
    setShowResetPassword(false);
    setResetError(null);
  };

  const submitReset = async () => {
    if (!resetFor) return;
    const pwIssue = passwordProblem(resetPassword);
    if (pwIssue) { setResetError(`Temporary password: ${pwIssue.toLowerCase()}.`); return; }
    setResetBusy(true);
    setResetError(null);
    try {
      await resetStaffPassword(resetFor.id, resetPassword);
      await logActivity({
        user_id: me?.id,
        user_name: me?.full_name || 'Unknown User',
        encryption_key: me?.encryption_key || '',
        action: 'edit',
        resource: `User - ${resetFor.full_name}`,
        resource_type: 'User Account',
        description: `Reset the password of ${resetFor.full_name} (${roleLabel(resetFor.role)}) to a temporary one`,
      });
      setNotice(`${resetFor.full_name}'s password was reset. Give them the temporary password privately; they'll be asked to choose a new one when they sign in.`);
      setResetFor(null);
      setResetPassword('');
    } catch (err: any) {
      setResetError(err?.message || 'The password could not be reset.');
    } finally {
      setResetBusy(false);
    }
  };

  const savePathologistForm = async () => {
    if (!pathForm.name.trim()) { setPathMessage({ ok: false, text: 'The pathologist name is required.' }); return; }
    setPathSaving(true);
    setPathMessage(null);
    const { error } = await savePathologist(
      { name: pathForm.name, license: pathForm.license, ...(pathForm.imageChanged ? { signatureImage: pathForm.image } : {}) },
      me,
    );
    setPathSaving(false);
    if (error) { setPathMessage({ ok: false, text: error }); return; }
    setPathMessage({ ok: true, text: 'Pathologist saved. New reports will use these details.' });
    await loadPathologist();
  };

  const memberCount = users.filter((u) => u.role === 'member').length;
  const seniorCount = users.filter((u) => u.role === 'senior_medtech').length;
  const staffUsers = users.filter((u) => isStaffRole(u.role));
  const missingSignatures = staffUsers.filter((u) => !sigStatus[u.id]).length;
  const reviewDepartments = users.filter((u) => u.role !== 'doctor' && !isValidDepartment(u.role, u.department)).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <Loader className="w-8 h-8 text-[#3B6255] animate-spin" />
      </div>
    );
  }

  const inputCls = (err?: string) =>
    `w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-[#3B6255] text-gray-800 bg-white ${err ? 'border-red-500' : 'border-gray-300'}`;
  const deptOptions: string[] = formData.role === 'admin' ? [ADMIN_DEPARTMENT] : isStaffRole(formData.role) ? [...LAB_DEPARTMENTS] : [];
  const deptIsLegacy = !!formData.department && deptOptions.length > 0 && !deptOptions.includes(formData.department);

  return (
    <div className="space-y-8">
      {pageError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm flex justify-between gap-4">
          <span className="inline-flex items-start gap-2"><XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{pageError}</span></span>
          <button onClick={() => setPageError(null)} className="font-bold" aria-label="Dismiss"><X className="w-4 h-4 flex-shrink-0" /></button>
        </div>
      )}
      {notice && (
        <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm flex justify-between gap-4">
          <span className="inline-flex items-start gap-2"><CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{notice}</span></span>
          <button onClick={() => setNotice(null)} className="font-bold" aria-label="Dismiss"><X className="w-4 h-4 flex-shrink-0" /></button>
        </div>
      )}
      {sigSetupError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-3 text-sm">
          <AlertTriangle className="w-4 h-4 inline -mt-0.5 mr-1" />{sigSetupError}
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-800">User Management</h1>
          <p className="text-gray-600 text-sm mt-1">Manage system users, departments and report signatures</p>
        </div>
        <button
          onClick={() => {
            if (showForm) resetForm();
            else { resetForm(); setShowForm(true); }
          }}
          className="px-6 py-3 bg-gradient-to-r from-[#3B6255] to-green-900 text-white rounded-lg hover:shadow-lg transition font-semibold flex items-center gap-2"
        >
          {showForm ? <><X className="w-5 h-5" /> Cancel</> : <><Plus className="w-5 h-5" /> Add User</>}
        </button>
      </div>

      {/* User Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="bg-white rounded-lg shadow-lg p-6 border-l-4 border-[#3B6255]">
          <h3 className="text-sm font-semibold text-gray-700 mb-2">Total Users</h3>
          <p className="text-3xl font-bold text-[#3B6255]">{users.length}</p>
        </div>
        <div className="bg-white rounded-lg shadow-lg p-6 border-l-4 border-green-600">
          <h3 className="text-sm font-semibold text-gray-700 mb-2">MedTechs</h3>
          <p className="text-3xl font-bold text-green-600">{memberCount}</p>
        </div>
        <div className="bg-white rounded-lg shadow-lg p-6 border-l-4 border-blue-600">
          <h3 className="text-sm font-semibold text-gray-700 mb-2">Senior MedTechs</h3>
          <p className="text-3xl font-bold text-blue-600">{seniorCount}</p>
        </div>
        <div className={`bg-white rounded-lg shadow-lg p-6 border-l-4 ${missingSignatures || reviewDepartments ? 'border-amber-500' : 'border-gray-300'}`}>
          <h3 className="text-sm font-semibold text-gray-700 mb-2">Needs Attention</h3>
          <p className="text-sm text-gray-700">{missingSignatures} MedTech(s) without an uploaded signature</p>
          <p className="text-sm text-gray-700">{reviewDepartments} department(s) to review</p>
        </div>
      </div>

      {/* Add/Edit User Form */}
      {showForm && (
        <div className="bg-white rounded-lg shadow-lg p-8 border-l-4 border-[#3B6255]">
          <h2 className="text-2xl font-bold text-gray-800 mb-6">
            {editingId ? 'Edit User' : 'Add New User'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.full_name}
                  onChange={(e) => setFullName(cleanNameInput(e.target.value))}
                  onBlur={() => setFullName(tidyName(formData.full_name))}
                  className={inputCls(errors.full_name)}
                  placeholder="e.g. Ryza R. Alvaran"
                  autoComplete="off"
                />
                {errors.full_name && <p className="text-red-500 text-sm mt-1">{errors.full_name}</p>}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Email <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  value={formData.email}
                  readOnly={!!editingId}
                  title={editingId ? "The email is the login and can't be changed here" : undefined}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value.replace(/\s/g, '').toLowerCase() })}
                  className={inputCls(errors.email || (!editingId && formData.email ? emailIssue(formData.email) ?? undefined : undefined))}
                  placeholder="name@cognilab.com"
                  autoComplete="off"
                />
                {(errors.email || (!editingId && formData.email && emailIssue(formData.email))) && (
                  <p className="text-red-500 text-sm mt-1">{errors.email || emailIssue(formData.email)}</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Role <span className="text-red-500">*</span>
                </label>
                <select
                  value={formData.role}
                  disabled={(!!editingId && editingId === me?.id) || formData.role === 'doctor'}
                  title={editingId && editingId === me?.id ? "You can't change your own role" : undefined}
                  onChange={(e) => {
                    const role = e.target.value as Role;
                    setFormData({ ...formData, role, department: departmentForRole(role, formData.department) });
                  }}
                  className={inputCls(errors.role)}
                >
                  <option value="member">MedTech</option>
                  <option value="senior_medtech">Senior MedTech</option>
                  <option value="admin">Administrator</option>
                  {formData.role === 'doctor' && <option value="doctor">Doctor (manage in Doctors page)</option>}
                </select>
                {errors.role && <p className="text-red-500 text-sm mt-1">{errors.role}</p>}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Department <span className="text-red-500">*</span>
                </label>
                {formData.role === 'doctor' ? (
                  <input type="text" value={formData.department} readOnly className={`${inputCls()} bg-gray-100 text-gray-600`} title="A doctor's department is their specialization (Admin → Doctors)" />
                ) : (
                  <select
                    value={formData.department}
                    disabled={formData.role === 'admin'}
                    onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                    className={`${inputCls(errors.department)} disabled:bg-gray-100 disabled:text-gray-600`}
                  >
                    {formData.role !== 'admin' && <option value="">Select department</option>}
                    {deptIsLegacy && <option value={formData.department}>{formData.department} (old value, choose from the list)</option>}
                    {deptOptions.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                )}
                {errors.department
                  ? <p className="text-red-500 text-sm mt-1">{errors.department}</p>
                  : <p className="text-xs text-gray-500 mt-1">
                      {formData.role === 'admin'
                        ? 'Administrators are always in Administration (no lab section).'
                        : formData.role === 'doctor'
                          ? 'Set from the doctor\'s specialization.'
                          : '"General Laboratory" is for MedTechs who rotate across sections.'}
                    </p>}
              </div>

              {!editingId && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Temporary Password <span className="text-red-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showTempPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={tempPassword}
                        onChange={(e) => { setTempPassword(e.target.value.replace(/\s/g, '')); setCopied(false); }}
                        placeholder="8+ characters, letters and numbers"
                        className={`${inputCls(errors.tempPassword)} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowTempPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-700"
                        aria-label={showTempPassword ? 'Hide password' : 'Show password'}
                      >
                        {showTempPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setTempPassword(generatePassword()); setShowTempPassword(true); setCopied(false); }}
                      className="px-3 rounded-lg border border-[#3B6255] text-[#3B6255] text-sm font-semibold hover:bg-[#F0F4F1] flex items-center gap-1"
                      title="Generate a strong temporary password"
                    >
                      <Wand2 className="w-4 h-4" /> Generate
                    </button>
                    <button
                      type="button"
                      disabled={!tempPassword}
                      onClick={async () => { try { await navigator.clipboard.writeText(tempPassword); setCopied(true); } catch { setCopied(false); } }}
                      className="px-3 rounded-lg border border-gray-300 text-gray-700 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1"
                      title="Copy the password"
                    >
                      {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                  {errors.tempPassword
                    ? <p className="text-red-500 text-sm mt-1">{errors.tempPassword}</p>
                    : tempPassword && passwordProblem(tempPassword)
                      ? <p className="text-amber-700 text-xs mt-1">{passwordProblem(tempPassword)}</p>
                      : <p className="text-xs text-gray-500 mt-1">Creates their login. They must change it on first sign-in.</p>}
                </div>
              )}
            </div>

            {isStaffRole(formData.role) && (
              <div className="border-t border-gray-200 pt-6">
                <h3 className="font-semibold text-gray-800 mb-1 flex items-center gap-2"><PenLine className="w-4 h-4" /> Report Signatory</h3>
                <p className="text-xs text-gray-500 mb-4">Printed on laboratory reports when this MedTech encodes or quality-checks results.</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-2">Credentials</label>
                      <div className="flex flex-wrap gap-2">
                        {CREDENTIALS.map((c) => (
                          <label key={c} className={`px-3 py-1.5 rounded-full border text-sm font-semibold cursor-pointer select-none ${formData.credentials.includes(c) ? 'bg-[#3B6255] text-white border-[#3B6255]' : 'bg-white text-gray-700 border-gray-300 hover:border-[#3B6255]'}`}>
                            <input type="checkbox" className="sr-only" checked={formData.credentials.includes(c)} onChange={() => toggleCredential(c)} />
                            {c}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-2">Printed Name (on reports)</label>
                      <input
                        type="text"
                        value={formData.signatory_name}
                        onChange={(e) => setFormData({ ...formData, signatory_name: e.target.value.replace(/\s{2,}/g, ' '), printedEdited: true })}
                        placeholder="e.g. Ryza R. Alvaran, RMT"
                        className={inputCls()}
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        {formData.printedEdited
                          ? <>Edited by hand. <button type="button" className="text-[#3B6255] font-semibold underline" onClick={() => setFormData((f) => ({ ...f, printedEdited: false, signatory_name: printedName(f.full_name, f.credentials) }))}>Use the suggested name</button></>
                          : 'Filled in from the full name and the credentials ticked above.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">PRC License No.</label>
                        <div className={`flex items-center border rounded-lg bg-white focus-within:ring-2 focus-within:ring-[#3B6255] ${errors.license_no || (formData.license_no && licenseIssue(formData.license_no)) ? 'border-red-500' : 'border-gray-300'}`}>
                          <span className="pl-3 text-sm text-gray-500 select-none">Lic. No.</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            value={formData.license_no}
                            onChange={(e) => setFormData({ ...formData, license_no: licenseInput(e.target.value) })}
                            placeholder="0012345"
                            maxLength={LICENSE_DIGITS}
                            className="w-full px-2 py-2 rounded-lg text-gray-800 bg-white outline-none tracking-wider"
                          />
                        </div>
                        {errors.license_no || (formData.license_no && licenseIssue(formData.license_no))
                          ? <p className="text-red-500 text-xs mt-1">{errors.license_no || licenseIssue(formData.license_no)}</p>
                          : <p className="text-xs text-gray-500 mt-1">{LICENSE_DIGITS} digits, from &quot;Registration No.&quot; on the PRC ID.</p>}
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">License Valid Until</label>
                        <input
                          type="date"
                          value={formData.license_expiry}
                          onChange={(e) => setFormData({ ...formData, license_expiry: e.target.value })}
                          className={inputCls()}
                        />
                        <p className={`text-xs mt-1 ${licenseExpiryStatus(formData.license_expiry) === 'expired' ? 'text-red-600' : licenseExpiryStatus(formData.license_expiry) === 'soon' ? 'text-amber-700' : 'text-gray-500'}`}>
                          {licenseExpiryStatus(formData.license_expiry) === 'expired'
                            ? 'This license has expired.'
                            : licenseExpiryStatus(formData.license_expiry) === 'soon'
                              ? 'Expires within 30 days.'
                              : 'The PRC ID is valid for 3 years. Optional.'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Signature</label>
                    {formSig.loading ? (
                      <div className="h-24 border border-gray-200 rounded-lg flex items-center justify-center text-sm text-gray-500">
                        <Loader className="w-4 h-4 animate-spin mr-2" /> Loading…
                      </div>
                    ) : (
                      <SignatureUpload
                        value={formSig.image}
                        legacyFile={formSig.changed ? null : formSig.legacy}
                        onChange={(img) => setFormSig({ ...formSig, image: img, changed: true })}
                        disabled={!!sigSetupError}
                      />
                    )}
                    {formSig.changed && <p className="text-xs text-[#3B6255] font-medium mt-1">Saved when you click {editingId ? 'Update User' : 'Add User'}.</p>}
                  </div>
                </div>
              </div>
            )}

            <div className="flex gap-4 pt-6 border-t border-gray-200">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 px-6 py-3 bg-gradient-to-r from-[#3B6255] to-green-900 text-white rounded-lg hover:shadow-lg transition font-semibold disabled:opacity-50"
              >
                {submitting ? 'Saving...' : <span className="inline-flex items-center justify-center gap-2"><Check className="w-4 h-4" />{editingId ? 'Update User' : 'Add User'}</span>}
              </button>
              <button
                type="button"
                onClick={resetForm}
                className="flex-1 px-6 py-3 border-2 border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition font-semibold"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Users Table */}
      <div className="bg-white rounded-lg shadow-lg overflow-hidden">
        <div className="px-8 py-6 border-b border-gray-200">
          <h2 className="text-2xl font-bold text-gray-800">Registered Users ({users.length})</h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b-2 border-gray-200">
              <tr>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Full Name</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Email</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Role</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Department</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Signature</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Last Login</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Audit ID</th>
                <th className="text-left py-4 px-6 font-semibold text-gray-700">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const staff = isStaffRole(user.role);
                const deptOk = user.role === 'doctor' || isValidDepartment(user.role, user.department);
                return (
                  <tr key={user.id} className="border-b border-gray-100 hover:bg-[#F0F4F1] transition">
                    <td className="py-4 px-6 font-medium text-gray-800">
                      {user.full_name}
                      {user.signatory_name && <p className="text-xs text-gray-400 font-normal">{user.signatory_name}{user.license_no ? ` · ${formatLicense(user.license_no)}` : ''}</p>}
                    </td>
                    <td className="py-4 px-6 text-gray-600">{user.email}</td>
                    <td className="py-4 px-6">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1 w-fit ${
                          user.role === 'senior_medtech'
                            ? 'bg-blue-100 text-blue-800'
                            : user.role === 'admin'
                            ? 'bg-purple-100 text-purple-800'
                            : user.role === 'doctor'
                            ? 'bg-teal-100 text-teal-800'
                            : 'bg-green-100 text-green-800'
                        }`}
                      >
                        <Shield className="w-3 h-3" />
                        {roleLabel(user.role)}
                      </span>
                    </td>
                    <td className="py-4 px-6 text-gray-600">
                      {user.department || <span className="text-gray-400">—</span>}
                      {!deptOk && (
                        <span className="mt-1 text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full flex items-center gap-1 w-fit" title="Not in the department list. Edit the user and choose one.">
                          <AlertTriangle className="w-3 h-3" /> Needs review
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-6 text-sm">
                      {!staff ? (
                        <span className="text-gray-400">—</span>
                      ) : sigStatus[user.id] ? (
                        <span className="text-green-700 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> Uploaded {fmtDate(sigStatus[user.id])}</span>
                      ) : user.signature_file ? (
                        <span className="text-amber-700 flex items-center gap-1" title={user.signature_file}><AlertTriangle className="w-4 h-4" /> Old file — upload again</span>
                      ) : (
                        <span className="text-red-600 flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Missing</span>
                      )}
                      {staff && user.license_no && !isValidLicense(user.license_no) && (
                        <p className="text-[11px] text-amber-700 mt-0.5">License no. needs review ({LICENSE_DIGITS} digits)</p>
                      )}
                      {staff && licenseExpiryStatus(user.license_expiry) === 'expired' && (
                        <p className="text-[11px] text-red-600 mt-0.5">License expired {user.license_expiry}</p>
                      )}
                      {staff && licenseExpiryStatus(user.license_expiry) === 'soon' && (
                        <p className="text-[11px] text-amber-700 mt-0.5">License expires {user.license_expiry}</p>
                      )}
                      {staff && (!user.signatory_name || !user.license_no) && (
                        <p className="text-[11px] text-amber-700 mt-0.5">Printed name or license no. missing</p>
                      )}
                    </td>
                    <td className="py-4 px-6 text-gray-600 text-sm">
                      {user.last_login ? new Date(user.last_login).toLocaleString() : 'Never'}
                    </td>
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-2 text-gray-600 text-sm">
                        <Lock className="w-4 h-4 text-[#3B6255]" />
                        <code className="bg-gray-100 px-2 py-1 rounded">{user.encryption_key}</code>
                      </div>
                    </td>
                    <td className="py-4 px-6 flex gap-2">
                      <button
                        onClick={() => handleEdit(user)}
                        className="text-[#3B6255] hover:text-[#5A7669] font-semibold text-sm flex items-center gap-1"
                      >
                        <Edit2 className="w-4 h-4" />
                        Edit
                      </button>
                      {user.id !== me?.id && user.role !== 'doctor' && (
                        <button
                          onClick={() => openReset(user)}
                          className="text-amber-700 hover:text-amber-900 font-semibold text-sm flex items-center gap-1 whitespace-nowrap"
                          title="Set a temporary password; they choose a new one at sign-in"
                        >
                          <KeyRound className="w-4 h-4" />
                          Reset Password
                        </button>
                      )}
                      {user.id !== me?.id && user.role !== 'doctor' && (
                        <button
                          onClick={() => handleDelete(user.id)}
                          className="text-red-600 hover:text-red-800 font-semibold text-sm flex items-center gap-1"
                        >
                          <Trash2 className="w-4 h-4" />
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Report Pathologist */}
      <div className="bg-white rounded-lg shadow-lg p-8">
        <h2 className="text-2xl font-bold text-gray-800 mb-1 flex items-center gap-2"><PenLine className="w-6 h-6" /> Report Pathologist</h2>
        <p className="text-sm text-gray-600 mb-6">
          Printed in the third signature box of every laboratory report. Reports already released keep the pathologist they were signed with.
        </p>
        {!pathologist ? (
          <Loader className="w-6 h-6 text-[#3B6255] animate-spin" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Printed Name <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  value={pathForm.name}
                  onChange={(e) => setPathForm({ ...pathForm, name: e.target.value })}
                  placeholder="e.g. Elizabeth E. Chua, MD, FPSP"
                  className={inputCls()}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">License No.</label>
                <input
                  type="text"
                  value={pathForm.license}
                  onChange={(e) => setPathForm({ ...pathForm, license: e.target.value })}
                  placeholder="e.g. Lic. #00078301"
                  className={inputCls()}
                />
              </div>
              {pathologist.updatedBy && (
                <p className="text-xs text-gray-500">Last changed by {pathologist.updatedBy} on {fmtDate(pathologist.updatedAt)}.</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Signature</label>
              <SignatureUpload
                value={pathForm.image}
                legacyFile={pathForm.imageChanged ? null : pathologist.signatureFile}
                onChange={(img) => setPathForm({ ...pathForm, image: img, imageChanged: true })}
                disabled={!!sigSetupError}
              />
            </div>
            <div className="md:col-span-2 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={savePathologistForm}
                disabled={pathSaving || !!sigSetupError}
                className="px-6 py-3 bg-gradient-to-r from-[#3B6255] to-green-900 text-white rounded-lg hover:shadow-lg transition font-semibold disabled:opacity-50 flex items-center gap-2"
              >
                {pathSaving ? <Loader className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save Pathologist
              </button>
              {pathMessage && (
                <span className={`text-sm font-medium ${pathMessage.ok ? 'text-green-700' : 'text-red-700'}`}>
                  <span className="inline-flex items-center gap-1">{pathMessage.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}{pathMessage.text}</span>
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Reset password dialog */}
      {resetFor && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => !resetBusy && setResetFor(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2"><KeyRound className="w-5 h-5 text-amber-700" /> Reset Password</h2>
                <p className="text-sm text-gray-600 mt-1">{resetFor.full_name} · {resetFor.email}</p>
              </div>
              <button onClick={() => setResetFor(null)} disabled={resetBusy} className="p-1 rounded hover:bg-gray-100 text-gray-500" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">Temporary Password <span className="text-red-500">*</span></label>
            <div className="relative">
              <input
                type={showResetPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submitReset(); }}
                placeholder="Min. 8 characters"
                autoFocus
                className="w-full px-4 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] text-gray-800 bg-white"
              />
              <button
                type="button"
                onClick={() => setShowResetPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-700"
                aria-label={showResetPassword ? 'Hide password' : 'Show password'}
              >
                {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => { setResetPassword(generatePassword()); setShowResetPassword(true); }}
              className="mt-2 text-sm font-semibold text-[#3B6255] hover:underline flex items-center gap-1"
            >
              <Wand2 className="w-4 h-4" /> Generate a strong password
            </button>
            <ul className="text-xs text-gray-500 mt-3 space-y-1 list-disc list-inside">
              <li>Their old password stops working right away.</li>
              <li>They must choose a new password the next time they sign in.</li>
              <li>Their account, history and signature are kept.</li>
            </ul>
            {resetError && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2 mt-3">{resetError}</p>}
            <div className="flex gap-3 mt-5">
              <button
                onClick={submitReset}
                disabled={resetBusy || resetPassword.length < 8}
                className="flex-1 px-4 py-2 bg-amber-600 text-white rounded-lg font-semibold hover:bg-amber-700 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {resetBusy && <Loader className="w-4 h-4 animate-spin" />} Reset Password
              </button>
              <button
                onClick={() => setResetFor(null)}
                disabled={resetBusy}
                className="flex-1 px-4 py-2 border-2 border-gray-300 text-gray-700 rounded-lg font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
