'use client';

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Loader } from 'lucide-react';

type Run = <T>(label: string, task: () => Promise<T>) => Promise<T>;

const BusyContext = createContext<Run | null>(null);

/**
 * App-wide "working…" overlay for actions that take a moment (delete, cancel,
 * undo, status changes). It blocks the screen so nothing looks stuck and the
 * same action can't be clicked twice.
 *
 *   const runBusy = useBusy();
 *   await runBusy('Deleting patient…', () => deletePatient(id, user));
 */
export function BusyProvider({ children }: { children: ReactNode }) {
  const [label, setLabel] = useState<string | null>(null);
  const depth = useRef(0);

  const run = useCallback<Run>(async (text, task) => {
    depth.current += 1;
    setLabel(text);
    try {
      return await task();
    } finally {
      depth.current -= 1;
      if (depth.current === 0) setLabel(null);
    }
  }, []);

  return (
    <BusyContext.Provider value={run}>
      {children}
      {label && (
        <div
          className="fixed inset-0 z-[100] bg-black/30 flex items-center justify-center cursor-wait"
          role="alertdialog"
          aria-live="assertive"
          aria-busy="true"
          aria-label={label}
        >
          <div className="bg-white rounded-xl shadow-2xl px-6 py-5 flex items-center gap-3 min-w-[240px]">
            <Loader className="w-6 h-6 text-[#3B6255] animate-spin flex-shrink-0" />
            <div>
              <p className="font-semibold text-gray-800">{label}</p>
              <p className="text-xs text-gray-500">Please wait, don&apos;t close this page.</p>
            </div>
          </div>
        </div>
      )}
    </BusyContext.Provider>
  );
}

/** Runs an async action with the "working…" overlay. Works without the provider too. */
export function useBusy(): Run {
  const ctx = useContext(BusyContext);
  return ctx ?? (async (_label, task) => task());
}
