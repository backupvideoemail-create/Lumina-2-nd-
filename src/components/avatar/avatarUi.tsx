import React from 'react';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';

/**
 * Shared visual tokens for the AI Avatar Studio customer screens.
 * Presentation only — no behaviour, state or data lives here.
 */
export const GOLD_CTA =
  'bg-gradient-to-b from-[#ffd95a] via-[#ffc933] to-[#f0a800] text-[#1a1203] font-bold shadow-[0_8px_24px_-6px_rgba(255,200,60,0.55)]';
export const GOLD_OFF =
  'bg-gradient-to-b from-[#7a6a2c] to-[#53461a] text-[#1a1203]/60 font-bold opacity-80';
export const PURPLE_CTA =
  'bg-gradient-to-b from-[#8e44ff] via-[#6b21e0] to-[#4b14a8] text-white font-bold border border-violet-300/40 shadow-[0_8px_24px_-8px_rgba(139,92,246,0.8)]';
export const PURPLE_OFF =
  'bg-gradient-to-b from-[#3b2a66] to-[#251a45] text-white/50 font-bold border border-white/10';
export const FRAME =
  'rounded-2xl p-[1.5px] bg-gradient-to-br from-fuchsia-400 via-violet-500 to-fuchsia-500 shadow-[0_0_20px_-3px_rgba(217,70,239,0.55),0_0_44px_-18px_rgba(106,0,255,0.9)]';
export const FRAME_OFF = 'h-full rounded-2xl p-[1.5px] bg-gradient-to-br from-white/25 via-white/10 to-white/20';
export const INNER = 'rounded-[14.5px] bg-gradient-to-br from-[#2b1552] via-[#1a0d34] to-[#120a24]';
export const INNER_OFF = 'h-full rounded-[14.5px] bg-gradient-to-br from-[#1d1830] via-[#14102a] to-[#0f0c1e]';
export const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';
export const GOLD_TEXT = 'text-[#f5d77f]';

export const SoonPill: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span
    className={`inline-flex shrink-0 items-center rounded-full border border-[#f5d77f]/50 bg-[#f5d77f]/15 px-2.5 py-0.5 text-[11px] font-bold leading-tight text-[#f5d77f] ${className}`}
  >
    Coming Soon
  </span>
);

export const AvatarScreenShell: React.FC<{ children: React.ReactNode; size?: 'default' | 'wide' }> = ({
  children,
  size = 'default'
}) => (
  <div className="relative min-h-screen overflow-x-hidden bg-[#07080C] pb-28 text-stone-100">
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(106,0,255,0.28),transparent_68%)]"
    />
    <div
      className={`relative mx-auto px-4 pt-3 ${
        size === 'wide'
          ? 'max-w-[480px] md:max-w-3xl md:px-6 lg:max-w-6xl lg:px-8'
          : 'max-w-[480px] md:max-w-xl'
      }`}
    >
      {children}
    </div>
  </div>
);

export const AvatarBackButton: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-white hover:bg-white/10 ${FOCUS}`}
  >
    <ArrowLeft className="h-6 w-6" aria-hidden="true" />
  </button>
);

export const AvatarPageHeader: React.FC<{ onBack: () => void; backLabel: string; children: React.ReactNode }> = ({
  onBack,
  backLabel,
  children
}) => (
  <header className="mb-3 grid grid-cols-[44px_1fr_44px] items-center">
    <AvatarBackButton onClick={onBack} label={backLabel} />
    <h1 className="px-1 text-center font-display text-[22px] font-extrabold leading-tight tracking-tight text-white">
      {children}
    </h1>
    <span aria-hidden="true" />
  </header>
);

export const IconTile: React.FC<{ children: React.ReactNode; tone?: 'pink' | 'gold' | 'off'; size?: number }> = ({
  children,
  tone = 'pink',
  size = 40
}) => {
  const t =
    tone === 'gold'
      ? 'border-[#f5d77f]/55 bg-[#f5d77f]/10 text-[#f5d77f]'
      : tone === 'off'
      ? 'border-white/15 bg-white/5 text-white/45'
      : 'border-fuchsia-400/60 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(217,70,239,0.9)]';
  return (
    <span style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-xl border ${t}`}>
      {children}
    </span>
  );
};

/** Visual checkbox row. Wraps a real <input type="checkbox"> so keyboard and screen readers keep working. */
export const PermissionRow: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ checked, onChange, disabled, children }) => (
  <label className={`flex min-h-11 items-center gap-3 py-1 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      className="peer sr-only"
    />
    <span
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-[#f5d77f] ${
        checked ? 'border-fuchsia-400 bg-fuchsia-500' : 'border-fuchsia-400/80 bg-transparent'
      }`}
    >
      {checked && <Check className="h-4 w-4 text-white" strokeWidth={3} aria-hidden="true" />}
    </span>
    <span className="text-sm leading-snug text-stone-100">{children}</span>
  </label>
);

export const InfoChip: React.FC<{ icon: React.ReactNode; label: string; sub: string; off?: boolean }> = ({
  icon,
  label,
  sub,
  off
}) => (
  <div className={off ? FRAME_OFF : `${FRAME} h-full`}>
    <div className={`${off ? INNER_OFF : `${INNER} h-full`} flex min-h-[58px] items-center gap-2.5 px-2.5`}>
      <IconTile tone={off ? 'off' : 'gold'} size={34}>
        {icon}
      </IconTile>
      <span className="min-w-0">
        <span className={`block text-[12.5px] font-bold leading-tight ${off ? 'text-white/60' : 'text-white'}`}>{label}</span>
        <span className="block break-words text-[11.5px] leading-tight text-stone-300">{sub}</span>
      </span>
    </div>
  </div>
);

export const SelectorChevron: React.FC<{ off?: boolean }> = ({ off }) => (
  <ChevronRight className={`h-5 w-5 shrink-0 ${off ? 'text-white/40' : 'text-white'}`} aria-hidden="true" />
);
