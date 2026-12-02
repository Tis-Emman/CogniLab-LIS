'use client';

import { ArrowUpDown } from 'lucide-react';
import { SORT_OPTIONS, SortKey } from '@/lib/sorting';

/** "Sort by" dropdown used above the record lists. */
export default function SortSelect({
  value,
  onChange,
  className = '',
}: {
  value: SortKey;
  onChange: (v: SortKey) => void;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <ArrowUpDown className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as SortKey)}
        aria-label="Sort records"
        title="Sort records"
        className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}
