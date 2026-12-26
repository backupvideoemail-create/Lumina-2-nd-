import React, { useState } from 'react';
import { Lock, ArrowLeft } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AiAvatarProfile } from '../../types';
import { getDisplayedSpendableBalance } from '../../utils/walletDisplay';
import { AvatarHomeScreen } from './AvatarHomeScreen';
import { CreateAvatarScreen } from './CreateAvatarScreen';
import { SpeakScriptScreen } from './SpeakScriptScreen';
import { LipSyncScreen } from './LipSyncScreen';
import { CustomLookAvatarScreen } from './CustomLookAvatarScreen';
import { AvatarResultScreen } from './AvatarResultScreen';
import previewHeroImage from '../../assets/images/avatar_studio_preview_1796656568819.webp';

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
  const {
    user,
    aiAvatarGate,
    wallet,
    isAdmin,
    serverAdminVerified,
    avatarPreviewDemoMode,
    avatarScreen,
    setAvatarScreen,
    activeAvatarResult,
    setActiveAvatarResult,
    minimizeAvatarResult,
    aiAvatarProfiles,
    loadingAiAvatarProfiles,
    createAiAvatarProfile,
    updateAiAvatarProfile,
    uploadAvatarReadyLook,
    saveAvatarPendingLook,
    getAvatarPreviewLookQuote,
    checkAvatarPreviewLookStatus,
    prepareAvatarProfileCustomLook,
    fetchCustomLookTemplates,
    deleteAiAvatarProfile,
    setAuthModalOpen,
    setActiveTab,
    retryCustomLookVideoOnly
  } = useApp();

  const screen = avatarScreen;
  const setScreen = setAvatarScreen;
  const [createReturnScreen, setCreateReturnScreen] = useState<'home' | 'speak_script' | 'lip_sync'>('home');
  const [editingProfile, setEditingProfile] = useState<AiAvatarProfile | null>(null);
  const [demoAvatars, setDemoAvatars] = useState<AiAvatarProfile[]>(INITIAL_DEMO_AVATARS);
  const activeResult = activeAvatarResult;
  const setActiveResult = setActiveAvatarResult;

  const isAuthenticated = Boolean(user);
  const isDemoMode = !isAuthenticated && avatarPreviewDemoMode;
  const savedAvatars = isAuthenticated ? aiAvatarProfiles : isDemoMode ? demoAvatars : [];

  const isVerifiedAdminUser = Boolean(isAdmin && serverAdminVerified);
  const canPreviewWhenOff = Boolean(isVerifiedAdminUser || import.meta.env.DEV || avatarPreviewDemoMode);
  const isGateOff = !aiAvatarGate.enabled;
  const isModeAReady = Boolean(aiAvatarGate.enabled && (aiAvatarGate.modeAReady ?? aiAvatarGate.providerReady));
  const isModeBReady = Boolean(aiAvatarGate.enabled && aiAvatarGate.modeBReady === true);
  const isModeBPresetReady = Boolean(aiAvatarGate.enabled && (aiAvatarGate.modeBPresetReady ?? aiAvatarGate.modeBReady));
  const isModeBMyVoiceReady = Boolean(aiAvatarGate.enabled && (aiAvatarGate.modeBMyVoiceReady ?? aiAvatarGate.modeBReady));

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
        existingProfile={editingProfile}
        activeCount={savedAvatars.length}
        maxProfiles={5}
        isDemoMode={isDemoMode}
        onBack={() => {
          setEditingProfile(null);
          setScreen(createReturnScreen);
          setCreateReturnScreen('home');
        }}
        onCreateProfile={createAiAvatarProfile}
        onUpdateProfile={updateAiAvatarProfile}
        onUploadReadyLook={uploadAvatarReadyLook}
        onSavePendingLook={saveAvatarPendingLook}
        onGetPreviewLookQuote={getAvatarPreviewLookQuote}
        onCheckPreviewLookStatus={checkAvatarPreviewLookStatus}
        onPrepareCustomLook={prepareAvatarProfileCustomLook}
        onFetchLookTemplates={fetchCustomLookTemplates}
        headSwapPaused={Boolean(
          isGateOff ||
          !isModeAReady ||
          aiAvatarGate.headSwapEnabled === false ||
          aiAvatarGate.headSwapKillSwitchEnabled === false ||
          aiAvatarGate.headSwapSpendLimitReached === true
        )}
        onSaveDemoProfile={(profile, goToLipSync) => {
          setDemoAvatars((prev) => {
            const exists = prev.some((p) => p.id === profile.id);
            return exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [profile, ...prev].slice(0, 5);
          });
          setEditingProfile(null);
          const next = goToLipSync ? 'lip_sync' : createReturnScreen;
          setCreateReturnScreen('home');
          setScreen(next);
        }}
        onSaved={(goToLipSync) => {
          setEditingProfile(null);
          const next = goToLipSync ? 'lip_sync' : createReturnScreen;
          setCreateReturnScreen('home');
          setScreen(next);
        }}
        onOpenLipSync={() => {
          setEditingProfile(null);
          setCreateReturnScreen('home');
          setScreen('lip_sync');
        }}
        onOpenSpeakScript={() => {
          setEditingProfile(null);
          setCreateReturnScreen('home');
          setScreen('speak_script');
        }}
        onGoHome={() => {
          setEditingProfile(null);
          setCreateReturnScreen('home');
          setScreen('home');
        }}
      />
    );
  }

  if (screen === 'speak_script') {
    return (
      <SpeakScriptScreen
        avatars={savedAvatars}
        walletBalance={getDisplayedSpendableBalance(wallet)}
        isVerifiedAdminUser={isVerifiedAdminUser}
        isAuthenticated={isAuthenticated}
        isDemoMode={isDemoMode}
        isGateOff={isGateOff}
        isModeBReady={isModeBReady}
        isModeBPresetReady={isModeBPresetReady}
        isModeBMyVoiceReady={isModeBMyVoiceReady}
        onRequireAuth={() => setAuthModalOpen(true)}
        onBack={() => setScreen('home')}
        onTryLipSync={() => setScreen('lip_sync')}
        onCreateNewAvatar={() => {
          if (!isAuthenticated && !isDemoMode) {
            setAuthModalOpen(true);
            return;
          }
          setEditingProfile(null);
          setCreateReturnScreen('speak_script');
          setScreen('create_avatar');
        }}
        onEditAvatar={(profile) => {
          if (!isAuthenticated && !isDemoMode) {
            setAuthModalOpen(true);
            return;
          }
          setEditingProfile(profile);
          setCreateReturnScreen('speak_script');
          setScreen('create_avatar');
        }}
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
        walletBalance={getDisplayedSpendableBalance(wallet)}
        isVerifiedAdminUser={isVerifiedAdminUser}
        isAuthenticated={isAuthenticated}
        isDemoMode={isDemoMode}
        isGateOff={isGateOff}
        isModeAReady={isModeAReady}
        onRequireAuth={() => setAuthModalOpen(true)}
        onBack={() => setScreen('home')}
        onCreateNewAvatar={() => {
          if (!isAuthenticated && !isDemoMode) {
            setAuthModalOpen(true);
            return;
          }
          setEditingProfile(null);
          setScreen('create_avatar');
        }}
        onPreviewResult={(res) => {
          setActiveResult(res);
          setScreen('result');
        }}
      />
    );
  }

  if (screen === 'custom_look') {
    return (
      <CustomLookAvatarScreen
        avatars={savedAvatars}
        walletBalance={getDisplayedSpendableBalance(wallet)}
        isVerifiedAdminUser={isVerifiedAdminUser}
        isAuthenticated={isAuthenticated}
        isGateOff={isGateOff}
        isModeAReady={isModeAReady}
        isModeBPresetReady={isModeBPresetReady}
        isModeBMyVoiceReady={isModeBMyVoiceReady}
        onRequireAuth={() => setAuthModalOpen(true)}
        onBack={() => setScreen('home')}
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
        isVerifiedAdminUser={isVerifiedAdminUser}
        onBack={() =>
          setScreen(
            activeResult.mode === 'lip_sync'
              ? 'lip_sync'
              : activeResult.mode === 'custom_look'
              ? 'custom_look'
              : 'speak_script'
          )
        }
        onMinimize={minimizeAvatarResult}
        onOpenCreations={() => setActiveTab('creations')}
        onRetryVideo={
          activeResult.mode === 'custom_look' && activeResult.generationId
            ? async (genId) => {
                const retryRes = await retryCustomLookVideoOnly({ generationId: genId });
                if (retryRes.ok && retryRes.generation) {
                  setActiveResult({
                    ...activeResult,
                    id: retryRes.generation.id,
                    generationId: retryRes.generation.id,
                    status: retryRes.generation.status,
                    providerStatus: retryRes.generation.providerStatus,
                    stage: retryRes.stage || 'creating_video',
                    creditCost: retryRes.generation.creditCost,
                    chargeStatus: retryRes.generation.chargeStatus,
                    errorMessage: undefined,
                    refundStatus: 'none',
                    resultVideoUrl: undefined,
                    headSwapFileId: retryRes.generation.headSwapFileId || activeResult.headSwapFileId,
                    headSwapPreviewUrl: retryRes.generation.headSwapPreviewUrl || activeResult.headSwapPreviewUrl,
                    videoRetryEligible: retryRes.generation.videoRetryEligible ?? true,
                    createdAt: retryRes.generation.createdAt
                  });
                }
                return { ok: retryRes.ok, error: retryRes.error };
              }
            : undefined
        }
      />
    );
  }

  return (
    <AvatarHomeScreen
      previewImageUrl={PREVIEW_HERO_IMAGE}
      savedAvatars={savedAvatars}
      loadingProfiles={loadingAiAvatarProfiles}
      isAuthenticated={isAuthenticated}
      isGateOff={isGateOff}
      isModeAReady={isModeAReady}
      isModeBReady={isModeBReady}
      gateReason={aiAvatarGate.reason}
      onBackToStudioHub={onBackToStudioHub}
      onRequireAuth={() => setAuthModalOpen(true)}
      onCreateAvatar={() => {
        if (!isAuthenticated && !isDemoMode) {
          setAuthModalOpen(true);
          return;
        }
        setEditingProfile(null);
        setScreen('create_avatar');
      }}
      onEditAvatar={(profile) => {
        if (!isAuthenticated && !isDemoMode) {
          setAuthModalOpen(true);
          return;
        }
        setEditingProfile(profile);
        setScreen('create_avatar');
      }}
      onDeleteAvatar={async (profileId) => {
        if (editingProfile?.id === profileId) {
          setEditingProfile(null);
        }
        if (isDemoMode || !isAuthenticated) {
          setDemoAvatars((prev) => prev.filter((p) => p.id !== profileId));
          return { ok: true };
        }
        return await deleteAiAvatarProfile(profileId);
      }}
      onSelectLipSync={() => setScreen('lip_sync')}
      onSelectSpeakScript={() => setScreen('speak_script')}
    />
  );
};
