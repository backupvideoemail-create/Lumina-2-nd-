import React, { useState } from 'react';
import { Lock, ArrowLeft } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AiAvatarProfile, AiAvatarDemoResult } from '../../types';
import { AvatarHomeScreen } from './AvatarHomeScreen';
import { CreateAvatarScreen } from './CreateAvatarScreen';
import { SpeakScriptScreen } from './SpeakScriptScreen';
import { LipSyncScreen } from './LipSyncScreen';
import { AvatarResultScreen } from './AvatarResultScreen';
import previewHeroImage from '../../assets/images/avatar_studio_preview_1796656568819.jpg';

const PREVIEW_HERO_IMAGE = previewHeroImage;

const INITIAL_DEMO_AVATARS: AiAvatarProfile[] = [
  {
    id: 'avatar_demo_studio_host',
    name: 'Studio Host (Demo)',
    photoPreviewUrl: PREVIEW_HERO_IMAGE,
    photoConsentAccepted: true,
    voiceConsentAccepted: false,
    createdAt: '2026-12-07T00:00:00.000Z',
    isLocalDemo: true
  }
];

interface AvatarStudioShellProps {
  onBackToStudioHub: () => void;
}

export const AvatarStudioShell: React.FC<AvatarStudioShellProps> = ({ onBackToStudioHub }) => {
  const { aiAvatarGate, wallet, isAdmin, serverAdminVerified, avatarPreviewDemoMode } = useApp();

  const [screen, setScreen] = useState<'home' | 'create_avatar' | 'speak_script' | 'lip_sync' | 'result'>('home');
  const [savedAvatars, setSavedAvatars] = useState<AiAvatarProfile[]>(INITIAL_DEMO_AVATARS);
  const [activeResult, setActiveResult] = useState<AiAvatarDemoResult | null>(null);

  const canPreviewWhenOff = Boolean((isAdmin && serverAdminVerified) || import.meta.env.DEV || avatarPreviewDemoMode);
  const isGateOff = !aiAvatarGate.enabled;

  // Hard client-side gate when AI_AVATAR_ENABLED=false and visitor is not in authorized preview
  if (isGateOff && !canPreviewWhenOff) {
    return (
      <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100 flex flex-col">
        <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
          <div className="max-w-3xl mx-auto flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToStudioHub}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center cursor-pointer"
              aria-label="Back to Studio Hub"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-lg font-extrabold font-display text-white">AI Avatar Studio</h1>
          </div>
        </header>

        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full p-6 rounded-3xl bg-[#12151D] border border-white/10 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-purple-500/15 border border-purple-400/35 flex items-center justify-center">
              <Lock className="w-7 h-7 text-pink-300" />
            </div>
            <h2 className="text-xl font-extrabold font-display text-white">
              AI Avatar Studio Coming Soon
            </h2>
            <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
              This feature is currently unavailable while release verification checks are underway. Existing FaceSwap and Templates remain fully active.
            </p>
            <button
              type="button"
              onClick={onBackToStudioHub}
              className="w-full min-h-[44px] py-3 px-4 rounded-xl gold-button text-sm font-bold cursor-pointer"
            >
              Back to Studio Hub
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === 'create_avatar') {
    return (
      <CreateAvatarScreen
        onBack={() => setScreen('home')}
        onSaveAvatar={(avatar, goToSpeakScript) => {
          setSavedAvatars((prev) => [avatar, ...prev]);
          setScreen(goToSpeakScript ? 'speak_script' : 'home');
        }}
      />
    );
  }

  if (screen === 'speak_script') {
    return (
      <SpeakScriptScreen
        avatars={savedAvatars}
        walletBalance={wallet?.balance ?? 0}
        isGateOff={isGateOff}
        onBack={() => setScreen('home')}
        onCreateNewAvatar={() => setScreen('create_avatar')}
        onPreviewResult={(res) => {
          setActiveResult(res);
          setScreen('result');
        }}
      />
    );
  }

  if (screen === 'lip_sync') {
    return (
      <LipSyncScreen
        avatars={savedAvatars}
        walletBalance={wallet?.balance ?? 0}
        isGateOff={isGateOff}
        onBack={() => setScreen('home')}
        onCreateNewAvatar={() => setScreen('create_avatar')}
        onPreviewResult={(res) => {
          setActiveResult(res);
          setScreen('result');
        }}
      />
    );
  }

  if (screen === 'result' && activeResult) {
    return (
      <AvatarResultScreen
        result={activeResult}
        onBack={() => setScreen(activeResult.mode === 'lip_sync' ? 'lip_sync' : 'speak_script')}
      />
    );
  }

  return (
    <AvatarHomeScreen
      previewImageUrl={PREVIEW_HERO_IMAGE}
      savedAvatars={savedAvatars}
      isGateOff={isGateOff}
      onBackToStudioHub={onBackToStudioHub}
      onCreateAvatar={() => setScreen('create_avatar')}
      onSelectLipSync={() => setScreen('lip_sync')}
      onSelectSpeakScript={() => setScreen('speak_script')}
    />
  );
};
