'use client';

import { useRef, useState } from 'react';
import { Upload, Trash2, Loader } from 'lucide-react';
import { processSignatureFile } from '@/lib/signatures';

interface Props {
  /** Uploaded signature (PNG data URL), or null */
  value: string | null;
  /** Older signature kept as a file in public/signatures (shown until replaced) */
  legacyFile?: string | null;
  /** New cleaned image, or null to remove the signature */
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
}

/**
 * Upload a photo or scan of a signature. It is cropped to the signature and put
 * on a white background automatically, then previewed as it will print.
 */
export default function SignatureUpload({ value, legacyFile, onChange, disabled }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await processSignatureFile(file));
    } catch (e: any) {
      setError(e?.message || 'The image could not be processed.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const showing = value || (legacyFile ? `/signatures/${legacyFile}` : null);

  return (
    <div className="space-y-2">
      <div className="h-24 bg-white border border-gray-300 rounded-lg flex items-center justify-center overflow-hidden">
        {busy ? (
          <span className="text-sm text-gray-500 flex items-center gap-2"><Loader className="w-4 h-4 animate-spin" /> Cleaning up the image…</span>
        ) : showing ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={showing} alt="Signature preview" className="max-h-20 max-w-full object-contain" />
        ) : (
          <span className="text-sm text-gray-400 italic">No signature uploaded</span>
        )}
      </div>
      {!value && legacyFile && !busy && (
        <p className="text-xs text-amber-700">Old signature file ({legacyFile}). Upload an image to replace it.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || busy}
          className="px-3 py-2 rounded-lg border border-[#3B6255] text-[#3B6255] text-sm font-semibold hover:bg-[#F0F4F1] disabled:opacity-50 flex items-center gap-2"
        >
          <Upload className="w-4 h-4" /> {showing ? 'Replace signature' : 'Upload signature'}
        </button>
        {showing && (
          <button
            type="button"
            onClick={() => { setError(null); onChange(null); }}
            disabled={disabled || busy}
            className="px-3 py-2 rounded-lg text-red-600 text-sm font-semibold hover:bg-red-50 disabled:opacity-50 flex items-center gap-2"
          >
            <Trash2 className="w-4 h-4" /> Remove
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500">PNG or JPG of the signature on plain paper. It&apos;s cropped and put on a white background automatically.</p>
      {error && <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{error}</p>}
    </div>
  );
}
