import React, { useState, useRef } from 'react';
import {
  ArrowLeft,
  Music2,
  UserPlus,
  AlertCircle,
  Sparkles,
  Lock,
  HelpCircle
} from 'lucide-react';
import { AiAvatarProfile, AiAvatarDemoResult } from '../../types';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';

interface LipSyncScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isGateOff: boolean;
  onBack: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

export const LipSyncScreen: React.FC<LipSyncScreenProps> = ({
  avatars,
  walletBalance,
  isGateOff,
  onBack,
  onCreateNewAvatar,
  onPreviewResult
}) => {
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [audioName, setAudioName] = useState<string>('');
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>('');
  const [visualDirection, setVisualDirection] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];

  const handleAudioSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setAudioName(file.name);
    setAudioPreviewUrl(URL.createObjectURL(file));
  };

  const handlePreview = () => {
    if (!selectedAvatar) {
      setFormError('Please select or create an Avatar photo first.');
      return;
    }
    if (!audioPreviewUrl) {
      setFormError('Please upload a song or audio clip to lip-sync.');
      return;
    }
    setFormError(null);
    onPreviewResult({
      id: `avatar_lipsync_demo_${Date.now()}`,
      mode: 'lip_sync',
      avatarName: selectedAvatar.name,
      avatarPhotoUrl: selectedAvatar.photoPreviewUrl,
      audioName: audioName || 'Uploaded Audio Track',
      visualDirection: visualDirection.trim() || undefined,
      stage: 'creating_video',
      createdAt: new Date().toISOString(),
      isDemoPreview: true
    });
  };

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to AI Avatar Studio"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                Sing / Lip-Sync with My Audio
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Direct Photo + Audio → InfiniteTalk Fast (no extra TTS or Voice Clone call)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTutorialOpen(true)}
            className="min-h-[40px] px-3 py-1.5 rounded-xl luxury-irid-thin text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            <span>How It Works</span>
          </button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {formError && (
          <div className="p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/45 text-xs text-rose-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* 1. Select Avatar */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white">1. Select Avatar Photo</h2>
            <button
              type="button"
              onClick={onCreateNewAvatar}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>New Avatar</span>
            </button>
          </div>

          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {avatars.map((avatar) => {
              const isSelected = selectedAvatar?.id === avatar.id;
              return (
                <button
                  key={avatar.id}
                  type="button"
                  onClick={() => setSelectedAvatarId(avatar.id)}
                  className={`min-w-[140px] p-2.5 rounded-2xl border text-left transition-all cursor-pointer shrink-0 ${
                    isSelected
                      ? 'bg-[#1B1F29] border-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.2)]'
                      : 'bg-[#07080C] border-white/10 hover:border-white/25'
                  }`}
                >
                  <img
                    src={avatar.photoPreviewUrl}
                    alt={avatar.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-24 rounded-xl object-cover mb-2"
                  />
                  <p className="text-xs font-bold text-white truncate">{avatar.name}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Upload Audio / Song */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-cyan-500/35 space-y-3">
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            2. Upload Your Song or Audio Track
          </h2>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
            onChange={handleAudioSelect}
            className="hidden"
          />

          {audioPreviewUrl ? (
            <div className="p-3 rounded-xl bg-[#07080C] border border-cyan-400/35 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cyan-200 truncate">{audioName}</span>
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  Change Audio
                </button>
              </div>
              <audio controls src={audioPreviewUrl} className="w-full h-10" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="w-full min-h-[100px] rounded-2xl border border-dashed border-cyan-400/45 bg-[#20242F]/70 hover:bg-[#20242F] flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors"
            >
              <Music2 className="w-6 h-6 text-cyan-300" />
              <span className="text-sm font-bold text-white">Tap to Upload Song or Audio Clip</span>
              <span className="text-xs text-stone-400">MP3, WAV, or M4A · Direct InfiniteTalk Fast route</span>
            </button>
          )}
        </section>

        {/* 3. Optional Visual Direction */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-2">
          <label htmlFor="lipsync-visual-direction" className="text-sm sm:text-base font-extrabold text-white block">
            3. Visual Direction (Optional)
          </label>
          <textarea
            id="lipsync-visual-direction"
            rows={2}
            value={visualDirection}
            onChange={(e) => setVisualDirection(e.target.value)}
            placeholder="e.g., Expressive singing mood, natural head movement, warm stage lighting"
            className="w-full p-3 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-cyan-400 resize-y"
          />
        </section>

        {/* Balance + Generate Preview */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-[#d4af37]/35 space-y-4">
          <div className="flex items-center justify-between text-xs">
            <span className="text-stone-400">Available Balance: <strong className="text-white tabular-nums">{walletBalance} Credits</strong></span>
            <span className="text-[#f5d77f] font-semibold">Live quote pending Batch 2</span>
          </div>

          <button
            type="button"
            onClick={handlePreview}
            className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl gold-button text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            {isGateOff ? <Lock className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            <span>
              {isGateOff ? 'Preview Result Screen (Demo · Gate OFF)' : 'Preview Result Screen (Batch 1 Demo)'}
            </span>
          </button>
        </section>
      </div>

      <TutorialPlayerModal
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        placement="ai_avatar_lipsync"
      />
    </div>
  );
};
