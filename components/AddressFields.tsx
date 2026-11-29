'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AddressValue, CityEntry, ProvinceEntry, NEAR_LAB,
  loadCities, loadProvinces, samePlace,
} from '@/lib/address';

type Field = keyof AddressValue;

interface Props {
  value: AddressValue;
  onChange: (v: AddressValue) => void;
  /** Base classes for each select / input (border colour is added per field). */
  className?: string;
  errors?: Partial<Record<Field, string | undefined>>;
  /** Labels, e.g. { municipality: 'Area — Municipality/City' } */
  labels?: Partial<Record<Field, string>>;
  /** Which fields show a red asterisk (all three by default). */
  required?: Partial<Record<Field, boolean>>;
}

const DEFAULT_LABELS: Record<Field, string> = {
  province: 'Province',
  municipality: 'Municipality/City',
  barangay: 'Barangay',
};

/**
 * Province › Municipality/City › Barangay dropdowns from the PSA PSGC list.
 * Renders three label + select blocks (a fragment) so it fits the parent's grid.
 * A saved value that isn't in the list (older records) stays visible as "(old entry)".
 * If the lists can't be loaded, the fields fall back to plain text boxes.
 */
export default function AddressFields({ value, onChange, className = '', errors = {}, labels = {}, required = {} }: Props) {
  const [provinces, setProvinces] = useState<ProvinceEntry[] | null>(null);
  const [cities, setCities] = useState<CityEntry[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    loadProvinces()
      .then((p) => { if (active) setProvinces(p); })
      .catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setCities(null);
    if (!value.province) { setCities([]); return; }
    loadCities(value.province)
      .then((c) => { if (active) setCities(c); })
      .catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [value.province]);

  const city = useMemo(
    () => cities?.find((c) => samePlace(c.name, value.municipality)) ?? null,
    [cities, value.municipality],
  );

  // A saved value written differently from the official list (e.g. "Baliuag",
  // "Santo Nino") is switched to the official spelling, so it is saved that way.
  useEffect(() => {
    if (!provinces || !cities) return;
    const p = provinces.find((x) => samePlace(x.name, value.province))?.name;
    const m = city?.name;
    const b = city?.barangays.find((x) => samePlace(x, value.barangay));
    const next = {
      province: p ?? value.province,
      municipality: m ?? value.municipality,
      barangay: b ?? value.barangay,
    };
    if (next.province !== value.province || next.municipality !== value.municipality || next.barangay !== value.barangay) {
      onChange(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provinces, cities, city]);

  const label = (f: Field) => labels[f] ?? DEFAULT_LABELS[f];
  const isRequired = (f: Field) => required[f] ?? true;
  const cls = (f: Field) =>
    `${className} ${errors[f] ? 'border-red-500 bg-red-50' : 'border-gray-300'}`;

  const block = (f: Field, control: ReactNode) => (
    <div key={f}>
      <label className="block text-sm font-semibold text-gray-700 mb-2">
        {label(f)} {isRequired(f) && <span className="text-red-500">*</span>}
      </label>
      {control}
      {errors[f] && <p className="text-red-500 text-sm mt-1">{errors[f]}</p>}
    </div>
  );

  // ── Fallback: lists unavailable -> plain text boxes ──
  if (loadError) {
    const input = (f: Field, placeholder: string) => (
      <input
        type="text"
        value={value[f]}
        placeholder={placeholder}
        onChange={(e) => onChange({ ...value, [f]: e.target.value })}
        className={cls(f)}
      />
    );
    return (
      <>
        {block('province', input('province', 'e.g. Bulacan'))}
        {block('municipality', input('municipality', 'e.g. Baliwag City'))}
        {block('barangay', input('barangay', 'e.g. Sabang'))}
        <p className="text-xs text-amber-700 md:col-span-2">
          The address list could not be loaded, so type the address instead. Refresh the page to try again.
        </p>
      </>
    );
  }

  // Keep a saved value visible even when it isn't in the list
  const legacy = (current: string, inList: boolean) =>
    current && !inList ? <option value={current}>{current} (old entry, not in list)</option> : null;

  // ── Province ──
  const provinceMatch = provinces?.find((p) => samePlace(p.name, value.province));
  const provinceSelect = (
    <select
      value={provinceMatch?.name ?? value.province}
      onChange={(e) => onChange({ province: e.target.value, municipality: '', barangay: '' })}
      className={cls('province')}
    >
      <option value="">{provinces ? 'Select province' : 'Loading…'}</option>
      {provinces && legacy(value.province, !!provinceMatch)}
      {!provinces && value.province && <option value={value.province}>{value.province}</option>}
      {provinces?.map((p) => <option key={p.code} value={p.name}>{p.name}</option>)}
    </select>
  );

  // ── Municipality / City (towns near the lab first when in Bulacan) ──
  const near = samePlace(value.province, NEAR_LAB.province) && cities
    ? NEAR_LAB.municipalities
        .map((n) => cities.find((c) => samePlace(c.name, n)))
        .filter((c): c is CityEntry => !!c)
    : [];
  const municipalitySelect = (
    <select
      value={city?.name ?? value.municipality}
      onChange={(e) => onChange({ ...value, municipality: e.target.value, barangay: '' })}
      disabled={!value.province}
      className={`${cls('municipality')} disabled:bg-gray-100 disabled:text-gray-400`}
    >
      <option value="">
        {!value.province ? 'Select a province first' : cities ? 'Select municipality/city' : 'Loading…'}
      </option>
      {cities && legacy(value.municipality, !!city)}
      {!cities && value.municipality && <option value={value.municipality}>{value.municipality}</option>}
      {near.length > 0 ? (
        <>
          <optgroup label="Near the lab">
            {near.map((c) => <option key={`near-${c.name}`} value={c.name}>{c.name}</option>)}
          </optgroup>
          <optgroup label={`All in ${value.province}`}>
            {cities!.filter((c) => !near.includes(c)).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </optgroup>
        </>
      ) : (
        cities?.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)
      )}
    </select>
  );

  // ── Barangay ──
  const barangayMatch = city?.barangays.find((b) => samePlace(b, value.barangay));
  const barangaySelect = (
    <select
      value={barangayMatch ?? value.barangay}
      onChange={(e) => onChange({ ...value, barangay: e.target.value })}
      disabled={!value.municipality}
      className={`${cls('barangay')} disabled:bg-gray-100 disabled:text-gray-400`}
    >
      <option value="">
        {!value.municipality ? 'Select a municipality/city first' : cities ? 'Select barangay' : 'Loading…'}
      </option>
      {cities && legacy(value.barangay, !!barangayMatch)}
      {!cities && value.barangay && <option value={value.barangay}>{value.barangay}</option>}
      {city?.barangays.map((b) => <option key={b} value={b}>{b}</option>)}
    </select>
  );

  return (
    <>
      {block('province', provinceSelect)}
      {block('municipality', municipalitySelect)}
      {block('barangay', barangaySelect)}
    </>
  );
}
