/**
 * Philippine addresses: Province › Municipality/City › Barangay, from the PSA
 * Philippine Standard Geographic Code (PSGC). The lists live in public/psgc/
 * (built by scripts/build-psgc.py) and each province is loaded only when picked.
 */
import { SERVICE_AREA } from '@/config/constants';

export interface AddressValue {
  province: string;
  municipality: string;
  barangay: string;
}

export interface ProvinceEntry { code: string; name: string }
export interface CityEntry { name: string; barangays: string[] }

/** New records start here: the lab is in Baliwag City, Bulacan. */
export const DEFAULT_ADDRESS: AddressValue = {
  province: SERVICE_AREA.province,
  municipality: SERVICE_AREA.city,
  barangay: '',
};

/** Shown first in the town list when the province is Bulacan (shortcut only, not a limit). */
export const NEAR_LAB = {
  province: 'Bulacan',
  municipalities: ['Baliwag City', 'Bustos', 'Pulilan', 'San Rafael', 'Plaridel', 'San Ildefonso'],
};

/**
 * Normalizes a place name for comparisons: case, spacing, accents, "City of X" vs
 * "X City", and the old "Baliuag" spelling (now Baliwag, RA 11929).
 */
export const normPlace = (s?: string | null): string => {
  let t = (s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // ñ -> n
    .toLowerCase()
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.replace(/^city of /, '').replace(/ city$/, '');
  t = t.replace(/^brgy /, '').replace(/^barangay /, '');
  t = t.replace(/\bsto\b/g, 'santo').replace(/\bsta\b/g, 'santa');
  if (t === 'baliuag') t = 'baliwag';
  return t;
};

export const samePlace = (a?: string | null, b?: string | null): boolean =>
  !!normPlace(a) && normPlace(a) === normPlace(b);

let provincesPromise: Promise<ProvinceEntry[]> | null = null;
const citiesPromises = new Map<string, Promise<CityEntry[]>>();

const getJson = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.json() as Promise<T>;
};

export const loadProvinces = (): Promise<ProvinceEntry[]> => {
  if (!provincesPromise) {
    provincesPromise = getJson<ProvinceEntry[]>('/psgc/provinces.json').catch((e) => {
      provincesPromise = null; // allow a retry
      throw e;
    });
  }
  return provincesPromise;
};

/** Cities/municipalities (with barangays) of a province, by province name. [] if unknown. */
export const loadCities = async (provinceName: string): Promise<CityEntry[]> => {
  const provinces = await loadProvinces();
  const p = provinces.find((x) => samePlace(x.name, provinceName));
  if (!p) return [];
  if (!citiesPromises.has(p.code)) {
    citiesPromises.set(
      p.code,
      getJson<{ cities: CityEntry[] }>(`/psgc/${p.code}.json`)
        .then((d) => d.cities)
        .catch((e) => {
          citiesPromises.delete(p.code);
          throw e;
        }),
    );
  }
  return citiesPromises.get(p.code)!;
};

/** "Brgy. Sabang, Baliwag City, Bulacan" style label; skips empty parts. */
export const formatAddress = (a: Partial<AddressValue>): string =>
  [a.barangay ? `Brgy. ${a.barangay}` : '', a.municipality || '', a.province || '']
    .filter(Boolean)
    .join(', ');
