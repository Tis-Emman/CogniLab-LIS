'use client';

import { useState } from 'react';
import { Lock, Pencil, Plus, StickyNote, Trash2, Loader } from 'lucide-react';
import {
  DoctorNote, NoteInput, NoteKind, NOTE_KINDS, NOTE_MAX_LENGTH, noteKind,
  addDoctorNote, updateDoctorNote, deleteDoctorNote,
} from '@/lib/doctorNotes';

const fmtPH = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Manila',
  });

/** Edited = changed more than a minute after it was written */
const wasEdited = (n: DoctorNote) =>
  new Date(n.updated_at).getTime() - new Date(n.created_at).getTime() > 60_000;

function KindBadge({ kind }: { kind: NoteKind }) {
  const k = noteKind(kind);
  return <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${k.cls}`}>{k.label}</span>;
}

const EMPTY: NoteInput = { kind: 'finding', body: '', is_private: false };

function NoteForm({
  initial, saving, onSave, onCancel, error,
}: {
  initial: NoteInput;
  saving: boolean;
  onSave: (v: NoteInput) => void;
  onCancel: () => void;
  error?: string | null;
}) {
  const [v, setV] = useState<NoteInput>(initial);
  const left = NOTE_MAX_LENGTH - v.body.length;
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Type of note">
        {NOTE_KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            role="radio"
            aria-checked={v.kind === k.kind}
            onClick={() => setV({ ...v, kind: k.kind })}
            className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition ${
              v.kind === k.kind ? 'bg-[#3B6255] text-white border-[#3B6255]' : 'bg-white text-gray-700 border-gray-300 hover:border-[#3B6255]'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500">{noteKind(v.kind).hint}</p>
      <textarea
        value={v.body}
        onChange={(e) => setV({ ...v, body: e.target.value.slice(0, NOTE_MAX_LENGTH) })}
        rows={4}
        autoFocus
        placeholder={v.kind === 'recommendation' ? 'e.g. Repeat CBC after 2 weeks; refer to hematology if Hgb stays low.' : 'Write your note…'}
        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
          <input
            type="checkbox"
            checked={v.is_private}
            onChange={(e) => setV({ ...v, is_private: e.target.checked })}
            className="w-4 h-4 accent-[#3B6255]"
          />
          <Lock className="w-3.5 h-3.5 text-gray-500" />
          Private — only you can see it
        </label>
        <span className={`text-xs ${left < 200 ? 'text-amber-700' : 'text-gray-400'}`}>{left} characters left</span>
      </div>
      {!v.is_private && (
        <p className="text-xs text-gray-500">Shared notes can be read by the laboratory&apos;s MedTechs (e.g. to request a re-test).</p>
      )}
      {error && <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onSave(v)}
          disabled={saving || !v.body.trim()}
          className="px-4 py-2 rounded-lg bg-[#3B6255] text-white text-sm font-bold hover:bg-[#2f4f44] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
        >
          {saving && <Loader className="w-4 h-4 animate-spin" />} Save note
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Doctor portal: the doctor's own notes on one test request, with add / edit / delete.
 */
export function DoctorNotesPanel({
  requestId, patientName, notes, onNotesChange, user, unavailable,
}: {
  requestId: string;
  patientName: string;
  notes: DoctorNote[];
  onNotesChange: (next: DoctorNote[]) => void;
  user: any;
  /** Set when the notes couldn't be loaded (e.g. migration 015 not run yet) */
  unavailable?: string | null;
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (v: NoteInput) => {
    setSaving(true); setError(null);
    const { note, error: err } = await addDoctorNote(requestId, v, user, patientName);
    setSaving(false);
    if (err || !note) { setError(err || 'Could not save the note.'); return; }
    onNotesChange([note, ...notes]);
    setAdding(false);
  };

  const save = async (n: DoctorNote, v: NoteInput) => {
    setSaving(true); setError(null);
    const { note, error: err } = await updateDoctorNote(n, v, user);
    setSaving(false);
    if (err || !note) { setError(err || 'Could not save the note.'); return; }
    onNotesChange(notes.map((x) => (x.id === n.id ? note : x)));
    setEditingId(null);
  };

  const remove = async (n: DoctorNote) => {
    setSaving(true); setError(null);
    const { error: err } = await deleteDoctorNote(n, user);
    setSaving(false);
    setConfirmDeleteId(null);
    if (err) { setError(err); return; }
    onNotesChange(notes.filter((x) => x.id !== n.id));
  };

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-2">
        <p className="font-semibold text-gray-700 text-sm flex items-center gap-2">
          <StickyNote className="w-4 h-4" /> Doctor&apos;s Notes {notes.length > 0 && <span className="text-gray-400 font-normal">({notes.length})</span>}
        </p>
        {!adding && !unavailable && (
          <button
            type="button"
            onClick={() => { setAdding(true); setEditingId(null); setError(null); }}
            className="text-sm font-semibold text-[#3B6255] hover:underline flex items-center gap-1"
          >
            <Plus className="w-4 h-4" /> Add note
          </button>
        )}
      </div>

      {unavailable ? (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{unavailable}</p>
      ) : (
        <div className="space-y-3">
          {adding && (
            <NoteForm initial={EMPTY} saving={saving} error={error} onSave={add} onCancel={() => { setAdding(false); setError(null); }} />
          )}
          {notes.length === 0 && !adding && (
            <p className="text-sm text-gray-500">No notes yet. Add findings, remarks or recommendations for this patient.</p>
          )}
          {notes.map((n) =>
            editingId === n.id ? (
              <NoteForm
                key={n.id}
                initial={{ kind: n.kind, body: n.body, is_private: n.is_private }}
                saving={saving}
                error={error}
                onSave={(v) => save(n, v)}
                onCancel={() => { setEditingId(null); setError(null); }}
              />
            ) : (
              <div key={n.id} className="bg-white border border-gray-200 rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <KindBadge kind={n.kind} />
                    {n.is_private && (
                      <span className="text-[11px] font-semibold text-gray-600 bg-gray-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Private
                      </span>
                    )}
                    <span className="text-xs text-gray-500">
                      {fmtPH(n.created_at)}{wasEdited(n) ? ` · edited ${fmtPH(n.updated_at)}` : ''}
                    </span>
                  </div>
                  {confirmDeleteId === n.id ? (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-red-700 font-semibold">Delete this note?</span>
                      <button type="button" onClick={() => remove(n)} disabled={saving} className="px-2 py-1 rounded bg-red-600 text-white font-semibold disabled:opacity-50">Delete</button>
                      <button type="button" onClick={() => setConfirmDeleteId(null)} disabled={saving} className="px-2 py-1 rounded border border-gray-300 text-gray-700">Keep</button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => { setEditingId(n.id); setAdding(false); setError(null); }}
                        className="text-xs font-semibold text-[#3B6255] hover:underline flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => { setConfirmDeleteId(n.id); setError(null); }}
                        className="text-xs font-semibold text-red-600 hover:underline flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{n.body}</p>
              </div>
            ),
          )}
          {error && !adding && !editingId && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Lab staff: read-only list of the doctors' shared notes (private notes are never
 * returned by the database).
 */
export function DoctorNotesList({ notes, error, contextOf }: {
  notes: DoctorNote[];
  error?: string | null;
  /** Optional line under the author, e.g. which test request the note is on */
  contextOf?: (n: DoctorNote) => string | null;
}) {
  if (error) return <p className="text-xs text-gray-500">{error}</p>;
  if (notes.length === 0) return <p className="text-sm text-gray-500">No notes from the requesting doctor.</p>;
  return (
    <ul className="space-y-3">
      {notes.map((n) => (
        <li key={n.id} className="border border-gray-200 rounded-lg p-3 bg-white">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <KindBadge kind={n.kind} />
            <span className="text-xs font-semibold text-gray-700">{n.doctor_name}</span>
            <span className="text-xs text-gray-500">{fmtPH(n.created_at)}{wasEdited(n) ? ' · edited' : ''}</span>
          </div>
          {contextOf?.(n) && <p className="text-[11px] text-gray-500 mb-1">{contextOf(n)}</p>}
          <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{n.body}</p>
        </li>
      ))}
    </ul>
  );
}
