/**
 * Report signatures (migration 016).
 * - MedTech signatures are uploaded by the admin (Admin → Users) into user_signatures.
 * - The pathologist (no account) lives in lab_settings, also edited by the admin.
 * - Uploaded images are cleaned in the browser: cropped to the signature and put
 *   on a plain white background, saved as a small PNG.
 */
import { supabase } from './supabaseClient';
import { logActivity } from './database';

const USE_MOCK_DATA = process.env.NEXT_PUBLIC_USE_MOCK_DATA === 'true';

/** Same limit as the database check (characters of the data URL). */
export const SIGNATURE_MAX_CHARS = 400_000;

const OUT_MAX_W = 600;
const OUT_MAX_H = 200;
const PADDING = 10;

const loadImage = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file could not be opened as an image. Use a PNG or JPG.')); };
    img.src = url;
  });

/**
 * Turns a photo or scan of a signature into a clean PNG: finds the ink, crops
 * to it, and puts it on a white background (paper shadows and grey become white).
 */
export async function processSignatureFile(file: File): Promise<string> {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
    throw new Error('Upload a PNG or JPG image of the signature.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('The image is too large (max 10 MB).');

  const img = await loadImage(file);
  // Work on a reasonably sized copy
  const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const work = document.createElement('canvas');
  work.width = w; work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Your browser could not process the image.');
  ctx.fillStyle = '#ffffff';            // transparent areas become white
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;

  // Brightness of every pixel; the paper is the typical (median) brightness
  const lum = new Uint8ClampedArray(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    const l = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
    lum[p] = l; hist[l]++;
  }
  let acc = 0, median = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= (w * h) / 2) { median = v; break; } }
  // Ink is clearly darker than the paper
  const threshold = Math.max(40, median - Math.max(45, median * 0.25));

  let minX = w, minY = h, maxX = -1, maxY = -1, inkCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (lum[y * w + x] < threshold) {
        inkCount++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0 || inkCount < 30) {
    throw new Error('No signature was found in this image. Use a clear photo of the signature on plain paper.');
  }
  if (inkCount > w * h * 0.6) {
    throw new Error('The image looks mostly dark. Use a photo of the signature on white or light paper.');
  }

  // Clean: paper -> pure white, ink kept, soft edges blended
  const soft = 30;
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const l = lum[p];
    const t = Math.min(1, Math.max(0, (threshold + soft - l) / soft)); // 1 = ink, 0 = paper
    px[i]     = Math.round(255 * (1 - t) + px[i] * t);
    px[i + 1] = Math.round(255 * (1 - t) + px[i + 1] * t);
    px[i + 2] = Math.round(255 * (1 - t) + px[i + 2] * t);
    px[i + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);

  // Crop to the ink (+ padding) and fit in 600 × 200
  const cx = Math.max(0, minX - PADDING), cy = Math.max(0, minY - PADDING);
  const cw = Math.min(w, maxX + PADDING + 1) - cx, ch = Math.min(h, maxY + PADDING + 1) - cy;
  const fit = Math.min(1, OUT_MAX_W / cw, OUT_MAX_H / ch);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cw * fit));
  out.height = Math.max(1, Math.round(ch * fit));
  const octx = out.getContext('2d');
  if (!octx) throw new Error('Your browser could not process the image.');
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, out.width, out.height);
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(work, cx, cy, cw, ch, 0, 0, out.width, out.height);

  const url = out.toDataURL('image/png');
  if (url.length > SIGNATURE_MAX_CHARS) throw new Error('The processed signature is too large. Try a simpler, closer photo.');
  return url;
}

const explain = (err: { message?: string; code?: string } | null | undefined): string => {
  const msg = err?.message || 'Unknown error';
  if (/row-level security/i.test(msg)) return 'Only the administrator can change signatures.';
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /schema cache|does not exist/i.test(msg)) {
    return 'Signatures are not set up yet. Run database/migrations/016_departments_signatures_releases.sql in Supabase.';
  }
  return msg;
};

const log = (currentUser: any, description: string, resource: string) =>
  logActivity({
    user_id: currentUser?.id,
    user_name: currentUser?.full_name || 'Unknown User',
    encryption_key: currentUser?.encryption_key || '',
    action: 'edit',
    resource,
    resource_type: 'Signature',
    description,
  });

// ── MedTech signatures ───────────────────────────────────────────────────────

/** user_id -> uploaded signature (data URL). Empty when none / not allowed. */
export async function fetchSignatureImages(userIds?: string[]): Promise<{ images: Record<string, string>; updated: Record<string, string>; error?: string }> {
  if (USE_MOCK_DATA) return { images: {}, updated: {} };
  let q = supabase.from('user_signatures').select('user_id, image_data, updated_at');
  if (userIds) {
    if (userIds.length === 0) return { images: {}, updated: {} };
    q = q.in('user_id', userIds);
  }
  const { data, error } = await q;
  if (error) return { images: {}, updated: {}, error: explain(error) };
  const images: Record<string, string> = {};
  const updated: Record<string, string> = {};
  for (const r of (data as any[]) || []) { images[r.user_id] = r.image_data; updated[r.user_id] = r.updated_at; }
  return { images, updated };
}

/** Admin: who has an uploaded signature (no image data — keeps the users list light). */
export async function fetchSignatureStatus(): Promise<{ status: Record<string, string>; error?: string }> {
  if (USE_MOCK_DATA) return { status: {} };
  const { data, error } = await supabase.from('user_signatures').select('user_id, updated_at');
  if (error) return { status: {}, error: explain(error) };
  return { status: Object.fromEntries(((data as any[]) || []).map((r) => [r.user_id, r.updated_at])) };
}

export async function saveUserSignature(userId: string, imageData: string, currentUser: any, userName: string): Promise<{ error?: string }> {
  if (USE_MOCK_DATA) return {};
  const { error } = await supabase.from('user_signatures').upsert({ user_id: userId, image_data: imageData }, { onConflict: 'user_id' });
  if (error) return { error: explain(error) };
  await log(currentUser, `Uploaded the report signature of ${userName}`, `Signature - ${userName}`);
  return {};
}

export async function removeUserSignature(userId: string, currentUser: any, userName: string): Promise<{ error?: string }> {
  if (USE_MOCK_DATA) return {};
  const { data, error } = await supabase.from('user_signatures').delete().eq('user_id', userId).select('user_id');
  if (error) return { error: explain(error) };
  if (!data || data.length === 0) return { error: 'The signature could not be removed. Refresh the page and try again.' };
  await log(currentUser, `Removed the report signature of ${userName}`, `Signature - ${userName}`);
  return {};
}

// ── Pathologist (lab_settings) ───────────────────────────────────────────────

export interface PathologistSettings {
  name: string;
  license: string;
  signatureImage: string | null;
  signatureFile: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

/** Fallback before migration 016 (the pathologist printed on reports until now). */
export const DEFAULT_PATHOLOGIST: PathologistSettings = {
  name: 'Elizabeth E. Chua, MD, FPSP',
  license: 'Lic. #00078301',
  signatureImage: null,
  signatureFile: 'elizabeth-chua-signature.png',
};

export async function fetchPathologist(): Promise<{ pathologist: PathologistSettings; error?: string }> {
  if (USE_MOCK_DATA) return { pathologist: DEFAULT_PATHOLOGIST };
  const { data, error } = await supabase
    .from('lab_settings')
    .select('pathologist_name, pathologist_license, pathologist_signature, pathologist_signature_file, updated_at, updated_by')
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return { pathologist: DEFAULT_PATHOLOGIST, error: error ? explain(error) : undefined };
  return {
    pathologist: {
      name: data.pathologist_name,
      license: data.pathologist_license || '',
      signatureImage: data.pathologist_signature,
      signatureFile: data.pathologist_signature_file,
      updatedAt: data.updated_at,
      updatedBy: data.updated_by,
    },
  };
}

export async function savePathologist(
  p: { name: string; license: string; signatureImage?: string | null },
  currentUser: any,
): Promise<{ error?: string }> {
  if (USE_MOCK_DATA) return {};
  const patch: Record<string, unknown> = { pathologist_name: p.name.trim(), pathologist_license: p.license.trim() };
  if (p.signatureImage !== undefined) {
    // A new upload (or removal) replaces the old file in public/signatures
    patch.pathologist_signature = p.signatureImage;
    patch.pathologist_signature_file = null;
  }
  const { data, error } = await supabase.from('lab_settings').update(patch).eq('id', 1).select('id');
  if (error) return { error: explain(error) };
  if (!data || data.length === 0) return { error: 'Only the administrator can change the pathologist.' };
  await log(currentUser, `Updated the report pathologist (${p.name.trim()})`, 'Pathologist');
  return {};
}
