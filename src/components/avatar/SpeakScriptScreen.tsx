import React, { useEffect, useState } from 'react';
import { ArrowRight, AudioLines, ChevronRight, HelpCircle, Layers, Lock, Mic, Play, SlidersHorizontal, Wallet } from 'lucide-react';
import { AiAvatarProfile, AiAvatarDemoResult } from '../../types';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage } from './AuthorizedAvatarMedia';
import speakScriptPreviewImg from '../../assets/images/avatar_mode_speak_script_1796661330416.jpg';
import {
  AvatarPageHeader,
  AvatarScreenShell,
  FOCUS,
  FRAME,
  FRAME_OFF,
  GOLD_OFF,
  IconTile,
  INNER,
  INNER_OFF,
  InfoChip,
  PURPLE_CTA,
  PURPLE_OFF,
  SoonPill
} from './avatarUi';

interface SpeakScriptScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isGateOff: boolean;
  isModeBReady: boolean;
  onBack: () => void;
  onTryLipSync?: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

/**
 * Speak My Script is not available yet: every control below is intentionally disabled
 * and nothing is sent to the server. This screen is presentation only.
 */
export const SpeakScriptScreen: React.FC<SpeakScriptScreenProps> = ({
  avatars,
  walletBalance,
  onBack,
  onTryLipSync,
  onCreateNewAvatar
}) => {
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [imgError, setImgError] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  useEffect(() => {
    if (avatars.length > 0 && !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];

  return (
    <AvatarScreenShell>
      <AvatarPageHeader onBack={onBack} backLabel="Back to AI Avatar Studio">
        Speak My Script
      </AvatarPageHeader>

      {selectedAvatar ? (
        <div className="mb-3">
          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {avatars.map((avatar) => {
              const isSelected = selectedAvatar.id === avatar.id;
              return (
                <button
                  key={avatar.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedAvatarId(avatar.id)}
                  className={`${isSelected ? FRAME : FRAME_OFF} min-w-[190px] shrink-0 cursor-pointer text-left ${avatars.length === 1 ? 'w-full' : ''} ${FOCUS}`}
                >
                  <span className={`${isSelected ? INNER : INNER_OFF} flex min-h-[52px] items-center gap-3 px-2.5`}>
                    <AuthorizedAvatarImage src={avatar.photoPreviewUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/30" />
                    <span className="min-w-0 flex-1 truncate text-base font-bold text-white">{avatar.name}</span>
                    {avatars.length === 1 && <ChevronRight className="h-5 w-5 text-white" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <button type="button" onClick={onCreateNewAvatar} className={`${FRAME} mb-3 block w-full cursor-pointer text-left ${FOCUS}`}>
          <span className={`${INNER} flex min-h-[52px] items-center gap-3 px-3`}>
            <span className="flex-1 text-base font-bold text-white">Create My Avatar first</span>
            <ChevronRight className="h-5 w-5 text-white" aria-hidden="true" />
          </span>
        </button>
      )}

      <div className="relative aspect-[227/130] overflow-hidden rounded-2xl bg-[#1a1326] ring-1 ring-fuchsia-400/50">
        {!imgError && (
          <img
            src={speakScriptPreviewImg}
            alt="A presenter speaking naturally"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="absolute inset-0 h-full w-full object-cover object-[50%_30%]"
          />
        )}
      </div>

      <div role="status" className="mt-3 flex items-center gap-3 rounded-2xl border border-[#f5d77f]/40 bg-[#f5d77f]/10 p-3">
        <IconTile tone="gold">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </IconTile>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-tight text-white">Coming Soon</p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-stone-200">
            Speak My Script is not available yet. You can use Sing / Lip-Sync with My Audio now.
          </p>
        </div>
      </div>
      {onTryLipSync && (
        <button
          type="button"
          onClick={onTryLipSync}
          className={`mt-2 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-[15px] ${PURPLE_CTA} ${FOCUS}`}
        >
          Try Sing / Lip-Sync
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      )}

      <h2 className="mb-1.5 mt-4 text-lg font-extrabold text-white/80">What should your avatar say?</h2>
      <div aria-disabled="true" className={`${FRAME_OFF} cursor-not-allowed`}>
        <div className={`${INNER_OFF} flex min-h-[88px] flex-col justify-between p-3`}>
          <span className="text-[15px] text-stone-500">Type your script here...</span>
          <span className="self-end text-xs text-stone-500">0 / 500</span>
        </div>
      </div>

      <h2 className="mb-1.5 mt-4 text-base font-bold text-white/80">Choose Voice</h2>
      <div className="grid grid-cols-2 gap-2.5">
        {[
          { t: 'AI Voice', s: 'Use an AI-generated voice.', i: <AudioLines className="h-6 w-6" aria-hidden="true" /> },
          { t: 'My Voice', s: 'Use a voice similar to your own.', i: <Mic className="h-6 w-6" aria-hidden="true" /> }
        ].map((v) => (
          <div key={v.t} aria-disabled="true" className={`${FRAME_OFF} cursor-not-allowed`}>
            <div className={`${INNER_OFF} flex min-h-[116px] flex-col items-center justify-center gap-1 px-2 py-2.5 text-center`}>
              <span className="text-white/40">{v.i}</span>
              <span className="text-[15px] font-bold text-white/70">{v.t}</span>
              <span className="text-[11.5px] leading-tight text-stone-400">{v.s}</span>
              <SoonPill className="mt-0.5" />
            </div>
          </div>
        ))}
      </div>

      <button type="button" disabled className={`mt-3 flex min-h-12 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full text-[15px] ${PURPLE_OFF}`}>
        <Play className="h-4 w-4" aria-hidden="true" />
        Preview Voice
      </button>

      <div aria-disabled="true" className={`${FRAME_OFF} mt-3 cursor-not-allowed`}>
        <div className={`${INNER_OFF} flex min-h-[52px] items-center gap-3 px-3`}>
          <SlidersHorizontal className="h-5 w-5 text-white/45" aria-hidden="true" />
          <span className="flex-1 text-[15px] font-bold text-white/60">Visual Direction (Optional)</span>
          <ChevronRight className="h-5 w-5 text-white/40" aria-hidden="true" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <InfoChip off icon={<Layers className="h-5 w-5" aria-hidden="true" />} label="Required Credits" sub="Not available yet" />
        <InfoChip icon={<Wallet className="h-5 w-5" aria-hidden="true" />} label="Available Balance" sub={`${walletBalance} Credits`} />
      </div>

      <button type="button" disabled className={`mt-4 flex min-h-14 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full text-lg ${PURPLE_OFF}`}>
        Preview Price
        <ArrowRight className="h-5 w-5" aria-hidden="true" />
      </button>
      <button type="button" disabled className={`mt-3 flex min-h-14 w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-full text-lg ${GOLD_OFF}`}>
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1a1203]/70">
          <Play className="h-3.5 w-3.5 fill-[#c9a23a] text-[#c9a23a]" aria-hidden="true" />
        </span>
        Generate Video
      </button>
      <p className="mt-2 text-center text-xs text-stone-400">Available when Speak My Script launches.</p>

      <button
        type="button"
        onClick={() => setTutorialOpen(true)}
        className={`mx-auto mt-3 flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-[#f5d77f] hover:bg-white/10 ${FOCUS}`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
        How It Works
      </button>

      <TutorialPlayerModal isOpen={tutorialOpen} onClose={() => setTutorialOpen(false)} placement="ai_avatar_speak_script" />
    </AvatarScreenShell>
  );
};
