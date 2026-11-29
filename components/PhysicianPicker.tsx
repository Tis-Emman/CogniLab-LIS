'use client';

import { useEffect, useMemo, useState } from 'react';
import { Stethoscope, MapPin } from 'lucide-react';
import { Doctor, fetchDoctors, doctorAreaMatch, areaLabel, AreaMatch, PatientArea } from '@/lib/doctors';
import { formatAddress } from '@/lib/address';

export interface PhysicianValue {
  doctorId: string | null;
  name: string;
}

interface Props {
  /** Patient's address (barangay, municipality/city, province) */
  area?: PatientArea | null;
  value: PhysicianValue;
  onChange: (v: PhysicianValue) => void;
  className?: string;
}

const WALK_IN = '__walk_in__';
/** Name stored on requests with no referring doctor (self-requested / walk-in). */
export const WALK_IN_LABEL = 'Walk-in (no referring doctor)';

const GROUPS: { match: AreaMatch; label: string }[] = [
  { match: 'barangay', label: 'Same barangay' },
  { match: 'municipality', label: 'Same municipality/city' },
  { match: 'province', label: 'Same province' },
  { match: 'none', label: 'Other areas' },
];

/**
 * Requesting-physician selector. Suggests the predefined doctors nearest the
 * patient first (same barangay, then same town, then same province); staff can
 * tick "All doctors" to see everyone. The area is only a suggestion, never a limit.
 */
export default function PhysicianPicker({ area, value, onChange, className }: Props) {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    fetchDoctors({ activeOnly: true }).then(d => { setDoctors(d); setLoaded(true); });
  }, []);

  const barangay = area?.barangay || '';
  const municipality = area?.municipality || '';
  const province = area?.province || '';

  const grouped = useMemo(() => {
    const m: Record<AreaMatch, Doctor[]> = { barangay: [], municipality: [], province: [], none: [] };
    for (const d of doctors) m[doctorAreaMatch(d, { barangay, municipality, province })].push(d);
    return m;
  }, [doctors, barangay, municipality, province]);

  const nearby = grouped.barangay.length + grouped.municipality.length + grouped.province.length;
  const visibleGroups = GROUPS.filter(g => (showAll || g.match !== 'none') && grouped[g.match].length > 0);
  const hasArea = !!(municipality || barangay);

  // Only predefined doctors (so the doctor can see the results) or an explicit walk-in.
  const selectValue = value.doctorId || (value.name === WALK_IN_LABEL ? WALK_IN : '');

  const handleSelect = (v: string) => {
    if (v === WALK_IN) {
      onChange({ doctorId: null, name: WALK_IN_LABEL });
      return;
    }
    const d = doctors.find(x => x.id === v);
    onChange({ doctorId: d?.id || null, name: d?.full_name || '' });
  };

  // Clear a selection that is no longer listed for the patient's area.
  useEffect(() => {
    if (value.doctorId && !showAll && loaded && grouped.none.some(d => d.id === value.doctorId)) {
      onChange({ doctorId: null, name: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barangay, municipality, province, loaded]);

  return (
    <div>
      <label className="block text-sm font-semibold text-gray-700 mb-2">
        <Stethoscope className="w-4 h-4 inline mr-1" />
        Requesting Physician <span className="text-red-500">*</span>
      </label>

      <select value={selectValue} onChange={e => handleSelect(e.target.value)} className={className}>
        <option value="">
          {!loaded ? 'Loading doctors…' : visibleGroups.length ? 'Select a doctor' : 'No doctors nearby — tick "All doctors"'}
        </option>
        {visibleGroups.map(g => (
          <optgroup key={g.match} label={g.label}>
            {grouped[g.match].map(d => (
              <option key={d.id} value={d.id}>
                {d.full_name}{d.specialization ? ` — ${d.specialization}` : ''} ({areaLabel(d)})
              </option>
            ))}
          </optgroup>
        ))}
        <option value={WALK_IN}>{WALK_IN_LABEL}</option>
      </select>
      <p className="text-xs text-gray-500 mt-1">Doctor not listed? Ask the administrator to add them in Admin → Doctors.</p>

      <div className="flex items-center justify-between gap-2 mt-1 text-xs text-gray-500">
        <span className="flex items-center gap-1">
          <MapPin className="w-3 h-3 flex-shrink-0" />
          {hasArea
            ? `${formatAddress({ barangay, municipality })} · ${nearby} doctor(s) nearby`
            : 'Patient has no address; tick "All doctors" or set it on the Patients page'}
        </span>
        <label className="flex items-center gap-1 cursor-pointer whitespace-nowrap">
          <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
          All doctors
        </label>
      </div>
    </div>
  );
}
