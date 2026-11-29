/**
 * Doctor's Notes on test requests (migration 015).
 * Doctors add Findings / Notes / Remarks / Recommendations on their own patients'
 * requests. Lab staff can read the notes that aren't marked private. Who wrote a
 * note, the patient and the times are set by the database, not the browser.
 */
import { supabase } from './supabaseClient';
import { logActivity } from './database';

const USE_MOCK_DATA = process.env.NEXT_PUBLIC_USE_MOCK_DATA === 'true';

export type NoteKind = 'finding' | 'note' | 'remark' | 'recommendation';

export interface DoctorNote {
  id: string;
  test_request_id: string;
  patient_id?: string | null;
  patient_name?: string | null;
  doctor_id: string;
  doctor_name: string;
  kind: NoteKind;
  body: string;
  is_private: boolean;
  created_at: string;
  updated_at: string;
}

export interface NoteInput {
  kind: NoteKind;
  body: string;
  is_private: boolean;
}

export const NOTE_KINDS: { kind: NoteKind; label: string; hint: string; cls: string }[] = [
  { kind: 'finding',        label: 'Finding',        hint: 'What you observed or concluded from the results', cls: 'bg-blue-100 text-blue-800' },
  { kind: 'note',           label: 'Note',           hint: 'General note about this request',                 cls: 'bg-gray-100 text-gray-700' },
  { kind: 'remark',         label: 'Remark',         hint: 'A comment, e.g. on a result or the sample',       cls: 'bg-amber-100 text-amber-800' },
  { kind: 'recommendation', label: 'Recommendation', hint: 'Next step, e.g. "Repeat CBC after 2 weeks"',      cls: 'bg-green-100 text-green-800' },
];

export const noteKind = (k: NoteKind) => NOTE_KINDS.find((x) => x.kind === k) ?? NOTE_KINDS[1];

export const NOTE_MAX_LENGTH = 4000;

/** Friendly message when the table hasn't been created yet. */
const explain = (err: { message?: string; code?: string } | null | undefined): string => {
  const msg = err?.message || 'Unknown error';
  if (/row-level security/i.test(msg)) return 'You can only write notes on your own patients\' requests.';
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /schema cache|relation .*doctor_notes.* does not exist/i.test(msg)) {
    return "Doctor's Notes are not set up yet. Ask the administrator to run database/migrations/015_doctor_notes.sql in Supabase.";
  }
  return msg;
};

// In-memory store for mock mode
let MOCK_NOTES: DoctorNote[] = [];

/** Notes the signed-in user may read (the database filters them), newest first. */
export const fetchDoctorNotes = async (
  filter: { requestIds?: string[]; patientId?: string; patientName?: string } = {},
): Promise<{ notes: DoctorNote[]; error?: string }> => {
  if (USE_MOCK_DATA) {
    return {
      notes: MOCK_NOTES.filter((n) =>
        (!filter.requestIds || filter.requestIds.includes(n.test_request_id)) &&
        (!filter.patientId || n.patient_id === filter.patientId),
      ),
    };
  }
  if (filter.requestIds && filter.requestIds.length === 0) return { notes: [] };
  let q = supabase.from('doctor_notes').select('*').order('created_at', { ascending: false });
  if (filter.requestIds) q = q.in('test_request_id', filter.requestIds);
  if (filter.patientId && filter.patientName) {
    // Linked by id; older requests without a patient id are matched by the exact name
    const name = filter.patientName.replace(/[",()]/g, '');
    q = q.or(`patient_id.eq.${filter.patientId},and(patient_id.is.null,patient_name.eq."${name}")`);
  } else if (filter.patientId) {
    q = q.eq('patient_id', filter.patientId);
  }
  const { data, error } = await q;
  if (error) return { notes: [], error: explain(error) };
  return { notes: (data as DoctorNote[]) || [] };
};

const logNote = (currentUser: any, action: 'edit' | 'delete', patientName: string, description: string) =>
  logActivity({
    user_id: currentUser?.id,
    user_name: currentUser?.full_name || 'Unknown User',
    encryption_key: currentUser?.encryption_key || '',
    action,
    resource: `Doctor's Notes - ${patientName}`,
    resource_type: "Doctor's Note",
    description, // never the note text itself (private notes stay private)
  });

const describe = (n: Pick<DoctorNote, 'kind' | 'is_private'>) =>
  `${noteKind(n.kind).label}${n.is_private ? ' (private)' : ''}`;

export const addDoctorNote = async (
  requestId: string,
  input: NoteInput,
  currentUser: any,
  patientName: string,
): Promise<{ note?: DoctorNote; error?: string }> => {
  const body = input.body.trim();
  if (!body) return { error: 'Write something first.' };
  if (body.length > NOTE_MAX_LENGTH) return { error: `Keep it under ${NOTE_MAX_LENGTH} characters.` };
  if (USE_MOCK_DATA) {
    const now = new Date().toISOString();
    const note: DoctorNote = {
      id: `note-${Date.now()}`, test_request_id: requestId, patient_name: patientName,
      doctor_id: 'doc-1', doctor_name: currentUser?.full_name || 'Doctor',
      kind: input.kind, body, is_private: input.is_private, created_at: now, updated_at: now,
    };
    MOCK_NOTES = [note, ...MOCK_NOTES];
    return { note };
  }
  const { data, error } = await supabase
    .from('doctor_notes')
    .insert({ test_request_id: requestId, kind: input.kind, body, is_private: input.is_private })
    .select('*')
    .single();
  if (error) return { error: explain(error) };
  await logNote(currentUser, 'edit', patientName, `Added a ${describe(input)} on ${patientName}'s test request`);
  return { note: data as DoctorNote };
};

export const updateDoctorNote = async (
  note: DoctorNote,
  input: NoteInput,
  currentUser: any,
): Promise<{ note?: DoctorNote; error?: string }> => {
  const body = input.body.trim();
  if (!body) return { error: 'The note can\'t be empty. Delete it instead.' };
  if (body.length > NOTE_MAX_LENGTH) return { error: `Keep it under ${NOTE_MAX_LENGTH} characters.` };
  if (USE_MOCK_DATA) {
    const updated = { ...note, ...input, body, updated_at: new Date().toISOString() };
    MOCK_NOTES = MOCK_NOTES.map((n) => (n.id === note.id ? updated : n));
    return { note: updated };
  }
  const { data, error } = await supabase
    .from('doctor_notes')
    .update({ kind: input.kind, body, is_private: input.is_private })
    .eq('id', note.id)
    .select('*')
    .maybeSingle();
  if (error) return { error: explain(error) };
  if (!data) return { error: 'This note could not be changed. It may have been deleted; refresh the page.' };
  await logNote(currentUser, 'edit', note.patient_name || 'patient', `Edited a ${describe(input)} on ${note.patient_name || 'a patient'}'s test request`);
  return { note: data as DoctorNote };
};

export const deleteDoctorNote = async (note: DoctorNote, currentUser: any): Promise<{ error?: string }> => {
  if (USE_MOCK_DATA) {
    MOCK_NOTES = MOCK_NOTES.filter((n) => n.id !== note.id);
    return {};
  }
  const { data, error } = await supabase.from('doctor_notes').delete().eq('id', note.id).select('id');
  if (error) return { error: explain(error) };
  if (!data || data.length === 0) return { error: 'This note could not be deleted. Refresh the page and try again.' };
  await logNote(currentUser, 'delete', note.patient_name || 'patient', `Deleted a ${describe(note)} on ${note.patient_name || 'a patient'}'s test request`);
  return {};
};
