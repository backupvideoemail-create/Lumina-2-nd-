import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';

interface Props {
  open: boolean;
  saving: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** One-time permission dialog for template / scene face swaps (not shown again once recorded). */
export const LikenessPermissionDialog: React.FC<Props> = ({ open, saving, error, onConfirm, onCancel }) => {
  const [checked, setChecked] = useState(false);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md" role="dialog" aria-modal="true">
      <div className="max-w-sm w-full bg-[#121118] border border-[#d4af37]/50 rounded-3xl p-5 space-y-4 shadow-2xl">
        <h3 className="text-base font-extrabold text-white flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#d4af37]" />
          <span>One-time permission</span>
        </h3>
        <p className="text-xs text-stone-300 leading-relaxed">
          Face-swap videos use the face photos you upload. Please confirm once that you only upload your own photos or media for which you have clear permission. Unauthorized impersonation or misleading use of another person&apos;s identity is prohibited.
        </p>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded accent-[#d4af37] shrink-0 cursor-pointer"
          />
          <span className="text-[11px] text-stone-200 leading-relaxed">
            I only upload my own photos or photos with clear permission, and will not impersonate or mislead about another person&apos;s identity.
          </span>
        </label>
        {error && <p className="text-[11px] text-rose-300">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-stone-200 cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            disabled={!checked || saving}
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl gold-button text-xs font-black cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Confirm & Continue'}
          </button>
        </div>
      </div>
    </div>
  );
};
