import React, { useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Trash2,
  CheckCircle2,
  Mic,
  UserRound,
  Sparkles
} from 'lucide-react';
import { AiAvatarProfile, TutorialPlacementId } from '../../types';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage } from './AuthorizedAvatarMedia';
import { useApp } from '../../context/AppContext';
import {
  AvatarBackButton,
  AvatarScreenShell,
  FOCUS,
  FRAME,
  GOLD_CTA,
  GOLD_OFF,
  GOLD_TEXT,
  INNER,
  SoonPill
} from './avatarUi';
import lipSyncPreviewImg from '../../assets/images/avatar_mode_lipsync_1796661329858.jpg';
import speakScriptPreviewImg from '../../assets/images/avatar_mode_speak_script_1796661330416.jpg';
import reelsSoonImg from '../../assets/images/avatar_reels_soon.webp';
import profilesBtnImg from '../../assets/images/avatar_btn_profiles.webp';
import creationsBtnImg from '../../assets/images/avatar_btn_creations.webp';
import howItWorksBtnImg from '../../assets/images/avatar_btn_how.webp';

interface AvatarHomeScreenProps {
  previewImageUrl: string;
  savedAvatars: AiAvatarProfile[];
  loadingProfiles: boolean;
  isAuthenticated: boolean;
  isGateOff: boolean;
  isModeAReady: boolean;
  isModeBReady: boolean;
  gateReason?: string;
  onBackToStudioHub: () => void;
  onRequireAuth: () => void;
  onCreateAvatar: () => void;
  onEditAvatar: (profile: AiAvatarProfile) => void;
  onDeleteAvatar: (profileId: string) => Promise<{ ok: boolean; error?: string }>;
  onSelectLipSync: () => void;
  onSelectSpeakScript: () => void;
  onSelectCustomLook: () => void;
}

export const AvatarHomeScreen: React.FC<AvatarHomeScreenProps> = ({
  previewImageUrl,
  savedAvatars,
  loadingProfiles,
  isAuthenticated,
  isGateOff,
  isModeAReady,
  isModeBReady,
  gateReason,
  onBackToStudioHub,
  onRequireAuth,
  onCreateAvatar,
  onEditAvatar,
  onDeleteAvatar,
  onSelectLipSync,
  onSelectSpeakScript,
  onSelectCustomLook
}) => {
  const { setActiveTab } = useApp();
  const [heroImgError, setHeroImgError] = useState(false);
  const [lipSyncImgError, setLipSyncImgError] = useState(false);
  const [speakImgError, setSpeakImgError] = useState(false);
  const [tutorialPlacement, setTutorialPlacement] = useState<TutorialPlacementId | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [profileActionError, setProfileActionError] = useState<string | null>(null);

  const maxProfiles = 5;
  const activeCount = savedAvatars.length;
  const atProfileLimit = activeCount >= maxProfiles;

  const handleConfirmDelete = async (profileId: string) => {
    setDeletingId(profileId);
    setProfileActionError(null);
    const res = await onDeleteAvatar(profileId);
    setDeletingId(null);
    setConfirmDeleteId(null);
    if (!res.ok) {
      setProfileActionError(res.error || 'Could not delete Avatar Profile.');
    }
  };

  return (
    <AvatarScreenShell>
      <header className="mb-3 grid grid-cols-[44px_1fr_44px] items-start">
        <AvatarBackButton onClick={onBackToStudioHub} label="Back to Creator Studio" />
        <div className="px-1 text-center">
          <h1 className="font-display text-[28px] font-extrabold leading-[1.1] tracking-tight text-white">
            AI Avatar <span className={GOLD_TEXT}>Studio</span>
          </h1>
          <p className="mt-1 text-[13px] leading-snug text-stone-300">Make your photo speak or lip-sync to audio.</p>
        </div>
        <span aria-hidden="true" />
      </header>

      {!isGateOff && !isModeAReady && (
        <div role="status" className="mb-3 rounded-2xl border border-[#f5d77f]/40 bg-[#f5d77f]/10 p-3 text-[13px] leading-snug text-stone-100">
          Avatar creation is temporarily unavailable. You can still save and manage your Avatar Profiles.
        </div>
      )}

      {/* Hero */}
      <div className="relative aspect-[11/5] overflow-hidden rounded-2xl bg-[#14101f] ring-1 ring-white/10">
        {!heroImgError ? (
          <img
            src={previewImageUrl}
            alt="AI Avatar Studio preview"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgError(true)}
            className="absolute inset-0 h-full w-full object-cover object-[50%_20%]"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#1e1530] via-[#12151D] to-[#0c1a1f]">
            <UserRound className="h-12 w-12 text-purple-300" aria-hidden="true" />
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onCreateAvatar}
        disabled={atProfileLimit}
        className={`relative z-10 mx-auto -mt-7 flex min-h-14 w-[94%] cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-center text-lg leading-tight active:scale-[0.98] ${
          atProfileLimit ? `${GOLD_OFF} cursor-not-allowed text-base` : GOLD_CTA
        } ${FOCUS}`}
      >
        {atProfileLimit ? (
          <span>5 / 5 Profiles Saved — Delete One to Add</span>
        ) : (
          <>
            <span>Create My Avatar</span>
            <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
          </>
        )}
      </button>

      {/* Modes */}
      <div className="mt-4 space-y-3">
        <button type="button" onClick={onSelectLipSync} className={`${FRAME} block w-full cursor-pointer text-left ${FOCUS}`}>
          <span className={`${INNER} flex items-center gap-2.5 p-2`}>
            <span className="relative block h-[96px] w-[34%] shrink-0 overflow-hidden rounded-xl bg-[#0c151a] ring-1 ring-white/10">
              {!lipSyncImgError ? (
                <img
                  src={lipSyncPreviewImg}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setLipSyncImgError(true)}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold leading-tight text-white">Sing / Lip-Sync with My Audio</span>
              <span className="mt-1 block text-[13px] leading-snug text-stone-300">Add any music or audio and create a lip-sync video.</span>
            </span>
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${GOLD_CTA}`}>
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </span>
          </span>
        </button>

        <button type="button" onClick={onSelectSpeakScript} className={`${FRAME} block w-full cursor-pointer text-left ${FOCUS}`}>
          <span className={`${INNER} flex items-center gap-2.5 p-2`}>
            <span className="relative block h-[96px] w-[34%] shrink-0 overflow-hidden rounded-xl bg-[#1a1326] ring-1 ring-white/10">
              {!speakImgError ? (
                <img
                  src={speakScriptPreviewImg}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setSpeakImgError(true)}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold leading-tight text-white">Speak My Script</span>
              <span className="mt-1 block text-[13px] leading-snug text-stone-300">Type your words and create a talking video.</span>
              {!isModeBReady && <SoonPill className="mt-1.5" />}
            </span>
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${GOLD_CTA}`}>
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </span>
          </span>
        </button>

        <button type="button" onClick={onSelectCustomLook} className={`${FRAME} block w-full cursor-pointer text-left ${FOCUS}`}>
          <span className={`${INNER} flex items-center gap-2.5 p-2`}>
            <span className="relative flex h-[96px] w-[34%] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-[#2a1548] via-[#171229] to-[#2b200c] ring-1 ring-[#f5d77f]/30">
              <svg viewBox="0 0 110 88" className="h-full w-full p-1" aria-hidden="true">
                <rect x="8" y="14" width="38" height="58" rx="8" fill="#130d24" stroke="#f5d77f" strokeWidth="1.5" />
                <circle cx="27" cy="36" r="10" fill="none" stroke="#f5d77f" strokeWidth="1.6" />
                <path d="M16 62 C18 49 36 49 38 62" fill="none" stroke="#e9d5ff" strokeWidth="1.5" />
                <path d="M51 43 L59 43" stroke="#f5d77f" strokeWidth="2" strokeLinecap="round" />
                <path d="M56 39 L60 43 L56 47" fill="none" stroke="#f5d77f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <rect x="64" y="10" width="38" height="66" rx="8" fill="#130d24" stroke="#c084fc" strokeWidth="1.5" />
                <circle cx="83" cy="27" r="7" fill="none" stroke="#f5d77f" strokeWidth="1.6" />
                <path d="M74 39 L92 39 L94 69 L87 69 L83 51 L79 69 L72 69 Z" fill="none" stroke="#c084fc" strokeWidth="1.4" strokeLinejoin="round" />
              </svg>
              <Sparkles className="absolute right-1.5 top-1.5 h-3.5 w-3.5 text-[#f5d77f]" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold leading-tight text-white">Custom Look Avatar</span>
              <span className="mt-1 block text-[13px] leading-snug text-stone-300">Upload 2 photos, pick a look & create a talking video.</span>
              <span className="mt-1 block text-[11px] font-semibold text-[#f5d77f]">Two Photos · Look Swap FREE at Launch</span>
            </span>
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${GOLD_CTA}`}>
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </span>
          </span>
        </button>

        <div aria-disabled="true" role="img" aria-label="Cinematic Avatar Reels, coming soon" className="cursor-not-allowed">
          <img src={reelsSoonImg} alt="" draggable={false} className="block h-auto w-full select-none mix-blend-lighten" />
        </div>
      </div>

      {/* Shortcuts */}
      <nav aria-label="Avatar shortcuts" className="mt-3 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => document.getElementById('avatar-profiles')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          aria-label="My Avatar Profiles"
          className={`block cursor-pointer rounded-2xl transition-transform active:scale-[0.97] ${FOCUS}`}
        >
          <img src={profilesBtnImg} alt="" draggable={false} className="block h-auto w-full select-none mix-blend-lighten" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('creations')}
          aria-label="My Creations"
          className={`block cursor-pointer rounded-2xl transition-transform active:scale-[0.97] ${FOCUS}`}
        >
          <img src={creationsBtnImg} alt="" draggable={false} className="block h-auto w-full select-none mix-blend-lighten" />
        </button>
        <button
          type="button"
          onClick={() => setTutorialPlacement('ai_avatar_studio')}
          aria-label="How It Works"
          className={`block cursor-pointer rounded-2xl transition-transform active:scale-[0.97] ${FOCUS}`}
        >
          <img src={howItWorksBtnImg} alt="" draggable={false} className="block h-auto w-full select-none mix-blend-lighten" />
        </button>
      </nav>

      {/* Saved profiles (existing behaviour: max 5, edit, confirm-delete, sign-in prompt) */}
      <section id="avatar-profiles" className="mt-6 scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-extrabold tracking-tight text-white">
              My Avatar Profiles ({activeCount} / {maxProfiles})
            </h2>
            <p className="text-xs text-stone-400">Saved privately to your account. Reuse a profile with one tap.</p>
          </div>
          {!isAuthenticated && (
            <button
              type="button"
              onClick={onRequireAuth}
              className={`min-h-11 cursor-pointer rounded-xl bg-white/10 px-3.5 py-1.5 text-xs font-bold text-[#f5d77f] hover:bg-white/15 ${FOCUS}`}
            >
              Sign In to Save Profiles
            </button>
          )}
        </div>

        {profileActionError && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-200">
            {profileActionError}
          </div>
        )}

        {loadingProfiles ? (
          <div className="rounded-2xl border border-white/10 bg-[#12151D] p-5 text-xs text-stone-400">Loading your Avatar Profiles…</div>
        ) : savedAvatars.length === 0 ? (
          <div className="space-y-1 rounded-2xl border border-dashed border-white/15 bg-[#12151D] p-5 text-center">
            <p className="text-sm font-bold text-white">No Avatar Profiles Yet</p>
            <p className="text-xs text-stone-400">Tap "Create My Avatar" to add your photo (up to 5 profiles).</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {savedAvatars.map((avatar) => {
              const isConfirming = confirmDeleteId === avatar.id;
              const isDeleting = deletingId === avatar.id;
              return (
                <div key={avatar.id} className={FRAME}>
                  <div className={`${INNER} flex flex-col gap-3 p-3`}>
                    <div className="flex items-center gap-3">
                      <AuthorizedAvatarImage
                        src={avatar.photoPreviewUrl}
                        alt={avatar.name}
                        className="h-14 w-14 shrink-0 rounded-xl border border-[#d4af37]/40 object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="truncate text-sm font-bold text-white">{avatar.name}</p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-300">
                          {avatar.photoConsentAccepted && (
                            <span className="inline-flex items-center gap-1 text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Photo permission saved
                            </span>
                          )}
                          {avatar.voiceSamplePreviewUrl && (
                            <span className="inline-flex items-center gap-1 text-purple-300">
                              <Mic className="h-3 w-3" aria-hidden="true" /> Voice saved
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {isConfirming ? (
                      <div className="flex items-center gap-2 border-t border-white/10 pt-2">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleConfirmDelete(avatar.id)}
                          className={`min-h-11 flex-1 cursor-pointer rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50 ${FOCUS}`}
                        >
                          {isDeleting ? 'Deleting…' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className={`min-h-11 cursor-pointer rounded-xl bg-white/10 px-4 py-1.5 text-xs font-semibold text-stone-200 hover:bg-white/15 ${FOCUS}`}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 border-t border-white/10 pt-2">
                        <button
                          type="button"
                          onClick={() => onEditAvatar(avatar)}
                          className={`inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white/5 px-3 py-1.5 text-xs font-semibold text-stone-200 hover:bg-white/10 ${FOCUS}`}
                        >
                          <Edit3 className="h-3.5 w-3.5 text-[#f5d77f]" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileActionError(null);
                            setConfirmDeleteId(avatar.id);
                          }}
                          className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white/5 px-4 py-1.5 text-xs font-semibold text-stone-300 hover:bg-rose-950/60 hover:text-rose-200 ${FOCUS}`}
                          aria-label={`Delete ${avatar.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {tutorialPlacement && (
        <TutorialPlayerModal isOpen={true} onClose={() => setTutorialPlacement(null)} placement={tutorialPlacement} />
      )}
    </AvatarScreenShell>
  );
};
