import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Plus,
  Upload,
  Image as ImageIcon,
  Video as VideoIcon,
  Trash2,
  Check,
  Sparkles,
  Edit2,
  Eye,
  EyeOff,
  Star,
  Sliders,
  Film,
  Layers,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  Clock,
  RefreshCw,
  Flame,
  Zap,
  CheckCircle2,
  AlertCircle,
  Key,
  ShieldCheck,
  Lock,
  Wand2,
  AlertTriangle,
  HardDrive,
  Cloud,
  Info,
  UserCheck,
  CreditCard,
  GripVertical,
  ChevronUp,
  ChevronDown,
  Play,
  Pause,
  FlaskConical
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  Template,
  TemplateEngine,
  TemplateInputType,
  TemplateInputDef,
  TemplateExecutionRecipe,
  FaceSwapScene,
  TutorialPlacementId,
  TutorialVideoItem,
  TutorialsByPlacement,
  TutorialPlacementGuide,
  TutorialGuidesByPlacement,
  TemplateCustomOption,
  TemplateCustomOptionCapability,
  MAX_CUSTOM_OPTIONS_PER_TEMPLATE,
  MAX_CUSTOM_OPTION_LABEL_LENGTH,
  MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH,
  AVATAR_LOOK_CATEGORIES,
  AVATAR_LOOK_BODY_BUILDS,
  AvatarLookBodyBuild,
  AvatarLookCategory,
  AvatarLookPose,
  AvatarHeadSwapGateConfig
} from '../types';
import {
  getAllowedCustomOptionCapabilities,
  CAPABILITY_LABELS,
  generateLocalCustomOptionDrafts,
  CustomOptionDraft,
  validateAndSanitizeTemplateCustomOptions
} from '../services/validation/customOptionsHelper';
import {
  normalizeTemplateReadinessStatus,
  normalizeFaceSwapSceneAdminStatus,
  CanonicalTemplateReadinessStatus,
  resolveTemplateInputSlots,
  requiresCustomerPhotoPersonalization,
  supportsOptionalPartner
} from '../services/validation/templateReadiness';
import {
  getFaceSwapSceneCategories,
  isVideoTemplateItem,
  mergeFaceSwapCategoryOrder,
  normalizeFaceSwapCategoriesList
} from '../utils/templateCatalogFilter';
import {
  HomeBannerItem,
  DEFAULT_BANNER_DURATION_SECONDS,
  MIN_BANNER_DURATION_SECONDS,
  MAX_BANNER_DURATION_SECONDS,
  normalizeBannerDurationSeconds
} from '../config/homeBannersConfig';
import { isVideoMedia } from '../utils/mediaUtils';
import { DEFAULT_CATEGORY_PROMPTS } from '../config/categoryPromptsConfig';
import { CATEGORIES } from '../data/templatesData';
import { getStoredSessionToken } from '../utils/authSession';
import { AdminBroadcastForm } from './AdminBroadcastForm';
import { AdminNotificationBell, type AdminAlertJumpTarget } from './AdminNotificationBell';
import {
  FACE_SWAP_COMPATIBLE_COMBINATIONS,
  getRegisteredModelEntry,
  calculateEstimatedProviderCostUsd,
  resolveAuthoritativeTemplatePricing,
  resolveTemplateCapability,
  getRegistryProviderOptions,
  getRegistryModelsForProvider,
  getRegistryWorkflowsForModel
} from '../services/pricing/pricingService';

const SMART_CANVAS_WORKFLOW_OPTIONS: Array<{ value: string; label: string; type: 'photo' | 'video' }> =
  getRegistryWorkflowsForModel('smart_canvas_ffmpeg')
    .filter((w) => w.workflow !== 'VIDEO_EDIT' && w.workflow !== 'cyber-synthwave-horizon')
    .map((w) => ({
      value: w.workflow,
      label: w.workflowLabel,
      type: w.templateTypes.includes('video') ? 'video' : 'photo'
    }));

interface TemplateManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBackToParent?: () => void;
}

export interface BulkTemplateItem {
  id: string;
  file: File;
  previewUrl: string;
  title: string;
  aspectRatio?: '9:16' | '4:5' | '1:1' | '16:9';
  idempotencyKey?: string;
  status: 'pending' | 'uploading' | 'success' | 'failed';
  error?: string;
  createdTemplateId?: string;
}

export const CATEGORY_PROMPT_PRESETS: Record<string, string> = DEFAULT_CATEGORY_PROMPTS;

export const TemplateManagerModal: React.FC<TemplateManagerModalProps> = ({
  isOpen,
  onClose,
  onBackToParent
}) => {
  const {
    user,
    setAuthModalOpen,
    templates,
    refreshGenerations,
    refreshTemplates,
    faceSwapScenes,
    refreshFaceSwapScenes,
    refreshFaceSwapConfig,
    refreshTutorials,
    generationGate,
    refreshGenerationGate
  } = useApp();

  const [activeTab, setActiveTab] = useState<'templates' | 'faceswap' | 'catalog' | 'banners' | 'pricing_banner' | 'demo' | 'adapters'>('templates');
  const [subTab, setSubTab] = useState<'list' | 'add' | 'edit' | 'bulk'>('list');
  const [faceSwapSection, setFaceSwapSection] = useState<'scenes' | 'demo' | 'tutorial'>('scenes');
  const [faceSwapSubTab, setFaceSwapSubTab] = useState<'list' | 'add' | 'edit'>('list');

  // PRICING PAGE MULTI-BANNER ROTATION POOL ADMIN STATE
  const [pricingBannerPool, setPricingBannerPool] = useState<any[]>([]);
  const [newBannerPreview, setNewBannerPreview] = useState<string>('');
  const [newBannerType, setNewBannerType] = useState<'image' | 'video'>('image');
  const [newBannerPosterPreview, setNewBannerPosterPreview] = useState<string>('');
  const [newBannerAltText, setNewBannerAltText] = useState<string>('AI Prime Studio VIP Pass');
  const [testRotatedBanner, setTestRotatedBanner] = useState<any | null>(null);
  const [isLoadingPricingBanner, setIsLoadingPricingBanner] = useState<boolean>(false);
  const [isSavingPricingBanner, setIsSavingPricingBanner] = useState<boolean>(false);
  const [isTestingRefresh, setIsTestingRefresh] = useState<boolean>(false);
  const [editingPricingBanner, setEditingPricingBanner] = useState<any | null>(null);
  const [editPricingBannerAltText, setEditPricingBannerAltText] = useState<string>('');
  const [editPricingBannerPreview, setEditPricingBannerPreview] = useState<string>('');
  const [editPricingBannerType, setEditPricingBannerType] = useState<'image' | 'video'>('image');
  const [editPricingBannerPosterPreview, setEditPricingBannerPosterPreview] = useState<string>('');
  const [editPricingBannerIsEnabled, setEditPricingBannerIsEnabled] = useState<boolean>(true);
  const [isUpdatingPricingBanner, setIsUpdatingPricingBanner] = useState<boolean>(false);

  // FACE SWAP SCENES ADMIN STATE
  const [adminFaceSwapScenes, setAdminFaceSwapScenes] = useState<FaceSwapScene[]>([]);
  const [editingScene, setEditingScene] = useState<FaceSwapScene | null>(null);
  const [sceneTitle, setSceneTitle] = useState('');
  const [sceneDescription, setSceneDescription] = useState('');
  const [sceneCategory, setSceneCategory] = useState('Viral & Trending');
  const [sceneCategories, setSceneCategories] = useState<string[]>(['Viral & Trending']);
  const [faceSwapCategoryOptions, setFaceSwapCategoryOptions] = useState<string[]>([
    'Viral & Trending',
    'Dance & Viral',
    'Action & Supercar',
    'Red Carpet & Luxury',
    'Sci-Fi & Cyberpunk',
    'Royal & Festive',
    'Travel & Lifestyle',
    'High Fashion',
    'Devotional & Festive',
    'Comedy & Memes',
    'Couples & Romance'
  ]);
  const [showNewFaceSwapCategoryInput, setShowNewFaceSwapCategoryInput] = useState(false);
  const [newFaceSwapCategoryName, setNewFaceSwapCategoryName] = useState('');
  const [isCreatingFaceSwapCategory, setIsCreatingFaceSwapCategory] = useState(false);
  const [showFaceSwapCategoryOrderPanel, setShowFaceSwapCategoryOrderPanel] = useState(false);
  const [isReorderingFaceSwapCategories, setIsReorderingFaceSwapCategories] = useState(false);
  const [sceneTags, setSceneTags] = useState('Face Swap, Viral, Reels');
  const [sceneCreditCost, setSceneCreditCost] = useState<number>(45);
  const [sceneDurationSeconds, setSceneDurationSeconds] = useState<number>(8);
  const [sceneAspectRatio, setSceneAspectRatio] = useState<'9:16' | '16:9' | '1:1' | '4:5'>('9:16');
  const [sceneIsActive, setSceneIsActive] = useState<boolean>(true);
  const [sceneStatus, setSceneStatus] = useState<'published' | 'draft'>('published');
  const [sceneIsFeatured, setSceneIsFeatured] = useState<boolean>(false);
  const [sceneOrder, setSceneOrder] = useState<number>(0);
  const [sceneCoverSource, setSceneCoverSource] = useState<'auto' | 'original' | 'after'>('auto');
  const [sceneProvider, setSceneProvider] = useState<string>('higgsfield');
  const [sceneAdapter, setSceneAdapter] = useState<string>('faceSwapAdapter');
  const [sceneModel, setSceneModel] = useState<string>('hf_mult_motion_control_flash');
  const [sceneWorkflow, setSceneWorkflow] = useState<string>('MOTION_TRANSFER');
  const [sceneResolution, setSceneResolution] = useState<'480p' | '720p' | '1080p'>('480p');
  const [sceneRoutingMode, setSceneRoutingMode] = useState<'auto' | 'manual'>('auto');
  const [sceneOperation, setSceneOperation] = useState<string>('MOTION_TRANSFER');
  const [showSceneManualOverride, setShowSceneManualOverride] = useState<boolean>(false);
  const [sceneAutoRecPreview, setSceneAutoRecPreview] = useState<{
    recommendedModelId: string;
    modelLabel: string;
    reason: string;
    indicativeCredits: number | null;
    indicativeUsd: number | null;
  } | null>(null);

  // DEFAULT RECIPE PROMPTS (Standardized across Admin and Engine)
  const DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT =
    "Lip-sync and natural dialogue delivery scene recipe: Match natural mouth movement, phoneme-level lip synchronization, expressive facial articulation, and realistic jaw motion with the underlying dialogue and expressions of the driving sequence while strictly preserving the person's facial identity, skin tone, natural eye-gaze, and head orientation.";
  const DEFAULT_PHOTO_RECIPE_PROMPT =
    "Hyper-realistic commercial studio portrait, 8k resolution, photorealistic skin textures, dramatic softbox lighting, perfect face identity mapping, authentic color grading.";
  const DEFAULT_VIDEO_RECIPE_PROMPT =
    "Cinematic slow-motion 60FPS video reel, hyperrealistic lighting, 8k resolution, fluid natural motion, color-graded aesthetic.";

  const [sceneMasterRecipePrompt, setSceneMasterRecipePrompt] = useState<string>(DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT);

  // Asset 1: Sample Face Photo
  const [sceneSampleFace, setSceneSampleFace] = useState<string>('');
  const [sceneSampleFaceName, setSceneSampleFaceName] = useState<string>('');
  const sceneSampleFaceFileRef = useRef<HTMLInputElement>(null);

  // Asset 2: Original / Before Video
  const [sceneSourceVideo, setSceneSourceVideo] = useState<string>('');
  const [sceneSourceVideoName, setSceneSourceVideoName] = useState<string>('');
  const sceneSourceVideoFileRef = useRef<HTMLInputElement>(null);

  // Asset 3: Swapped Face / After Video
  const [sceneResultVideo, setSceneResultVideo] = useState<string>('');
  const [sceneResultVideoName, setSceneResultVideoName] = useState<string>('');
  const sceneResultVideoFileRef = useRef<HTMLInputElement>(null);

  // Asset File Metadata for diagnostics & validation
  const [sceneSampleFaceFile, setSceneSampleFaceFile] = useState<{ name: string; size: number; type: string } | null>(null);
  const [sceneSourceVideoFile, setSceneSourceVideoFile] = useState<{ name: string; size: number; type: string; duration?: number } | null>(null);
  const [sceneResultVideoFile, setSceneResultVideoFile] = useState<{ name: string; size: number; type: string; duration?: number } | null>(null);

  // Granular Diagnostic Error & Stage Reporting
  const [detailedError, setDetailedError] = useState<{
    stage: 'Photo Upload' | 'Original Video Upload' | 'Result Video Upload' | 'Save Scene' | 'Media Validation';
    stepNumber: string;
    httpStatus?: number;
    serverError?: string;
    errorCode?: string;
    fileName?: string;
    fileType?: string;
    fileSizeFormatted?: string;
    probableCause: string;
    nextStep: string;
  } | null>(null);

  const [uploadStageInfo, setUploadStageInfo] = useState<{
    step: string;
    message: string;
    provider?: string;
  } | null>(null);

  const [storageStatus, setStorageStatus] = useState<any>(null);
  const [showStorageDiagnostics, setShowStorageDiagnostics] = useState<boolean>(false);
  const [isTestingStorage, setIsTestingStorage] = useState<boolean>(false);

  // TEMPLATES STATE
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [tplTitle, setTplTitle] = useState('');
  const [tplDescription, setTplDescription] = useState('');
  const [tplCategory, setTplCategory] = useState('Trending');
  const [tplAspectRatio, setTplAspectRatio] = useState<'9:16' | '4:5' | '1:1' | '16:9'>('9:16');
  const [tplIsFeatured, setTplIsFeatured] = useState(true);
  const [tplIsActive, setTplIsActive] = useState(true);
  const [tplBadge, setTplBadge] = useState<string>('HOT');
  const [tplTagsInput, setTplTagsInput] = useState('Viral, AI, Instagram Reels');
  const [tplCostUsd, setTplCostUsd] = useState<number>(0.04);
  const [tplMediaPreview, setTplMediaPreview] = useState<string>('');
  const [tplCoverPreview, setTplCoverPreview] = useState<string>('');
  const [tplCoverVideoPreview, setTplCoverVideoPreview] = useState<string>('');
  const [tplReferenceImagePreview, setTplReferenceImagePreview] = useState<string>('');
  const [tplSampleResultPreview, setTplSampleResultPreview] = useState<string>('');
  const [tplSampleFaceThumbnail, setTplSampleFaceThumbnail] = useState<string>('');
  const [tplSampleBefore, setTplSampleBefore] = useState<string>('');
  const [showCustomCoverOverride, setShowCustomCoverOverride] = useState<boolean>(false);
  const [tplDetectedType, setTplDetectedType] = useState<'photo' | 'video'>('photo');
  const [tplEngine, setTplEngine] = useState<TemplateEngine>('AI_GENERATION');
  const [tplResolutionLabel, setTplResolutionLabel] = useState<'480p' | '720p' | '1080p'>('1080p');
  const [tplDurationSeconds, setTplDurationSeconds] = useState<number | undefined>(undefined);

  // Input Type Enforcement: 'IMAGE_ONLY' | 'VIDEO_ONLY' | 'IMAGE_OR_VIDEO'
  const [tplInputType, setTplInputType] = useState<TemplateInputType>('IMAGE_ONLY');
  const [tplRequiredInputs, setTplRequiredInputs] = useState<TemplateInputDef[]>([]);
  const [tplOptionalPartner, setTplOptionalPartner] = useState<boolean>(false);

  // BULK PHOTO IMPORT & CATEGORY-LEVEL PROMPTS STATE
  const [categoryPromptsMap, setCategoryPromptsMap] = useState<Record<string, string>>(DEFAULT_CATEGORY_PROMPTS);
  const [listCategoryFilter, setListCategoryFilter] = useState<string>('all');
  const [bulkItems, setBulkItems] = useState<BulkTemplateItem[]>([]);
  const [bulkCategory, setBulkCategory] = useState<string>('Devotional');
  const [bulkCategoryCustom, setBulkCategoryCustom] = useState<string>('');
  const [bulkMasterPrompt, setBulkMasterPrompt] = useState<string>(
    DEFAULT_CATEGORY_PROMPTS['Devotional']
  );
  const [bulkAspectRatio, setBulkAspectRatio] = useState<'9:16' | '4:5' | '1:1' | '16:9'>('9:16');
  const [bulkTags, setBulkTags] = useState<string>('Devotional, Bhakti, AI Photo, Spiritual');
  const [bulkCostUsd, setBulkCostUsd] = useState<number>(0.01);
  const [bulkIsActive, setBulkIsActive] = useState<boolean>(false);
  const [bulkIsFeatured, setBulkIsFeatured] = useState<boolean>(false);
  const [bulkShowInAvatarGallery, setBulkShowInAvatarGallery] = useState<boolean>(false);
  // WaveSpeed Image Face Swap target mapping (Single & Couple Person A / Person B)
  const [tplSingleTargetIndex, setTplSingleTargetIndex] = useState<number>(0);
  const [tplSingleTargetGender, setTplSingleTargetGender] = useState<'all' | 'male' | 'female'>('all');
  const [tplCouplePersonAIndex, setTplCouplePersonAIndex] = useState<number>(0);
  const [tplCouplePersonAGender, setTplCouplePersonAGender] = useState<'all' | 'male' | 'female'>('male');
  const [tplCouplePersonBIndex, setTplCouplePersonBIndex] = useState<number>(1);
  const [tplCouplePersonBGender, setTplCouplePersonBGender] = useState<'all' | 'male' | 'female'>('female');
  const [tplCoupleFaceCount, setTplCoupleFaceCount] = useState<number>(2);
  const [isBulkUploading, setIsBulkUploading] = useState<boolean>(false);
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number; successCount: number; failCount: number }>({ current: 0, total: 0, successCount: 0, failCount: 0 });
  const [bulkSummary, setBulkSummary] = useState<{ completed: boolean; total: number; successCount: number; failCount: number } | null>(null);
  const [isRecoveringR2, setIsRecoveringR2] = useState<boolean>(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  const [adminTemplates, setAdminTemplates] = useState<Template[]>([]);
  const [adminTemplatesLoaded, setAdminTemplatesLoaded] = useState<boolean>(false);
  const [adminCatalogMeta, setAdminCatalogMeta] = useState<{
    firestoreConnected?: boolean;
    databaseGuardBlocked?: boolean;
    blockedReason?: string | null;
    catalogStatus?: string;
    quarantinedCount?: number;
    lastFirestoreError?: string | null;
  } | null>(null);
  const [loadingAdminTemplates, setLoadingAdminTemplates] = useState<boolean>(false);
  const workspaceScrollRef = useRef<HTMLDivElement>(null);
  const [showQuarantineDetailsModal, setShowQuarantineDetailsModal] = useState<boolean>(false);
  const [loadingQuarantined, setLoadingQuarantined] = useState<boolean>(false);
  const [quarantinedError, setQuarantinedError] = useState<string | null>(null);
  const [quarantinedItems, setQuarantinedItems] = useState<
    Array<{ template: any; reason: string; quarantinedAt: string }>
  >([]);
  const [showUnsavedDiscardModal, setShowUnsavedDiscardModal] = useState<boolean>(false);
  const [pendingExitAction, setPendingExitAction] = useState<'list' | 'close' | 'back_parent' | null>(null);
  const templateFormBaselineRef = useRef<string | null>(null);
  const [readinessFilter, setReadinessFilter] = useState<'ALL' | 'READY' | 'NOT READY'>('ALL');
  const [testingTemplateId, setTestingTemplateId] = useState<string | null>(null);
  const [testingSceneId, setTestingSceneId] = useState<string | null>(null);
  const [sceneTestPanelId, setSceneTestPanelId] = useState<string | null>(null);
  const [sceneTestFacePayload, setSceneTestFacePayload] = useState<Record<string, { dataUrl: string; fileName: string }>>({});
  const [sceneTestResults, setSceneTestResults] = useState<Record<string, {
    status: 'processing' | 'completed' | 'failed';
    message: string;
    generationId?: string;
    signedVideoUrl?: string;
    preflight?: any;
  }>>({});
  const [testInputPanelTemplateId, setTestInputPanelTemplateId] = useState<string | null>(null);
  const [testSlotPayloads, setTestSlotPayloads] = useState<
    Record<string, Record<string, { dataUrl: string; fileName: string; mimeType: string; sizeBytes: number }>>
  >({});
  const [isApprovingVisual, setIsApprovingVisual] = useState<boolean>(false);
  const [lastTemplateTestResult, setLastTemplateTestResult] = useState<{
    templateId: string;
    title: string;
    readinessStatus: string;
    lastTestResult?: string;
    verificationInputMode?: string;
    requiresVisualAcceptance?: boolean;
    passed: boolean;
    message: string;
    signedUrl?: string;
    sizeBytes?: number;
    mimeType?: string;
    diagnostics?: any;
  } | null>(null);
  const [isTogglingGate, setIsTogglingGate] = useState<boolean>(false);
  const [isReconcilingRuns, setIsReconcilingRuns] = useState<boolean>(false);
  const [dryRunReport, setDryRunReport] = useState<any | null>(null);

  // --- TEMPLATE & FACE SWAP DRAG-AND-DROP REORDERING STATE ---
  const [draggedTemplateId, setDraggedTemplateId] = useState<string | null>(null);
  const [isReorderingTemplates, setIsReorderingTemplates] = useState<boolean>(false);
  const [draggedSceneId, setDraggedSceneId] = useState<string | null>(null);
  const [isReorderingScenes, setIsReorderingScenes] = useState<boolean>(false);

  // --- IN-APP SECURE DELETION CONFIRMATION DIALOG (replaces blocked window.confirm in iframe) ---
  const [itemToDelete, setItemToDelete] = useState<{
    type: 'template' | 'scene' | 'banner' | 'bannerPool';
    id: string;
    title: string;
    isQuarantined?: boolean;
  } | null>(null);
  const [isDeletingItem, setIsDeletingItem] = useState<boolean>(false);

  const executeConfirmedDelete = async () => {
    if (!itemToDelete) return;
    setIsDeletingItem(true);
    try {
      if (itemToDelete.type === 'template') {
        const deletedId = itemToDelete.id;
        const wasQuarantined = Boolean(itemToDelete.isQuarantined);
        const res = await fetch(`/api/admin/templates/${encodeURIComponent(deletedId)}`, {
          method: 'DELETE',
          headers: getAdminHeaders()
        });
        const data = await res.json().catch(() => null);
        if (res.ok) {
          if (wasQuarantined || data?.wasQuarantined) {
            setQuarantinedItems((prev) => prev.filter((entry) => entry?.template?.id !== deletedId));
            showNotification('Quarantined template deleted permanently (R2 media preserved)');
          } else {
            showNotification('Template deleted permanently from catalog & Firestore');
          }
          if (typeof data?.quarantinedCount === 'number') {
            setAdminCatalogMeta((prev) => (prev ? { ...prev, quarantinedCount: data.quarantinedCount } : prev));
          }
          const refreshes: Promise<unknown>[] = [fetchAdminTemplates(true), refreshTemplates()];
          if (wasQuarantined || data?.wasQuarantined || showQuarantineDetailsModal) {
            refreshes.push(fetchQuarantinedTemplates());
          }
          await Promise.all(refreshes);
          setItemToDelete(null);
        } else {
          showNotification(`Failed to delete template: ${data?.error || 'Server error'}`, 'error');
        }
      } else if (itemToDelete.type === 'scene') {
        const res = await fetch(`/api/admin/faceswap/scenes/${itemToDelete.id}`, {
          method: 'DELETE',
          headers: getAdminHeaders()
        });
        const data = await res.json().catch(() => null);
        if (res.ok) {
          showNotification(`Scene "${itemToDelete.title}" permanently deleted`);
          await fetchAdminFaceSwapScenes();
          if (refreshFaceSwapScenes) await refreshFaceSwapScenes();
          setItemToDelete(null);
        } else {
          showNotification(`Failed to delete scene: ${data?.error || 'Server error'}`, 'error');
        }
      } else if (itemToDelete.type === 'banner') {
        const updatedList = banners.filter((b) => b.id !== itemToDelete.id);
        const res = await fetch('/api/admin/banners', {
          method: 'PUT',
          headers: getAdminHeaders(),
          body: JSON.stringify({ banners: updatedList })
        });
        if (res.ok) {
          setBanners(updatedList);
          showNotification('Banner removed');
          setItemToDelete(null);
        } else {
          showNotification('Failed to remove banner', 'error');
        }
      } else if (itemToDelete.type === 'bannerPool') {
        const res = await fetch(`/api/admin/pricing-banners/${itemToDelete.id}`, {
          method: 'DELETE',
          headers: getAdminHeaders()
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          showNotification('बैनर को पूल से सफलतापूर्वक हटा दिया गया');
          if (Array.isArray(data.pool)) {
            setPricingBannerPool(data.pool);
            if (testRotatedBanner?.id === itemToDelete.id) {
              setTestRotatedBanner(data.pool[0] || null);
            }
          }
          setItemToDelete(null);
        } else {
          showNotification('Failed to remove banner from pool', 'error');
        }
      }
    } catch (err: any) {
      showNotification(`Delete action error: ${err.message}`, 'error');
    } finally {
      setIsDeletingItem(false);
    }
  };

  const fetchAdminTemplates = useCallback(async (refresh: boolean = false) => {
    try {
      setLoadingAdminTemplates(true);
      const url = refresh ? '/api/admin/templates?refresh=true' : '/api/admin/templates';
      const res = await fetch(url, {
        headers: getAdminHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.catalogMeta && typeof data.catalogMeta === 'object') {
          setAdminCatalogMeta(data.catalogMeta);
        }
        if (Array.isArray(data?.templates)) {
          setAdminTemplates(data.templates);
          setAdminTemplatesLoaded(true);
          return;
        }
      }
      setAdminTemplatesLoaded(true);
    } catch (err: any) {
      console.warn('[TemplateManager] Failed to fetch admin templates:', err.message);
      setAdminTemplatesLoaded(true);
    } finally {
      setLoadingAdminTemplates(false);
    }
  }, []);

  const [headSwapGateState, setHeadSwapGateState] = useState<AvatarHeadSwapGateConfig | null>(null);
  const [headSwapUsageSummary, setHeadSwapUsageSummary] = useState<{
    totalRuns: number;
    adminRuns: number;
    customerFreeRuns: number;
    estimatedOwnerCostUsd: number;
    ownerSpendLimitUsd?: number;
    ownerSpendRemainingUsd?: number;
    spendLimitReached?: boolean;
  } | null>(null);
  const [ownerSpendLimitInput, setOwnerSpendLimitInput] = useState<string>('25');
  const [togglingHeadSwapGate, setTogglingHeadSwapGate] = useState(false);

  const fetchHeadSwapGate = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/ai-avatar/head-swap-gate', {
        headers: getAdminHeaders()
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.gate) {
        setHeadSwapGateState(data.gate);
        if (typeof data.gate.ownerSpendLimitUsd === 'number') {
          setOwnerSpendLimitInput(String(data.gate.ownerSpendLimitUsd));
        }
      }
      if (data?.usageSummary) setHeadSwapUsageSummary(data.usageSummary);
    } catch {
      // Non-fatal
    }
  }, []);

  const handleToggleHeadSwapGate = async () => {
    if (!headSwapGateState || togglingHeadSwapGate) return;
    setTogglingHeadSwapGate(true);
    try {
      const nextEnabled = !headSwapGateState.headSwapEnabled;
      const parsedLimit = Number(ownerSpendLimitInput);
      const res = await fetch('/api/admin/ai-avatar/head-swap-gate', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          headSwapEnabled: nextEnabled,
          dailyLimitPerUser: headSwapGateState.dailyLimitPerUser || 3,
          ...(Number.isFinite(parsedLimit) && parsedLimit >= 0 ? { ownerSpendLimitUsd: parsedLimit } : {}),
          reason: nextEnabled ? undefined : 'Temporarily paused by Admin for maintenance.'
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.gate) {
        setHeadSwapGateState(data.gate);
        if (data?.usageSummary) setHeadSwapUsageSummary(data.usageSummary);
        showNotification(`Custom Look Head Swap ${data.gate.headSwapEnabled ? 'RESUMED' : 'PAUSED'}.`);
      } else {
        showNotification(data?.error || 'Could not update Head Swap switch.', 'error');
      }
    } catch {
      showNotification('Network error updating Head Swap switch.', 'error');
    } finally {
      setTogglingHeadSwapGate(false);
    }
  };

  const handleSaveOwnerSpendLimit = async () => {
    if (!headSwapGateState || togglingHeadSwapGate) return;
    const parsedLimit = Number(ownerSpendLimitInput);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
      showNotification('Enter a valid non-negative USD spend limit.', 'error');
      return;
    }
    setTogglingHeadSwapGate(true);
    try {
      const res = await fetch('/api/admin/ai-avatar/head-swap-gate', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          headSwapEnabled: headSwapGateState.headSwapEnabled,
          dailyLimitPerUser: headSwapGateState.dailyLimitPerUser || 3,
          ownerSpendLimitUsd: parsedLimit
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.gate) {
        setHeadSwapGateState(data.gate);
        setOwnerSpendLimitInput(String(data.gate.ownerSpendLimitUsd ?? parsedLimit));
        if (data?.usageSummary) setHeadSwapUsageSummary(data.usageSummary);
        showNotification(`Owner Head Swap spend limit updated to $${Number(data.gate.ownerSpendLimitUsd ?? parsedLimit).toFixed(2)}.`);
      } else {
        showNotification(data?.error || 'Could not update spend limit.', 'error');
      }
    } catch {
      showNotification('Network error updating spend limit.', 'error');
    } finally {
      setTogglingHeadSwapGate(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchAdminTemplates();
      refreshGenerationGate();
      fetchHeadSwapGate();
    }
  }, [isOpen, fetchAdminTemplates, refreshGenerationGate, fetchHeadSwapGate]);

  const displayTemplates = adminTemplatesLoaded ? adminTemplates : [];

  // Unified list of all known categories (predefined + any custom categories in templates or prompt map)
  const allKnownCategories = Array.from(
    new Set([
      ...CATEGORIES,
      ...displayTemplates.map((t) => t.category).filter(Boolean),
      ...Object.keys(categoryPromptsMap)
    ])
  );

  // Execution Recipe (Separated from display preview MP4/Photo)
  const [tplRoutingMode, setTplRoutingMode] = useState<'auto' | 'manual'>('auto');
  const tplRoutingModeRef = useRef<'auto' | 'manual'>('auto');
  tplRoutingModeRef.current = tplRoutingMode;
  const [tplOperation, setTplOperation] = useState<string>('PHOTO_FACE_SWAP');
  const [showManualOverride, setShowManualOverride] = useState<boolean>(false);
  const [autoRecPreview, setAutoRecPreview] = useState<{
    recommendedModelId: string;
    modelLabel: string;
    provider: string;
    adapterId: string;
    engine: TemplateEngine;
    workflow: string;
    reason: string;
    indicativeCredits: number | null;
    indicativeUsd: number | null;
    quoteStatus?: string;
  } | null>(null);
  const [isLoadingAutoRec, setIsLoadingAutoRec] = useState<boolean>(false);
  const [smartAnalysisStatus, setSmartAnalysisStatus] = useState<'idle' | 'analyzing' | 'analyzed' | 'fallback_local' | 'error'>('idle');
  const [smartAnalysisError, setSmartAnalysisError] = useState<string | null>(null);
  const [smartAnalysis, setSmartAnalysis] = useState<{
    source: 'gemini_vision' | 'local_metadata';
    analyzerModel?: string;
    mediaType: 'photo' | 'video';
    width?: number;
    height?: number;
    aspectRatio: '9:16' | '4:5' | '1:1' | '16:9';
    durationSeconds?: number;
    personCount?: number;
    isCouple?: boolean;
    suggestedOperation?: string;
    suggestedCategory?: string;
    title?: string;
    description?: string;
    tags?: string[];
    reasoning?: string;
    singleTarget?: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
    coupleTarget?: {
      personA: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
      personB: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
      targetFaceCount: number;
    };
  } | null>(null);
  const smartAnalysisSeqRef = useRef<number>(0);
  const lastAnalyzedPayloadRef = useRef<{
    imageDataUrl: string;
    mediaType: 'photo' | 'video';
    fileName?: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
  } | null>(null);
  const [recipePreset, setRecipePreset] = useState<'gemini_photo' | 'higgsfield_motion' | 'higgsfield_object_swap' | 'smart_canvas' | 'custom'>('custom');
  const [recipeProvider, setRecipeProvider] = useState<string>('wavespeed');
  const [recipeModel, setRecipeModel] = useState<string>('wavespeed-ai/image-face-swap');
  const [recipeWorkflow, setRecipeWorkflow] = useState<string>('PHOTO_FACE_SWAP');
  const [recipePrompt, setRecipePrompt] = useState<string>('Hyper-realistic commercial studio portrait, 8k resolution, photorealistic skin textures, dramatic softbox lighting, perfect face identity mapping, authentic color grading.');
  const [recipeDrivingVideoUrl, setRecipeDrivingVideoUrl] = useState<string>('');
  const [recipeDrivingVideoPreview, setRecipeDrivingVideoPreview] = useState<string>('');

  // PROVIDER CATALOG STATE
  const [catalogItems, setCatalogItems] = useState<any[]>([]);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [catalogSource, setCatalogSource] = useState<string>('');
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'higgsfield' | 'google_veo' | 'gemini'>('all');
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // RECIPE JSON UPLOAD & PASTE STATE
  const [showPasteJsonModal, setShowPasteJsonModal] = useState<boolean>(false);
  const [pasteJsonText, setPasteJsonText] = useState<string>('');
  const [pasteJsonError, setPasteJsonError] = useState<string | null>(null);

  // BANNERS STATE
  const [banners, setBanners] = useState<HomeBannerItem[]>([]);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerBadge, setBannerBadge] = useState('VIRAL NOW');
  const [bannerCategory, setBannerCategory] = useState('Trending');
  const [bannerTargetId, setBannerTargetId] = useState('');
  const [bannerMediaPreview, setBannerMediaPreview] = useState('');
  const [bannerIsActive, setBannerIsActive] = useState(true);
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);
  const [bannerType, setBannerType] = useState<'SHOWCASE_ONLY' | 'LINKED_TEMPLATE'>('SHOWCASE_ONLY');
  const [bannerTemplateFilter, setBannerTemplateFilter] = useState<'all' | 'video' | 'photo'>('video');
  const [bannerCropX, setBannerCropX] = useState<number>(0);
  const [bannerCropY, setBannerCropY] = useState<number>(0);
  const [bannerCropZoom, setBannerCropZoom] = useState<number>(1);
  const [bannerDurationSeconds, setBannerDurationSeconds] = useState<number>(DEFAULT_BANNER_DURATION_SECONDS);
  const [tplAllowWardrobeChoice, setTplAllowWardrobeChoice] = useState<boolean>(false);
  const [tplDefaultWardrobeSource, setTplDefaultWardrobeSource] = useState<'AUTO' | 'CUSTOMER_PHOTO' | 'TEMPLATE_VIDEO'>('AUTO');
  const [tplCustomOptions, setTplCustomOptions] = useState<TemplateCustomOption[]>([]);
  const [customOptionDrafts, setCustomOptionDrafts] = useState<CustomOptionDraft[]>([]);
  const [customOptionsError, setCustomOptionsError] = useState<string | null>(null);
  const [tplAvatarLookEnabled, setTplAvatarLookEnabled] = useState<boolean>(false);
  const [tplAvatarLookCategory, setTplAvatarLookCategory] = useState<AvatarLookCategory>('Business / Professional');
  const [tplAvatarLookPose, setTplAvatarLookPose] = useState<AvatarLookPose>('standing');
  const [tplAvatarLookSingleVerified, setTplAvatarLookSingleVerified] = useState<boolean>(false);
  const [tplAvatarLookBodyBuild, setTplAvatarLookBodyBuild] = useState<AvatarLookBodyBuild | ''>('');
  const [tplAvatarLookOutfit, setTplAvatarLookOutfit] = useState<string>('');
  const [tplAvatarLookHeadAngle, setTplAvatarLookHeadAngle] = useState<string>('');
  const [tplAvatarLookBackground, setTplAvatarLookBackground] = useState<string>('');
  const [tplAvatarLookFraming, setTplAvatarLookFraming] = useState<string>('');
  const [adapterAuditList, setAdapterAuditList] = useState<any[]>([]);
  const [isLoadingAdapters, setIsLoadingAdapters] = useState<boolean>(false);

  const fetchAdapterAudit = async () => {
    setIsLoadingAdapters(true);
    try {
      const res = await fetch('/api/admin/adapters/status', {
        headers: getAdminHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.adapters)) {
          setAdapterAuditList(data.adapters);
        }
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingAdapters(false);
    }
  };

  // DEMO VIDEO STATE
  const [currentDemoVideoUrl, setCurrentDemoVideoUrl] = useState('');
  const [demoVideoPreview, setDemoVideoPreview] = useState('');
  const [demoVideoFile, setDemoVideoFile] = useState<File | null>(null);

  // ADMIN MULTI-PLACEMENT TUTORIAL VIDEO & BILINGUAL GUIDE MANAGER STATE (strict Cloudflare R2, 25MB limit)
  const [activeTutorialPlacement, setActiveTutorialPlacement] = useState<TutorialPlacementId>('faceswap_studio');
  const [tutorialsMap, setTutorialsMap] = useState<Partial<TutorialsByPlacement>>({});
  const [guidesMap, setGuidesMap] = useState<Partial<TutorialGuidesByPlacement>>({});
  const [tutorialVideoUrl, setTutorialVideoUrl] = useState('');
  const [tutorialTitle, setTutorialTitle] = useState('');
  const [tutorialDescription, setTutorialDescription] = useState('');
  const [tutorialSizeBytes, setTutorialSizeBytes] = useState<number | undefined>(undefined);
  const [tutorialIdempotencyKey, setTutorialIdempotencyKey] = useState<string>('');
  const [tutorialIsPublished, setTutorialIsPublished] = useState(true);
  const [guideTitleHi, setGuideTitleHi] = useState('');
  const [guideTitleEn, setGuideTitleEn] = useState('');
  const [guideTextHi, setGuideTextHi] = useState('');
  const [guideTextEn, setGuideTextEn] = useState('');
  const [tutorialR2Configured, setTutorialR2Configured] = useState<boolean | null>(null);
  const [isLoadingTutorial, setIsLoadingTutorial] = useState(false);
  const [isUploadingTutorial, setIsUploadingTutorial] = useState(false);
  const [isSavingTutorial, setIsSavingTutorial] = useState(false);
  const [isSavingGuide, setIsSavingGuide] = useState(false);
  const [tutorialError, setTutorialError] = useState<string | null>(null);

  // ADMIN SECURITY & AUTHORIZATION STATE (Pure server-side verified bearer session)
  const [isAdminVerified, setIsAdminVerified] = useState<boolean | null>(null);
  const [isVerifyingKey, setIsVerifyingKey] = useState(false);

  // GLOBAL FEEDBACK
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [tplUploadStage, setTplUploadStage] = useState<string | null>(null);
  const [tplSaveError, setTplSaveError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [draftReadinessNotice, setDraftReadinessNotice] = useState<{
    title: string;
    message: string;
    missingFields: string[];
    preservedOriginal?: boolean;
  } | null>(null);

  const tplFileRef = useRef<HTMLInputElement>(null);
  const coverFileRef = useRef<HTMLInputElement>(null);
  const coverVideoFileRef = useRef<HTMLInputElement>(null);
  const referenceImageFileRef = useRef<HTMLInputElement>(null);
  const bulkFileInputRef = useRef<HTMLInputElement>(null);
  const sampleResultFileRef = useRef<HTMLInputElement>(null);
  const sampleFaceThumbnailFileRef = useRef<HTMLInputElement>(null);
  const sampleBeforeFileRef = useRef<HTMLInputElement>(null);
  const recipeJsonFileRef = useRef<HTMLInputElement>(null);
  const drivingFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);
  const demoFileRef = useRef<HTMLInputElement>(null);
  const tutorialFileRef = useRef<HTMLInputElement>(null);

  const checkAdminAuth = async (): Promise<boolean> => {
    setIsVerifyingKey(true);
    try {
      const token = getStoredSessionToken() || '';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/admin/verify', { headers });
      if (res.ok) {
        setIsAdminVerified(true);
        return true;
      } else {
        setIsAdminVerified(false);
        return false;
      }
    } catch {
      setIsAdminVerified(false);
      return false;
    } finally {
      setIsVerifyingKey(false);
    }
  };

  const getAdminHeaders = () => {
    const token = getStoredSessionToken() || '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  };

  // Load live banners, demo video, and verify admin auth
  useEffect(() => {
    if (!isOpen) return;
    checkAdminAuth();

    fetch('/api/banners')
      .then((res) => res.json())
      .then((data) => {
        if (data.banners) setBanners(data.banners);
      })
      .catch(() => {});

    fetch('/api/faceswap/config')
      .then((res) => res.json())
      .then((data) => {
        if (data.demoVideoUrl) setCurrentDemoVideoUrl(data.demoVideoUrl);
      })
      .catch(() => {});

    fetch('/api/categories/prompts')
      .then((res) => res.json())
      .then((data) => {
        if (data.prompts) {
          setCategoryPromptsMap(data.prompts);
          if (data.prompts[bulkCategory]) {
            setBulkMasterPrompt(data.prompts[bulkCategory]);
          }
        }
      })
      .catch(() => {});

    fetch('/api/admin/faceswap/categories', { headers: getAdminHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.categories && Array.isArray(data.categories)) {
          setFaceSwapCategoryOptions(data.categories);
        }
      })
      .catch(() => {});

    setIsLoadingTutorial(true);
    fetch('/api/admin/tutorials', { headers: getAdminHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          if (typeof data.r2Configured === 'boolean') {
            setTutorialR2Configured(data.r2Configured);
          }
          if (data.tutorials && typeof data.tutorials === 'object') {
            setTutorialsMap(data.tutorials);
          }
          if (data.guides && typeof data.guides === 'object') {
            setGuidesMap(data.guides);
            const curGuide = data.guides[activeTutorialPlacement] as TutorialPlacementGuide | undefined;
            if (curGuide) {
              setGuideTitleHi(curGuide.titleHi || '');
              setGuideTitleEn(curGuide.titleEn || '');
              setGuideTextHi(curGuide.guideTextHi || '');
              setGuideTextEn(curGuide.guideTextEn || '');
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => setIsLoadingTutorial(false));
  }, [isOpen, user]);

  useEffect(() => {
    const g = guidesMap?.[activeTutorialPlacement];
    if (g) {
      setGuideTitleHi(g.titleHi || '');
      setGuideTitleEn(g.titleEn || '');
      setGuideTextHi(g.guideTextHi || '');
      setGuideTextEn(g.guideTextEn || '');
    } else {
      setGuideTitleHi('');
      setGuideTitleEn('');
      setGuideTextHi('');
      setGuideTextEn('');
    }
    setTutorialError(null);
  }, [activeTutorialPlacement, guidesMap]);

  // Capture clean baseline signature whenever entering Add/Edit template form (no false positives when inspecting)
  const getTemplateFormSignature = useCallback(() => {
    return JSON.stringify({
      title: tplTitle,
      description: tplDescription,
      category: tplCategory,
      aspectRatio: tplAspectRatio,
      isActive: tplIsActive,
      isFeatured: tplIsFeatured,
      costUsd: tplCostUsd,
      provider: recipeProvider,
      model: recipeModel,
      workflow: recipeWorkflow,
      prompt: recipePrompt,
      avatarLookEnabled: tplAvatarLookEnabled
    });
  }, [
    tplTitle,
    tplDescription,
    tplCategory,
    tplAspectRatio,
    tplIsActive,
    tplIsFeatured,
    tplCostUsd,
    recipeProvider,
    recipeModel,
    recipeWorkflow,
    recipePrompt,
    tplAvatarLookEnabled
  ]);

  const formSignatureRef = useRef(getTemplateFormSignature);
  formSignatureRef.current = getTemplateFormSignature;

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === 'templates' && (subTab === 'add' || subTab === 'edit')) {
      const raf = requestAnimationFrame(() => {
        templateFormBaselineRef.current = formSignatureRef.current();
      });
      return () => cancelAnimationFrame(raf);
    }
    templateFormBaselineRef.current = null;
  }, [isOpen, activeTab, subTab, editingTemplate?.id]);

  // Smoothly scroll workspace back to top on tab or sub-tab switches
  useEffect(() => {
    if (!isOpen) return;
    if (workspaceScrollRef.current) {
      workspaceScrollRef.current.scrollTo({ top: 0 });
    }
  }, [isOpen, activeTab, subTab, faceSwapSubTab]);

  const isCurrentTemplateFormDirty = useCallback((): boolean => {
    if (activeTab !== 'templates' || (subTab !== 'add' && subTab !== 'edit')) return false;
    if (templateFormBaselineRef.current === null) return false;
    return formSignatureRef.current() !== templateFormBaselineRef.current;
  }, [activeTab, subTab]);

  const executeExitAction = useCallback(
    (action: 'list' | 'close' | 'back_parent') => {
      templateFormBaselineRef.current = null;
      setShowUnsavedDiscardModal(false);
      setPendingExitAction(null);
      if (action === 'list') {
        setSubTab('list');
        setEditingTemplate(null);
      } else if (action === 'back_parent') {
        if (onBackToParent) onBackToParent();
        else onClose();
      } else {
        onClose();
      }
    },
    [onBackToParent, onClose]
  );

  // Read-only Quarantine Details fetch reusing existing GET /api/admin/templates/quarantined
  const fetchQuarantinedTemplates = useCallback(async () => {
    setLoadingQuarantined(true);
    setQuarantinedError(null);
    try {
      const res = await fetch('/api/admin/templates/quarantined', {
        headers: getAdminHeaders()
      });
      if (!res.ok) {
        let errDetail = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson?.error) errDetail = String(errJson.error);
        } catch {}
        setQuarantinedError(`Unable to load quarantined templates (${errDetail}).`);
        return;
      }
      const data = await res.json();
      if (data?.success && Array.isArray(data.quarantinedTemplates)) {
        setQuarantinedItems(data.quarantinedTemplates);
        setAdminCatalogMeta((prev) =>
          prev ? { ...prev, quarantinedCount: data.quarantinedTemplates.length } : prev
        );
      } else {
        setQuarantinedError('Unexpected response format from quarantined templates endpoint.');
      }
    } catch (err: any) {
      setQuarantinedError(err?.message || 'Network error while fetching quarantined templates.');
    } finally {
      setLoadingQuarantined(false);
    }
  }, []);

  const openQuarantineDetails = useCallback(() => {
    setShowQuarantineDetailsModal(true);
    fetchQuarantinedTemplates();
  }, [fetchQuarantinedTemplates]);

  // Hierarchical Back navigation: Nested Dialog -> Form -> Template List -> Parent (Admin Dashboard / Main App)
  // NEVER calls logout() or clearStoredSessionToken().
  const handleStudioBack = useCallback((): boolean => {
    if (itemToDelete) {
      setItemToDelete(null);
      return true;
    }
    if (showUnsavedDiscardModal) {
      setShowUnsavedDiscardModal(false);
      setPendingExitAction(null);
      return true;
    }
    if (showQuarantineDetailsModal) {
      setShowQuarantineDetailsModal(false);
      return true;
    }
    if (showStorageDiagnostics) {
      setShowStorageDiagnostics(false);
      return true;
    }
    if (showPasteJsonModal) {
      setShowPasteJsonModal(false);
      return true;
    }
    if (activeTab === 'templates' && subTab !== 'list') {
      if ((subTab === 'add' || subTab === 'edit') && isCurrentTemplateFormDirty()) {
        setPendingExitAction('list');
        setShowUnsavedDiscardModal(true);
        return true;
      }
      executeExitAction('list');
      return true;
    }
    if (activeTab === 'banners' && subTab !== 'list') {
      setSubTab('list');
      return true;
    }
    if ((activeTab === 'faceswap' || activeTab === 'demo') && faceSwapSubTab !== 'list') {
      setFaceSwapSubTab('list');
      return true;
    }
    if (activeTab !== 'templates') {
      setActiveTab('templates');
      setSubTab('list');
      return true;
    }
    if (onBackToParent) {
      onBackToParent();
    } else {
      onClose();
    }
    return false;
  }, [
    itemToDelete,
    showUnsavedDiscardModal,
    showQuarantineDetailsModal,
    showStorageDiagnostics,
    showPasteJsonModal,
    activeTab,
    subTab,
    faceSwapSubTab,
    isCurrentTemplateFormDirty,
    executeExitAction,
    onBackToParent,
    onClose
  ]);

  const handleCloseButton = useCallback(() => {
    if (isCurrentTemplateFormDirty()) {
      setPendingExitAction('close');
      setShowUnsavedDiscardModal(true);
      return;
    }
    onClose();
  }, [isCurrentTemplateFormDirty, onClose]);

  const handleStudioBackRef = useRef(handleStudioBack);
  handleStudioBackRef.current = handleStudioBack;

  // Scoped Android hardware / browser Back (popstate) listener strictly while Content Studio is open
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const sentinelKey = '__luminaContentStudioGuard';
    let pushedGuard = false;
    try {
      window.history.pushState({ ...(window.history.state || {}), [sentinelKey]: true }, '');
      pushedGuard = true;
    } catch {}

    const handlePopState = () => {
      const handledInternally = handleStudioBackRef.current();
      if (handledInternally) {
        try {
          window.history.pushState({ ...(window.history.state || {}), [sentinelKey]: true }, '');
        } catch {}
      } else {
        pushedGuard = false;
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (pushedGuard) {
        try {
          if (window.history.state && window.history.state[sentinelKey]) {
            window.history.replaceState({ ...window.history.state, [sentinelKey]: false }, '');
          }
        } catch {}
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const formatBytes = (bytes: number): string => {
    if (!bytes || isNaN(bytes)) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const fetchStorageStatus = async () => {
    setIsTestingStorage(true);
    try {
      const res = await fetch('/api/admin/storage/status', {
        headers: getAdminHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setStorageStatus(data);
      }
    } catch {
      // optional
    } finally {
      setIsTestingStorage(false);
    }
  };

  const showNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ message, type });
    setTimeout(() => setFeedback(null), 3000);
  };

  const fetchTemplateOperationRecommendation = async (
    operation: string,
    templateType: 'photo' | 'video',
    applyAutoFields: boolean = true,
    durationSeconds?: number
  ) => {
    setIsLoadingAutoRec(true);
    try {
      const qs = new URLSearchParams({
        operation,
        templateType
      });
      if (templateType === 'video' && durationSeconds && durationSeconds > 0) {
        qs.set('durationSeconds', String(Math.max(4, Math.min(15, Math.round(durationSeconds)))));
      }
      const res = await fetch(`/api/admin/templates/recommend-operation?${qs.toString()}`, {
        headers: getAdminHeaders()
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.recommendation) {
        const rec = data.recommendation;
        const iq = data.indicativeQuote;
        const preview = {
          recommendedModelId: rec.recommendedModelId,
          modelLabel: rec.modelLabel || rec.recommendedModelId,
          provider: rec.provider,
          adapterId: rec.adapterId,
          engine: rec.engine as TemplateEngine,
          workflow: rec.workflow,
          reason: rec.reason,
          indicativeCredits:
            iq && typeof iq.credits === 'number'
              ? iq.credits
              : typeof rec.indicativeCredits === 'number'
              ? rec.indicativeCredits
              : null,
          indicativeUsd:
            iq && typeof iq.estimatedProviderCostUsd === 'number'
              ? iq.estimatedProviderCostUsd
              : typeof rec.indicativeUsd === 'number'
              ? rec.indicativeUsd
              : null,
          quoteStatus: iq?.status || rec.indicativeQuoteStatus
        };
        setAutoRecPreview(preview);
        if (applyAutoFields) {
          setTplEngine(rec.engine as TemplateEngine);
          setRecipeProvider(rec.provider);
          setRecipeModel(rec.recommendedModelId);
          setRecipeWorkflow(rec.workflow);
          const nextType = rec.templateType === 'video' ? 'video' : 'photo';
          setTplDetectedType(nextType);
          setTplResolutionLabel(rec.defaultResolution || (nextType === 'video' ? '480p' : '1080p'));
          setTplDurationSeconds(
            nextType === 'video'
              ? Math.max(4, Math.min(15, Math.round(durationSeconds || rec.defaultDurationSeconds || 7)))
              : undefined
          );
          if (preview.indicativeUsd !== null) {
            setTplCostUsd(preview.indicativeUsd);
          }
          if (nextType === 'video') {
            setTplInputType('IMAGE_ONLY');
            setRecipePrompt((prev) => (prev === DEFAULT_PHOTO_RECIPE_PROMPT ? DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT : prev));
          } else {
            setTplInputType('IMAGE_ONLY');
            setRecipePrompt((prev) => (prev === DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT ? DEFAULT_PHOTO_RECIPE_PROMPT : prev));
          }
        }
      }
    } catch {
      // Optional preview fallback
    } finally {
      setIsLoadingAutoRec(false);
    }
  };

  const pickNearestTemplateAspectRatio = (width?: number, height?: number): '9:16' | '4:5' | '1:1' | '16:9' => {
    if (!width || !height || width <= 0 || height <= 0) return '9:16';
    const ratio = width / height;
    const targets: Array<{ label: '9:16' | '4:5' | '1:1' | '16:9'; val: number }> = [
      { label: '9:16', val: 9 / 16 },
      { label: '4:5', val: 4 / 5 },
      { label: '1:1', val: 1 },
      { label: '16:9', val: 16 / 9 }
    ];
    let best = targets[0];
    let minDiff = Math.abs(ratio - best.val);
    for (const t of targets.slice(1)) {
      const diff = Math.abs(ratio - t.val);
      if (diff < minDiff) {
        best = t;
        minDiff = diff;
      }
    }
    return best.label;
  };

  const inspectImageForAutoRecommend = (
    dataUrl: string
  ): Promise<{ width?: number; height?: number; aspectRatio: '9:16' | '4:5' | '1:1' | '16:9'; analysisDataUrl: string }> =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        const aspectRatio = pickNearestTemplateAspectRatio(w, h);
        try {
          const maxDim = 768;
          const scale = w > maxDim || h > maxDim ? Math.min(maxDim / w, maxDim / h) : 1;
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, tw, th);
            resolve({ width: w, height: h, aspectRatio, analysisDataUrl: canvas.toDataURL('image/jpeg', 0.82) });
            return;
          }
        } catch {
          // Canvas export failed (e.g. CORS tainted); fall back to original dataUrl if base64
        }
        resolve({ width: w || undefined, height: h || undefined, aspectRatio, analysisDataUrl: dataUrl });
      };
      img.onerror = () => resolve({ aspectRatio: '9:16', analysisDataUrl: dataUrl });
      img.src = dataUrl;
    });

  const inspectVideoFileForAutoRecommend = (
    file: File
  ): Promise<{ width?: number; height?: number; durationSeconds?: number; aspectRatio: '9:16' | '4:5' | '1:1' | '16:9'; frameDataUrl?: string }> =>
    new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      let settled = false;
      const done = (result: { width?: number; height?: number; durationSeconds?: number; aspectRatio: '9:16' | '4:5' | '1:1' | '16:9'; frameDataUrl?: string }) => {
        if (settled) return;
        settled = true;
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {}
        URL.revokeObjectURL(objectUrl);
        resolve(result);
      };
      const timer = window.setTimeout(() => done({ aspectRatio: '9:16' }), 4500);
      video.onloadedmetadata = () => {
        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 10) / 10 : undefined;
        const targetTime = dur ? Math.min(1.0, Math.max(0.1, dur * 0.25)) : 0;
        try {
          video.currentTime = targetTime;
        } catch {
          window.clearTimeout(timer);
          done({ width: w || undefined, height: h || undefined, durationSeconds: dur, aspectRatio: pickNearestTemplateAspectRatio(w, h) });
        }
      };
      video.onseeked = () => {
        window.clearTimeout(timer);
        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 10) / 10 : undefined;
        const aspectRatio = pickNearestTemplateAspectRatio(w, h);
        let frameDataUrl: string | undefined;
        if (w > 0 && h > 0) {
          try {
            const maxDim = 768;
            const scale = w > maxDim || h > maxDim ? Math.min(maxDim / w, maxDim / h) : 1;
            const tw = Math.max(1, Math.round(w * scale));
            const th = Math.max(1, Math.round(h * scale));
            const canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, tw, th);
              frameDataUrl = canvas.toDataURL('image/jpeg', 0.82);
            }
          } catch {}
        }
        done({ width: w || undefined, height: h || undefined, durationSeconds: dur, aspectRatio, frameDataUrl });
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        done({ aspectRatio: '9:16' });
      };
      video.src = objectUrl;
    });

  const applySmartAnalysisMetadata = (
    analysis: {
      title?: string;
      description?: string;
      tags?: string[];
      suggestedCategory?: string;
      isCouple?: boolean;
      recommendedAspectRatio?: '9:16' | '4:5' | '1:1' | '16:9';
      singleTarget?: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
      coupleTarget?: {
        personA: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
        personB: { targetIndex: number; targetGender: 'male' | 'female' | 'all' };
        targetFaceCount: number;
      };
    },
    forceOverwriteText: boolean = false
  ) => {
    if (analysis.recommendedAspectRatio) {
      setTplAspectRatio(analysis.recommendedAspectRatio);
    }
    if (analysis.suggestedCategory) {
      setTplCategory(analysis.suggestedCategory);
      if (analysis.isCouple && analysis.suggestedCategory === 'Couple') {
        setTplRequiredInputs((prev) =>
          prev.length >= 2
            ? prev
            : [
                { id: 'partner_1', slotId: 'partner_1', label: 'आपकी Photo', type: 'image', isRequired: true, description: 'Person A clear face photo' },
                { id: 'partner_2', slotId: 'partner_2', label: 'Partner की Photo', type: 'image', isRequired: true, description: 'Person B clear face photo' }
              ]
        );
      }
    }
    if (analysis.isCouple && analysis.coupleTarget) {
      setTplCouplePersonAIndex(analysis.coupleTarget.personA.targetIndex);
      setTplCouplePersonAGender(analysis.coupleTarget.personA.targetGender);
      setTplCouplePersonBIndex(analysis.coupleTarget.personB.targetIndex);
      setTplCouplePersonBGender(analysis.coupleTarget.personB.targetGender);
      setTplCoupleFaceCount(Math.max(2, analysis.coupleTarget.targetFaceCount || 2));
    } else if (analysis.singleTarget) {
      setTplSingleTargetIndex(analysis.singleTarget.targetIndex);
      setTplSingleTargetGender(analysis.singleTarget.targetGender);
    }
    if (analysis.title) {
      setTplTitle((prev) => (forceOverwriteText || !prev.trim() ? analysis.title! : prev));
    }
    if (analysis.description) {
      setTplDescription((prev) => (forceOverwriteText || !prev.trim() ? analysis.description! : prev));
    }
    if (analysis.tags && analysis.tags.length > 0) {
      const joined = analysis.tags.join(', ');
      setTplTagsInput((prev) =>
        forceOverwriteText || !prev.trim() || prev.trim() === 'Viral, AI, Instagram Reels' ? joined : prev
      );
    }
  };

  const runSmartMediaAutoRecommend = async (opts: {
    mediaType: 'photo' | 'video';
    analysisDataUrl?: string;
    fileName?: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
    forceOverwriteText?: boolean;
  }) => {
    const seq = ++smartAnalysisSeqRef.current;
    const aspectRatio = pickNearestTemplateAspectRatio(opts.width, opts.height);
    const clampedDur =
      opts.mediaType === 'video' && opts.durationSeconds && opts.durationSeconds > 0
        ? Math.max(4, Math.min(15, Math.round(opts.durationSeconds)))
        : opts.mediaType === 'video'
        ? 7
        : undefined;

    // Step 1: Deterministic local metadata & WaveSpeed/Higgsfield AUTO default (always instant & honest)
    const defaultOp = opts.mediaType === 'photo' ? 'PHOTO_FACE_SWAP' : 'MOTION_TRANSFER';
    if (tplRoutingModeRef.current === 'auto') {
      setTplDetectedType(opts.mediaType);
      setTplAspectRatio(aspectRatio);
      if (opts.mediaType === 'video' && clampedDur) {
        setTplDurationSeconds(clampedDur);
      } else {
        setTplDurationSeconds(undefined);
      }
      setTplOperation(defaultOp);
      setRecipePreset(opts.mediaType === 'video' ? 'higgsfield_motion' : 'custom');
      fetchTemplateOperationRecommendation(defaultOp, opts.mediaType, true, clampedDur);
    }

    setSmartAnalysis({
      source: 'local_metadata',
      mediaType: opts.mediaType,
      width: opts.width,
      height: opts.height,
      aspectRatio,
      durationSeconds: clampedDur,
      suggestedOperation: defaultOp
    });
    setSmartAnalysisError(null);

    const payloadUrl = opts.analysisDataUrl || '';
    if (!payloadUrl.startsWith('data:image/')) {
      setSmartAnalysisStatus('fallback_local');
      setSmartAnalysisError(
        opts.mediaType === 'video'
          ? 'Video metadata detected locally. Frame preview capture unavailable for AI visual scan.'
          : 'Image dimensions detected locally. AI visual scan requires a local jpeg/png/webp image.'
      );
      return;
    }

    lastAnalyzedPayloadRef.current = {
      imageDataUrl: payloadUrl,
      mediaType: opts.mediaType,
      fileName: opts.fileName,
      width: opts.width,
      height: opts.height,
      durationSeconds: clampedDur
    };

    // Step 2: Smart server-side Gemini Vision analysis
    setSmartAnalysisStatus('analyzing');
    try {
      const res = await fetch('/api/admin/templates/analyze-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminHeaders() },
        body: JSON.stringify({
          imageDataUrl: payloadUrl,
          mediaType: opts.mediaType,
          fileName: opts.fileName,
          width: opts.width,
          height: opts.height,
          durationSeconds: clampedDur
        })
      });
      const data = await res.json().catch(() => null);
      if (seq !== smartAnalysisSeqRef.current) return;

      if (!res.ok || !data?.success || !data?.analysis) {
        setSmartAnalysisStatus('error');
        setSmartAnalysisError(data?.error || 'Smart AI media analysis unavailable. Local defaults remain active.');
        return;
      }

      const ai = data.analysis;
      setSmartAnalysis({
        source: 'gemini_vision',
        analyzerModel: data.analyzerModel || 'gemini-helium',
        mediaType: opts.mediaType,
        width: opts.width,
        height: opts.height,
        aspectRatio: ai.recommendedAspectRatio || aspectRatio,
        durationSeconds: ai.recommendedDurationSeconds || clampedDur,
        personCount: ai.personCount,
        isCouple: ai.isCouple,
        suggestedOperation: ai.suggestedOperation,
        suggestedCategory: ai.suggestedCategory,
        title: ai.title,
        description: ai.description,
        tags: ai.tags,
        reasoning: ai.reasoning,
        singleTarget: ai.singleTarget,
        coupleTarget: ai.coupleTarget
      });
      setSmartAnalysisStatus('analyzed');
      setSmartAnalysisError(null);

      // Apply only if still in AUTO mode so manual overrides are never overwritten
      if (tplRoutingModeRef.current === 'auto') {
        const rec = data.recommendation;
        const iq = data.indicativeQuote;
        setTplOperation(ai.suggestedOperation);
        if (rec) {
          setAutoRecPreview({
            recommendedModelId: rec.recommendedModelId,
            modelLabel: rec.modelLabel || rec.recommendedModelId,
            provider: rec.provider,
            adapterId: rec.adapterId,
            engine: rec.engine as TemplateEngine,
            workflow: rec.workflow,
            reason: ai.reasoning || rec.reason,
            indicativeCredits: iq && typeof iq.credits === 'number' ? iq.credits : null,
            indicativeUsd: iq && typeof iq.estimatedProviderCostUsd === 'number' ? iq.estimatedProviderCostUsd : null,
            quoteStatus: iq?.status
          });
          setTplEngine(rec.engine as TemplateEngine);
          setRecipeProvider(rec.provider);
          setRecipeModel(rec.recommendedModelId);
          setRecipeWorkflow(rec.workflow);
          setTplResolutionLabel(rec.defaultResolution || (opts.mediaType === 'video' ? '480p' : '1080p'));
          if (opts.mediaType === 'video') {
            setTplDurationSeconds(ai.recommendedDurationSeconds || rec.defaultDurationSeconds || clampedDur || 7);
          } else {
            setTplDurationSeconds(undefined);
          }
          if (iq && typeof iq.estimatedProviderCostUsd === 'number') {
            setTplCostUsd(iq.estimatedProviderCostUsd);
          }
          if (rec.engine === 'SMART_TEMPLATE') setRecipePreset('smart_canvas');
          else if (rec.recommendedModelId === 'hf_mult_replace_object_flash') setRecipePreset('higgsfield_object_swap');
          else if (rec.provider === 'higgsfield') setRecipePreset('higgsfield_motion');
          else if (rec.provider === 'gemini') setRecipePreset('gemini_photo');
          else setRecipePreset('custom');
        }
        applySmartAnalysisMetadata(ai, Boolean(opts.forceOverwriteText));
      }
    } catch {
      if (seq !== smartAnalysisSeqRef.current) return;
      setSmartAnalysisStatus('error');
      setSmartAnalysisError('Network error during smart media analysis. Local metadata & defaults remain active.');
    }
  };

  const reanalyzeCurrentTemplateMedia = async () => {
    if (lastAnalyzedPayloadRef.current) {
      const p = lastAnalyzedPayloadRef.current;
      await runSmartMediaAutoRecommend({
        mediaType: p.mediaType,
        analysisDataUrl: p.imageDataUrl,
        fileName: p.fileName,
        width: p.width,
        height: p.height,
        durationSeconds: p.durationSeconds,
        forceOverwriteText: false
      });
      return;
    }
    const candidateImage = tplSampleResultPreview || tplCoverPreview || (!tplMediaPreview.startsWith('data:video/') && !tplMediaPreview.endsWith('.mp4') ? tplMediaPreview : '');
    if (!candidateImage) {
      showNotification('Upload an AFTER photo or video sample first to analyze.', 'error');
      return;
    }
    const info = await inspectImageForAutoRecommend(candidateImage);
    await runSmartMediaAutoRecommend({
      mediaType: tplDetectedType,
      analysisDataUrl: info.analysisDataUrl.startsWith('data:image/') ? info.analysisDataUrl : undefined,
      width: info.width,
      height: info.height,
      durationSeconds: tplDurationSeconds,
      forceOverwriteText: false
    });
  };

  const fetchSceneOperationRecommendation = async (
    operation: string,
    durationSeconds: number,
    applyAutoFields: boolean = true
  ) => {
    try {
      const qs = new URLSearchParams({
        operation,
        templateType: 'video',
        durationSeconds: String(Math.max(4, Math.min(15, durationSeconds || 7)))
      });
      const res = await fetch(`/api/admin/templates/recommend-operation?${qs.toString()}`, {
        headers: getAdminHeaders()
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.recommendation) {
        const rec = data.recommendation;
        const iq = data.indicativeQuote;
        const creditsVal =
          iq && typeof iq.credits === 'number'
            ? iq.credits
            : typeof rec.indicativeCredits === 'number'
            ? rec.indicativeCredits
            : null;
        setSceneAutoRecPreview({
          recommendedModelId: rec.recommendedModelId,
          modelLabel: rec.modelLabel || rec.recommendedModelId,
          reason: rec.reason,
          indicativeCredits: creditsVal,
          indicativeUsd: typeof rec.indicativeUsd === 'number' ? rec.indicativeUsd : null
        });
        if (applyAutoFields) {
          setSceneProvider(rec.provider);
          setSceneAdapter(rec.adapterId);
          setSceneModel(rec.recommendedModelId);
          setSceneWorkflow(rec.workflow);
          setSceneResolution((rec.defaultResolution as '480p' | '720p' | '1080p') || '480p');
          if (creditsVal !== null && creditsVal > 0) {
            setSceneCreditCost(creditsVal);
          }
        }
      }
    } catch {
      // Optional scene preview
    }
  };

  // One-Time Reusable Automatic Presets hydrated from MODEL_REGISTRY (Omni excluded from customer presets)
  const applyRecipePreset = (preset: 'gemini_photo' | 'higgsfield_motion' | 'higgsfield_object_swap' | 'smart_canvas' | 'custom') => {
    setRecipePreset(preset);
    if (preset === 'gemini_photo') {
      const reg = getRegisteredModelEntry('gemini-3.1-flash-lite-image');
      setTplEngine('AI_GENERATION');
      setRecipeProvider(reg?.provider || 'gemini');
      setRecipeModel(reg?.modelId || 'gemini-3.1-flash-lite-image');
      setRecipeWorkflow(reg?.workflow || 'PHOTO_GENERATION');
      setRecipePrompt(DEFAULT_PHOTO_RECIPE_PROMPT);
      setTplCostUsd(reg?.publishedPerImageUsd || 0.045);
      setTplDetectedType('photo');
      setTplInputType('IMAGE_ONLY');
      setTplResolutionLabel(reg?.appDefaultResolution || '1080p');
      setTplDurationSeconds(undefined);
    } else if (preset === 'higgsfield_motion') {
      const reg = getRegisteredModelEntry('hf_mult_motion_control_flash');
      const resLabel = reg?.appDefaultResolution || '480p';
      const outDur = reg?.appDefaultDurationSeconds || 4;
      const est = calculateEstimatedProviderCostUsd({
        modelId: 'hf_mult_motion_control_flash',
        resolution: resLabel,
        sourceVideoDurationSeconds: 15,
        requestedOutputDurationSeconds: outDur,
        allowPublishedListPriceFallback: true
      });
      setTplEngine('AI_GENERATION');
      setRecipeProvider(reg?.provider || 'higgsfield');
      setRecipeModel(reg?.modelId || 'hf_mult_motion_control_flash');
      setRecipeWorkflow(reg?.workflow || 'MOTION_TRANSFER');
      setRecipePrompt(DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT);
      setTplCostUsd(est.estimatedProviderCostUsd ?? 0);
      setTplDetectedType('video');
      setTplInputType('IMAGE_ONLY');
      setTplResolutionLabel(resLabel);
      setTplDurationSeconds(outDur);
    } else if (preset === 'higgsfield_object_swap') {
      const reg = getRegisteredModelEntry('hf_mult_replace_object_flash');
      const resLabel = reg?.appDefaultResolution || '480p';
      const outDur = reg?.appDefaultDurationSeconds || 4;
      const est = calculateEstimatedProviderCostUsd({
        modelId: 'hf_mult_replace_object_flash',
        resolution: resLabel,
        sourceVideoDurationSeconds: 15,
        requestedOutputDurationSeconds: outDur,
        allowPublishedListPriceFallback: true
      });
      setTplEngine('AI_GENERATION');
      setRecipeProvider(reg?.provider || 'higgsfield');
      setRecipeModel(reg?.modelId || 'hf_mult_replace_object_flash');
      setRecipeWorkflow(reg?.workflow || 'OBJECT_SWAP');
      setRecipePrompt('Seamless AI object/character replacement matching scene lighting, reflections, shadows, and natural depth of field.');
      setTplCostUsd(est.estimatedProviderCostUsd ?? 0);
      setTplDetectedType('video');
      setTplInputType('IMAGE_ONLY');
      setTplResolutionLabel(resLabel);
      setTplDurationSeconds(outDur);
    } else if (preset === 'smart_canvas') {
      const reg = getRegisteredModelEntry('smart_canvas_ffmpeg');
      setTplEngine('SMART_TEMPLATE');
      setRecipeProvider(reg?.provider || 'smart_template');
      setRecipeModel(reg?.modelId || 'smart_canvas_ffmpeg');
      setRecipeWorkflow('retro-polaroid-warm');
      setRecipePrompt('Deterministic local Smart Canvas frame rendering via Resvg & FFmpeg with subtle color tone styling.');
      setTplCostUsd(0.0);
      setTplDetectedType('photo');
      setTplInputType('IMAGE_ONLY');
      setTplResolutionLabel('1080p');
      setTplDurationSeconds(undefined);
    }
  };

  // --- PRICING PAGE MULTI-BANNER ROTATION POOL HANDLERS ---
  const fetchPricingBannerConfig = async () => {
    setIsLoadingPricingBanner(true);
    try {
      const res = await fetch('/api/admin/pricing-banners', {
        headers: getAdminHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data.items) ? data.items : [];
        setPricingBannerPool(items);
        if (data.defaultBanner) {
          setTestRotatedBanner(data.defaultBanner);
        } else if (items.length > 0) {
          setTestRotatedBanner(items[0]);
        } else {
          setTestRotatedBanner(null);
        }
      } else {
        const pubRes = await fetch('/api/pricing-banner?t=' + Date.now());
        if (pubRes.ok) {
          const pubData = await pubRes.json();
          if (pubData.banner) {
            setTestRotatedBanner(pubData.banner);
          }
        }
      }
    } catch (err) {
      console.warn('[Admin] Failed to load pricing banners pool', err);
    } finally {
      setIsLoadingPricingBanner(false);
    }
  };

  const handleAddPricingBannerToPool = async () => {
    if (!newBannerPreview) {
      showNotification('कृपया पहले कोई फोटो या वीडियो चुनें!', 'error');
      return;
    }
    setIsSavingPricingBanner(true);
    try {
      const res = await fetch('/api/admin/pricing-banners', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          mediaBase64: newBannerPreview.startsWith('data:') ? newBannerPreview : undefined,
          mediaUrl: !newBannerPreview.startsWith('data:') ? newBannerPreview : undefined,
          mediaType: newBannerType,
          posterBase64: newBannerPosterPreview.startsWith('data:') ? newBannerPosterPreview : undefined,
          posterUrl: !newBannerPosterPreview.startsWith('data:') ? newBannerPosterPreview : undefined,
          altText: newBannerAltText || 'AI Prime Studio VIP Pass',
          isEnabled: true
        })
      });

      const resData = await res.json().catch(() => ({}));
      if (res.ok && resData.success) {
        showNotification('नया बैनर सफलतापूर्वक पूल में जोड़ा गया! ग्राहक के हर रिफ्रेश पर यह रोटेट होगा।');
        setNewBannerPreview('');
        setNewBannerPosterPreview('');
        if (Array.isArray(resData.pool)) {
          setPricingBannerPool(resData.pool);
          setTestRotatedBanner(resData.item);
        } else {
          fetchPricingBannerConfig();
        }
      } else {
        const errMsg = resData.error || (res.status === 403 ? 'Admin authorization failed. Account is not an authorized administrator.' : `Failed to add banner (HTTP ${res.status})`);
        showNotification(errMsg, 'error');
        if (res.status === 403) {
          setIsAdminVerified(false);
        }
      }
    } catch (err: any) {
      showNotification(err.message || 'बैनर अपलोड करते समय नेटवर्क त्रुटि हुई', 'error');
    } finally {
      setIsSavingPricingBanner(false);
    }
  };

  const handleToggleBannerStatus = async (bannerId: string, currentStatus: boolean) => {
    try {
      const res = await fetch(`/api/admin/pricing-banners/${bannerId}/toggle`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ isEnabled: !currentStatus })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showNotification(!currentStatus ? 'बैनर सक्रिय (Active) कर दिया गया है' : 'बैनर निष्क्रिय (Disabled) कर दिया गया है');
        if (Array.isArray(data.pool)) {
          setPricingBannerPool(data.pool);
        } else {
          fetchPricingBannerConfig();
        }
      } else {
        showNotification(data.error || 'स्थिति बदलने में विफल', 'error');
      }
    } catch (err: any) {
      showNotification(err.message || 'त्रुटि हुई', 'error');
    }
  };

  const handleDeleteBannerFromPool = (bannerId: string) => {
    const item = pricingBannerPool.find((b) => b.id === bannerId);
    setItemToDelete({
      type: 'bannerPool',
      id: bannerId,
      title: item?.altText || 'Pricing Banner'
    });
  };

  const handleStartEditPricingBanner = (banner: any) => {
    setEditingPricingBanner(banner);
    setEditPricingBannerAltText(banner.altText || '');
    setEditPricingBannerPreview(banner.mediaUrl || '');
    setEditPricingBannerType(banner.mediaType || 'image');
    setEditPricingBannerPosterPreview(banner.posterUrl || '');
    setEditPricingBannerIsEnabled(banner.isEnabled !== false);
  };

  const handleSaveEditPricingBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPricingBanner) return;
    setIsUpdatingPricingBanner(true);
    try {
      const res = await fetch(`/api/admin/pricing-banners/${editingPricingBanner.id}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          altText: editPricingBannerAltText.trim() || 'AI Prime Studio VIP Pass',
          mediaBase64: editPricingBannerPreview.startsWith('data:') ? editPricingBannerPreview : undefined,
          mediaUrl: !editPricingBannerPreview.startsWith('data:') ? editPricingBannerPreview : undefined,
          mediaType: editPricingBannerType,
          posterBase64: editPricingBannerPosterPreview.startsWith('data:') ? editPricingBannerPosterPreview : undefined,
          posterUrl: !editPricingBannerPosterPreview.startsWith('data:') ? editPricingBannerPosterPreview : undefined,
          isEnabled: editPricingBannerIsEnabled
        })
      });
      const resData = await res.json().catch(() => ({}));
      if (res.ok && resData.success) {
        showNotification('प्राइसिंग बैनर सफलतापूर्वक अपडेट किया गया!');
        if (Array.isArray(resData.pool)) {
          setPricingBannerPool(resData.pool);
          if (testRotatedBanner?.id === editingPricingBanner.id) {
            setTestRotatedBanner(resData.item || resData.pool[0]);
          }
        } else {
          await fetchPricingBannerConfig();
        }
        setEditingPricingBanner(null);
      } else {
        showNotification(resData.error || 'अपडेट करने में विफल', 'error');
      }
    } catch (err: any) {
      showNotification(err.message || 'नेटवर्क त्रुटि हुई', 'error');
    } finally {
      setIsUpdatingPricingBanner(false);
    }
  };

  const handleTestRandomRefresh = async () => {
    setIsTestingRefresh(true);
    try {
      const res = await fetch(`/api/pricing-banner?t=${Date.now()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.banner) {
          setTestRotatedBanner(data.banner);
          showNotification('🎲 रिफ्रेश टेस्ट सफल: ग्राहक को यह बैनर दिखाई देगा!');
        }
      }
    } catch (err) {
      console.warn('[Admin] Test refresh failed', err);
    } finally {
      setIsTestingRefresh(false);
    }
  };

  // --- MEDIA FILE HANDLERS (Independent Cover, Preview, and Sample Result) ---
  const handleTplFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video');
    const detected: 'photo' | 'video' = isVideo ? 'video' : 'photo';
    setTplDetectedType(detected);
    if (!editingTemplate) {
      if (!recipePrompt || recipePrompt === DEFAULT_PHOTO_RECIPE_PROMPT || recipePrompt === DEFAULT_VIDEO_RECIPE_PROMPT) {
        setRecipePrompt(detected === 'photo' ? DEFAULT_PHOTO_RECIPE_PROMPT : DEFAULT_VIDEO_RECIPE_PROMPT);
      }
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      setTplMediaPreview(dataUrl);
      if (isVideo) {
        const meta = await inspectVideoFileForAutoRecommend(file);
        void runSmartMediaAutoRecommend({
          mediaType: 'video',
          analysisDataUrl: meta.frameDataUrl,
          fileName: file.name,
          width: meta.width,
          height: meta.height,
          durationSeconds: meta.durationSeconds
        });
      } else {
        const meta = await inspectImageForAutoRecommend(dataUrl);
        void runSmartMediaAutoRecommend({
          mediaType: 'photo',
          analysisDataUrl: meta.analysisDataUrl,
          fileName: file.name,
          width: meta.width,
          height: meta.height
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCoverFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTplCoverPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleCoverVideoFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTplCoverVideoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSampleFaceFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTplSampleFaceThumbnail(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSampleBeforeFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTplSampleBefore(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSampleResultFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video');
    const detected: 'photo' | 'video' = isVideo ? 'video' : 'photo';
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      setTplSampleResultPreview(dataUrl);
      // Auto-reuse AFTER sample as Cover Photo so Admin doesn't have to upload it twice!
      if (!showCustomCoverOverride && !isVideo) {
        setTplCoverPreview(dataUrl);
      }
      if (!editingTemplate || tplDetectedType === detected) {
        setTplDetectedType(detected);
        setTplMediaPreview(dataUrl);
      }
      if (!editingTemplate && tplRoutingModeRef.current === 'auto') {
        if (isVideo) {
          const meta = await inspectVideoFileForAutoRecommend(file);
          void runSmartMediaAutoRecommend({
            mediaType: 'video',
            analysisDataUrl: meta.frameDataUrl,
            fileName: file.name,
            width: meta.width,
            height: meta.height,
            durationSeconds: meta.durationSeconds
          });
        } else {
          const meta = await inspectImageForAutoRecommend(dataUrl);
          void runSmartMediaAutoRecommend({
            mediaType: 'photo',
            analysisDataUrl: meta.analysisDataUrl,
            fileName: file.name,
            width: meta.width,
            height: meta.height
          });
        }
      } else if (isVideo) {
        const meta = await inspectVideoFileForAutoRecommend(file);
        lastAnalyzedPayloadRef.current = meta.frameDataUrl
          ? {
              imageDataUrl: meta.frameDataUrl,
              mediaType: 'video',
              fileName: file.name,
              width: meta.width,
              height: meta.height,
              durationSeconds: meta.durationSeconds
            }
          : null;
      } else {
        const meta = await inspectImageForAutoRecommend(dataUrl);
        lastAnalyzedPayloadRef.current = meta.analysisDataUrl.startsWith('data:image/')
          ? {
              imageDataUrl: meta.analysisDataUrl,
              mediaType: 'photo',
              fileName: file.name,
              width: meta.width,
              height: meta.height
            }
          : null;
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDrivingFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      setRecipeDrivingVideoPreview(reader.result as string);
      setRecipeDrivingVideoUrl(''); // clear raw url since uploading fresh file
      const meta = await inspectVideoFileForAutoRecommend(file);
      if (tplRoutingModeRef.current === 'auto') {
        void runSmartMediaAutoRecommend({
          mediaType: 'video',
          analysisDataUrl: meta.frameDataUrl,
          fileName: file.name,
          width: meta.width,
          height: meta.height,
          durationSeconds: meta.durationSeconds
        });
      }
    };
    reader.readAsDataURL(file);
  };

  // --- PROVIDER CATALOG HANDLERS ---
  const fetchProviderCatalog = async () => {
    setCatalogLoading(true);
    try {
      const res = await fetch('/api/admin/provider-catalog', {
        headers: getAdminHeaders()
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.items)) {
        setCatalogItems(data.items);
        setCatalogSource(data.source || 'official_higgsfield_api');
        showNotification(`Catalog refreshed: ${data.items.length} official models available`);
      } else {
        showNotification('Failed to load catalog: ' + (data.error || 'Unknown error'), 'error');
      }
    } catch (err: any) {
      showNotification('Network error loading catalog', 'error');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleImportCatalogItem = (item: any) => {
    setEditingTemplate(null);
    setTplTitle(item.name || item.model);
    setTplDescription(item.description || `Official ${item.provider} ${item.name}`);
    setTplCategory(item.category || 'Trending');
    setTplAspectRatio(item.aspectRatio || '9:16');
    setTplCostUsd(
      item.providerCostUsd ??
        resolveAuthoritativeTemplatePricing({
          modelId: item.model,
          type: item.outputType === 'video' ? 'video' : 'photo',
          engine: 'AI_GENERATION'
        }).providerCostUsd
    );
    setTplDetectedType(item.outputType === 'video' ? 'video' : 'photo');
    setTplInputType(item.inputType || 'IMAGE_OR_VIDEO');

    setRecipeProvider(item.provider);
    setRecipeModel(item.model);
    setRecipeWorkflow(item.recipe?.workflow || 'neural-cinematic');
    setRecipePrompt(
      item.recipe?.prompt ||
      `${item.name}. Official provider preset: ${item.model}. Preserve identity & high aesthetic production quality.`
    );
    setRecipePreset('custom');

    // Reset media assets for user review upload
    setTplCoverPreview('');
    setTplMediaPreview('');
    setTplSampleResultPreview('');

    if (item.manualRecipeRequired) {
      setImportNotice(
        '⚠️ Manual Recipe Required: The provider catalog did not supply complete executable prompts. Please review and customize the prompt and parameters below before publishing.'
      );
    } else {
      setImportNotice(null);
    }

    setActiveTab('templates');
    setSubTab('add');
    showNotification(`Imported ${item.name}! Add preview media & review before publishing live.`);
  };

  // --- RECIPE JSON UPLOAD & PASTE HANDLERS ---
  const applyRecipeJsonObject = (recipeObj: any) => {
    if (!recipeObj || typeof recipeObj !== 'object') {
      showNotification('Recipe must be a valid JSON object', 'error');
      return;
    }
    const r = recipeObj.recipe || recipeObj;
    if (r.provider) setRecipeProvider(r.provider);
    if (r.model) setRecipeModel(r.model);
    if (r.workflow) setRecipeWorkflow(r.workflow);
    if (r.prompt) setRecipePrompt(r.prompt);
    if (r.inputType) setTplInputType(r.inputType);
    if (r.drivingVideoUrl) setRecipeDrivingVideoUrl(r.drivingVideoUrl);
    if (recipeObj.title && !tplTitle) setTplTitle(recipeObj.title);
    if (recipeObj.description && !tplDescription) setTplDescription(recipeObj.description);
    if (recipeObj.category) setTplCategory(recipeObj.category);
    if (recipeObj.aspectRatio) setTplAspectRatio(recipeObj.aspectRatio);
    if (recipeObj.providerCostUsd) setTplCostUsd(Number(recipeObj.providerCostUsd));
    setRecipePreset('custom');
    showNotification('Recipe JSON validated and applied successfully!');
  };

  const handleUploadRecipeJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        applyRecipeJsonObject(parsed);
      } catch (err: any) {
        showNotification('Invalid Recipe JSON: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleApplyPastedJson = () => {
    setPasteJsonError(null);
    if (!pasteJsonText.trim()) {
      setPasteJsonError('Please paste JSON text');
      return;
    }
    try {
      const parsed = JSON.parse(pasteJsonText.trim());
      applyRecipeJsonObject(parsed);
      setShowPasteJsonModal(false);
      setPasteJsonText('');
    } catch (err: any) {
      setPasteJsonError('Invalid JSON format: ' + err.message);
    }
  };

  const startEditTemplate = (tpl: Template) => {
    setEditingTemplate(tpl);
    setTplTitle(tpl.title);
    setTplDescription(tpl.description || '');
    setTplCategory(tpl.category);
    setTplAspectRatio(tpl.aspectRatio);
    setTplIsFeatured(Boolean(tpl.isFeatured));
    setTplIsActive(tpl.isActive !== false);
    setTplBadge(tpl.badge || '');
    setTplTagsInput(tpl.tags ? tpl.tags.join(', ') : '');
    setTplCostUsd(
      tpl.providerCostUsd ??
        resolveAuthoritativeTemplatePricing({
          modelId: tpl.model || tpl.recipe?.model,
          type: tpl.type,
          engine: tpl.engine,
          resolution: tpl.resolutionLabel as any,
          durationSeconds: tpl.durationSeconds
        }).providerCostUsd
    );
    setTplCoverPreview(tpl.coverImage || tpl.sampleResult || tpl.sampleAfter || tpl.cover || '');
    setTplCoverVideoPreview(tpl.coverVideo || (tpl.cover?.endsWith('.mp4') ? tpl.cover : ''));
    setTplMediaPreview(tpl.preview || tpl.sampleResult || tpl.sampleAfter || tpl.cover || '');
    setTplSampleResultPreview(tpl.sampleResult || tpl.sampleAfter || '');
    setTplSampleFaceThumbnail(tpl.sampleFaceThumbnail || '');
    setTplSampleBefore(tpl.sampleBefore || '');
    setTplDetectedType(tpl.type);
    setTplInputType(tpl.inputType || (tpl.type === 'video' ? 'IMAGE_OR_VIDEO' : 'IMAGE_ONLY'));
    setTplOptionalPartner(Boolean((tpl as any).optionalPartner === true || (tpl.recipe as any)?.optionalPartner === true));
    setTplAvatarLookEnabled(Boolean(!tpl.isCouple && tpl.avatarLook?.enabled));
    setTplAvatarLookCategory(tpl.avatarLook?.category || 'Business / Professional');
    setTplAvatarLookPose(tpl.avatarLook?.pose || 'standing');
    setTplAvatarLookSingleVerified(Boolean(!tpl.isCouple && tpl.avatarLook?.singlePersonVerified));
    setTplAvatarLookBodyBuild(tpl.avatarLook?.bodyBuild || '');
    setTplAvatarLookOutfit(tpl.avatarLook?.outfitSummary || '');
    setTplAvatarLookHeadAngle(tpl.avatarLook?.headAngle || '');
    setTplAvatarLookBackground(tpl.avatarLook?.backgroundSummary || '');
    setTplAvatarLookFraming(tpl.avatarLook?.framingNote || '');
    const savedTarget = tpl.faceSwapTarget || tpl.recipe?.faceSwapTarget;
    setTplSingleTargetIndex(Number.isInteger(savedTarget?.single?.targetIndex) ? Number(savedTarget!.single!.targetIndex) : 0);
    setTplSingleTargetGender(savedTarget?.single?.targetGender || 'all');
    setTplCouplePersonAIndex(Number.isInteger(savedTarget?.couple?.personA?.targetIndex) ? Number(savedTarget!.couple!.personA!.targetIndex) : 0);
    setTplCouplePersonAGender(savedTarget?.couple?.personA?.targetGender || 'male');
    setTplCouplePersonBIndex(Number.isInteger(savedTarget?.couple?.personB?.targetIndex) ? Number(savedTarget!.couple!.personB!.targetIndex) : 1);
    setTplCouplePersonBGender(savedTarget?.couple?.personB?.targetGender || 'female');
    setTplCoupleFaceCount(typeof savedTarget?.couple?.targetFaceCount === 'number' ? savedTarget.couple.targetFaceCount : 2);
    if (tpl.requiredInputs && tpl.requiredInputs.length > 0) {
      setTplRequiredInputs(tpl.requiredInputs);
    } else if (tpl.category === 'Couple') {
      setTplRequiredInputs([
        { id: 'partner_1', slotId: 'partner_1', label: 'आपकी Photo', type: 'image', isRequired: true, description: 'Boy / Person A clear face photo' },
        { id: 'partner_2', slotId: 'partner_2', label: 'Partner की Photo', type: 'image', isRequired: true, description: 'Girl / Person B clear face photo' }
      ]);
    } else {
      setTplRequiredInputs([]);
    }
    setImportNotice(null);

    const restoredEngine: TemplateEngine =
      tpl.engine === 'SMART_TEMPLATE' || tpl.recipe?.engine === 'SMART_TEMPLATE'
        ? 'SMART_TEMPLATE'
        : 'AI_GENERATION';
    const restoredProvider = (
      tpl.provider ||
      tpl.recipe?.provider ||
      (restoredEngine === 'SMART_TEMPLATE'
        ? 'smart_template'
        : tpl.type === 'video'
        ? 'higgsfield'
        : 'gemini')
    ).toString();
    const restoredModel = (
      tpl.model ||
      tpl.recipe?.model ||
      (restoredEngine === 'SMART_TEMPLATE'
        ? 'smart_canvas_ffmpeg'
        : tpl.type === 'video'
        ? 'hf_mult_motion_control_flash'
        : 'gemini-3.1-flash-lite-image')
    ).toString();
    const restoredWorkflow = (tpl.recipe?.workflow || tpl.workflow || 'PHOTO_GENERATION').toString();

    setTplEngine(restoredEngine);
    setRecipeProvider(restoredProvider);
    setRecipeModel(restoredModel);
    setRecipeWorkflow(restoredWorkflow);
    setRecipePrompt(
      tpl.recipe?.prompt?.trim()
        ? tpl.recipe.prompt
        : tpl.type === 'video'
        ? DEFAULT_VIDEO_RECIPE_PROMPT
        : DEFAULT_PHOTO_RECIPE_PROMPT
    );
    setRecipeDrivingVideoUrl(tpl.recipe?.drivingVideoUrl || tpl.drivingVideoUrl || '');
    setTplResolutionLabel(
      tpl.resolutionLabel === '480p' || tpl.resolutionLabel === '720p' || tpl.resolutionLabel === '1080p'
        ? tpl.resolutionLabel
        : tpl.type === 'video'
        ? (restoredModel.includes('replace_object') || restoredEngine === 'SMART_TEMPLATE' ? '720p' : '480p')
        : '1080p'
    );
    setTplDurationSeconds(
      tpl.durationSeconds || tpl.recipe?.duration || (tpl.type === 'video' ? (restoredEngine === 'SMART_TEMPLATE' ? 5 : 4) : undefined)
    );
    const restoredCap = resolveTemplateCapability(tpl);
    if (restoredCap.isLegacyCustomOverride) {
      setRecipePreset('custom');
    } else if (restoredEngine === 'SMART_TEMPLATE' || restoredProvider === 'smart_template') {
      setRecipePreset('smart_canvas');
    } else if (restoredModel === 'hf_mult_replace_object_flash') {
      setRecipePreset('higgsfield_object_swap');
    } else if (restoredProvider === 'higgsfield' || restoredModel === 'hf_mult_motion_control_flash') {
      setRecipePreset('higgsfield_motion');
    } else if (restoredProvider === 'gemini' && !restoredModel.includes('omni')) {
      setRecipePreset('gemini_photo');
    } else {
      setRecipePreset('custom');
    }

    const inferredOp =
      tpl.operation ||
      tpl.recipe?.operation ||
      (restoredEngine === 'SMART_TEMPLATE'
        ? 'SMART_CANVAS'
        : restoredModel === 'hf_mult_replace_object_flash'
        ? 'OBJECT_SWAP'
        : restoredProvider === 'wavespeed' ||
          restoredModel === 'wavespeed-ai/image-face-swap' ||
          restoredWorkflow.toUpperCase() === 'PHOTO_FACE_SWAP'
        ? 'PHOTO_FACE_SWAP'
        : tpl.type === 'video'
        ? 'MOTION_TRANSFER'
        : 'PHOTO_GENERATION');
    const isAutoSaved = tpl.routingMode === 'auto';
    setTplOperation(inferredOp);
    setTplRoutingMode(isAutoSaved ? 'auto' : 'manual');
    setSmartAnalysis(null);
    setSmartAnalysisError(null);
    setSmartAnalysisStatus('idle');
    lastAnalyzedPayloadRef.current = null;
    setShowManualOverride(!isAutoSaved);
    fetchTemplateOperationRecommendation(inferredOp, tpl.type, false);

    setRecipeDrivingVideoPreview('');
    setTplCustomOptions(
      Array.isArray(tpl.customerCustomizationOptions) ? tpl.customerCustomizationOptions : []
    );
    setCustomOptionDrafts([]);
    setCustomOptionsError(null);
    setSubTab('edit');
  };

  const compressAdminImageDataUrlIfNeeded = async (dataUrl: string): Promise<string> => {
    if (!dataUrl.startsWith('data:image/')) return dataUrl;
    if (dataUrl.startsWith('data:image/gif')) return dataUrl;
    // Only compress images larger than ~3.5MB base64 (~2.6MB binary) to keep upload fast & crisp
    if (dataUrl.length < 3_500_000) return dataUrl;
    if (typeof Image === 'undefined' || typeof document === 'undefined') return dataUrl;
    return await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 2048;
          let targetW = img.naturalWidth || img.width;
          let targetH = img.naturalHeight || img.height;
          if (targetW > maxDim || targetH > maxDim) {
            const ratio = Math.min(maxDim / targetW, maxDim / targetH);
            targetW = Math.max(1, Math.round(targetW * ratio));
            targetH = Math.max(1, Math.round(targetH * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(dataUrl);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', 0.88);
          resolve(compressed && compressed.length < dataUrl.length ? compressed : dataUrl);
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const uploadAdminMediaAsset = async (
    rawVal: string,
    label: string,
    uploadedCache: Map<string, string>
  ): Promise<string> => {
    if (!rawVal || !rawVal.startsWith('data:')) return rawVal;
    const cached = uploadedCache.get(rawVal);
    if (cached) return cached;

    setTplUploadStage(`Preparing ${label}...`);
    const normalizedDataUrl = await compressAdminImageDataUrlIfNeeded(rawVal);
    const cachedAfterNorm = uploadedCache.get(normalizedDataUrl);
    if (cachedAfterNorm) {
      uploadedCache.set(rawVal, cachedAfterNorm);
      return cachedAfterNorm;
    }

    const mimeMatch = normalizedDataUrl.substring(0, 64).match(/^data:([^;]+);base64,/);
    const mimeType = (mimeMatch?.[1] || 'application/octet-stream').toLowerCase();
    const ext = mimeType.includes('mp4')
      ? 'mp4'
      : mimeType.includes('quicktime')
      ? 'mov'
      : mimeType.includes('webm')
      ? 'webm'
      : mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
      ? 'webp'
      : 'jpg';
    const safeSlug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'asset';
    const filename = `${safeSlug}.${ext}`;

    const blobRes = await fetch(normalizedDataUrl);
    const blob = await blobRes.blob();
    const maxBytes = 28 * 1024 * 1024;
    if (blob.size > maxBytes) {
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
      throw new Error(
        `${label} is ${sizeMb}MB, which exceeds the 28MB single-file upload limit. Please trim or compress the file and retry.`
      );
    }

    const sizeMbLabel = (blob.size / (1024 * 1024)).toFixed(1);
    setTplUploadStage(`Uploading ${label} (${sizeMbLabel} MB)...`);

    const token = getStoredSessionToken() || '';
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Filename': filename,
        'X-Mime-Type': mimeType
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const uploadUrl = `/api/admin/upload-media?filename=${encodeURIComponent(filename)}&mimeType=${encodeURIComponent(mimeType)}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers,
        body: blob,
        signal: controller.signal
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
      if (!res.ok || !data?.url) {
        if (res.status === 413) {
          throw new Error(`${label} is too large for the gateway (HTTP 413). Please upload a smaller file.`);
        }
        const rawErr =
          data?.error ||
          (res.status === 403
            ? 'Admin authorization failed. Please re-sign in with an authorized admin account.'
            : `Upload failed for ${label} (HTTP ${res.status})`);
        throw new Error(rawErr);
      }
      uploadedCache.set(rawVal, data.url);
      uploadedCache.set(normalizedDataUrl, data.url);
      return data.url;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(`${label} upload timed out after 90s. Check your internet connection and retry.`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTplSaveError(null);
    if (!tplTitle.trim()) {
      const msg = 'Please enter a template title';
      setTplSaveError(msg);
      showNotification(msg, 'error');
      return;
    }

    setIsSubmitting(true);
    setTplUploadStage('Preparing template assets...');
    const tags = tplTagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const resolvedAdapter = resolveTemplateCapability({
      type: tplDetectedType,
      engine: tplEngine,
      provider: recipeProvider,
      model: recipeModel,
      workflow: recipeWorkflow
    }).adapter;

    const resolvedDuration =
      tplDetectedType === 'video'
        ? (tplDurationSeconds || (tplEngine === 'SMART_TEMPLATE' ? 5 : 4))
        : undefined;

    try {
      const uploadedCache = new Map<string, string>();
      const uploadedSampleFace = tplSampleFaceThumbnail.startsWith('data:')
        ? await uploadAdminMediaAsset(tplSampleFaceThumbnail, 'Face Thumbnail', uploadedCache)
        : tplSampleFaceThumbnail;
      const uploadedSampleBefore = tplSampleBefore.startsWith('data:')
        ? await uploadAdminMediaAsset(tplSampleBefore, 'Before Sample', uploadedCache)
        : tplSampleBefore;
      const uploadedSampleResult = tplSampleResultPreview.startsWith('data:')
        ? await uploadAdminMediaAsset(tplSampleResultPreview, 'After Sample Result', uploadedCache)
        : tplSampleResultPreview;
      const uploadedCoverImage = tplCoverPreview.startsWith('data:')
        ? await uploadAdminMediaAsset(tplCoverPreview, 'Cover Image', uploadedCache)
        : tplCoverPreview;
      const uploadedCoverVideo = tplCoverVideoPreview.startsWith('data:')
        ? await uploadAdminMediaAsset(tplCoverVideoPreview, 'Cover Video', uploadedCache)
        : tplCoverVideoPreview;
      const uploadedMediaPreview = tplMediaPreview.startsWith('data:')
        ? await uploadAdminMediaAsset(tplMediaPreview, 'Preview Media', uploadedCache)
        : tplMediaPreview;
      const uploadedDrivingVideo = recipeDrivingVideoPreview.startsWith('data:')
        ? await uploadAdminMediaAsset(recipeDrivingVideoPreview, 'Driving Video', uploadedCache)
        : recipeDrivingVideoUrl.trim();

      setTplUploadStage('Saving template to database...');

      const isCoupleSelected = tplCategory === 'Couple' || Boolean(editingTemplate?.isCouple);
      const effectiveOptionalPartner = Boolean(isCoupleSelected && tplOptionalPartner);
      const effectiveRequiredInputs =
        tplRequiredInputs.length > 0
          ? tplRequiredInputs.map((slot) => {
              const isPersonBSlot =
                isCoupleSelected &&
                (slot.id === 'partner_2' ||
                  slot.slotId === 'partner_2' ||
                  slot.role === 'person_b' ||
                  slot.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_B');
              return isPersonBSlot
                ? {
                    ...slot,
                    isRequired: !effectiveOptionalPartner,
                    label: effectiveOptionalPartner ? 'Partner Photo (Optional)' : slot.label || 'Partner की Photo',
                    description: effectiveOptionalPartner
                      ? 'Upload Partner Photo (Optional). Skip to keep the original partner.'
                      : slot.description
                  }
                : slot;
            })
          : undefined;

      const recipePayload: any = {
        version: '1.0',
        inputType: tplInputType,
        provider: recipeProvider,
        adapter: resolvedAdapter,
        model: recipeModel,
        engine: tplEngine,
        prompt: recipePrompt.trim(),
        workflow: recipeWorkflow,
        routingMode: tplRoutingMode,
        operation: tplOperation,
        optionalPartner: effectiveOptionalPartner,
        ...(autoRecPreview ? { recommendedModel: autoRecPreview.recommendedModelId, recommendationReason: autoRecPreview.reason } : {}),
        aspectRatio: tplAspectRatio,
        duration: resolvedDuration,
        drivingVideoUrl: uploadedDrivingVideo || undefined,
        sampleFaceThumbnail: uploadedSampleFace || undefined,
        sampleBefore: uploadedSampleBefore || undefined,
        sampleResult: uploadedSampleResult || undefined,
        requiredInputs: effectiveRequiredInputs
      };

      const saveController = new AbortController();
      const saveTimeoutId = setTimeout(() => saveController.abort(), 60000);

      try {
        if (editingTemplate) {
          // UPDATE existing
          const updateBody: any = {
            title: tplTitle.trim(),
            description: tplDescription.trim(),
            category: tplCategory,
            aspectRatio: tplAspectRatio,
            isFeatured: tplIsFeatured,
            isActive: tplIsActive,
            isCouple: isCoupleSelected,
            optionalPartner: effectiveOptionalPartner,
            faceSwapTarget: isCoupleSelected
              ? {
                  couple: {
                    personA: { targetIndex: tplCouplePersonAIndex, targetGender: tplCouplePersonAGender },
                    personB: { targetIndex: tplCouplePersonBIndex, targetGender: tplCouplePersonBGender },
                    targetFaceCount: tplCoupleFaceCount
                  }
                }
              : {
                  single: { targetIndex: tplSingleTargetIndex, targetGender: tplSingleTargetGender }
                },
            avatarLook: isCoupleSelected
              ? {
                  enabled: false,
                  category: tplAvatarLookCategory,
                  pose: tplAvatarLookPose,
                  singlePersonVerified: false
                }
              : tplAvatarLookEnabled
              ? {
                  enabled: true,
                  category: tplAvatarLookCategory,
                  pose: tplAvatarLookPose,
                  singlePersonVerified: tplAvatarLookSingleVerified,
                  ...(tplAvatarLookBodyBuild ? { bodyBuild: tplAvatarLookBodyBuild } : {}),
                  ...(tplAvatarLookOutfit.trim() ? { outfitSummary: tplAvatarLookOutfit.trim() } : {}),
                  ...(tplAvatarLookHeadAngle.trim() ? { headAngle: tplAvatarLookHeadAngle.trim() } : {}),
                  ...(tplAvatarLookBackground.trim() ? { backgroundSummary: tplAvatarLookBackground.trim() } : {}),
                  ...(tplAvatarLookFraming.trim() ? { framingNote: tplAvatarLookFraming.trim() } : {})
                }
              : {
                  enabled: false,
                  category: tplAvatarLookCategory,
                  pose: tplAvatarLookPose,
                  singlePersonVerified: false
                },
            badge: tplBadge || undefined,
            tags,
            type: tplDetectedType,
            inputType: tplInputType,
            routingMode: tplRoutingMode,
            operation: tplOperation,
            provider: recipeProvider,
            adapter: resolvedAdapter,
            workflow: recipeWorkflow,
            model: recipeModel,
            engine: tplEngine,
            resolutionLabel: tplResolutionLabel,
            durationSeconds: resolvedDuration,
            recipe: recipePayload,
            requiredInputs: effectiveRequiredInputs,
            customerCustomizationOptions: tplCustomOptions,
            providerCostUsd: resolveAuthoritativeTemplatePricing({
              modelId: recipeModel,
              type: tplDetectedType,
              engine: tplEngine,
              resolution: (tplResolutionLabel === '480p' || tplResolutionLabel === '720p' || tplResolutionLabel === '1080p' ? tplResolutionLabel : undefined) as any,
              durationSeconds: resolvedDuration,
              fallbackProviderCostUsd: Number(tplCostUsd) || undefined
            }).providerCostUsd
          };

          if (uploadedSampleFace) {
            updateBody.sampleFaceThumbnail = uploadedSampleFace;
          }
          if (uploadedSampleBefore) {
            updateBody.sampleBefore = uploadedSampleBefore;
          }

          const isNewAfterProvided =
            tplSampleResultPreview.startsWith('data:') ||
            (editingTemplate && uploadedSampleResult !== (editingTemplate.sampleResult || editingTemplate.sampleAfter));
          if (uploadedSampleResult) {
            updateBody.sampleResult = uploadedSampleResult;
            updateBody.sampleAfter = uploadedSampleResult;
            if (isNewAfterProvided) {
              updateBody.cover = uploadedSampleResult;
            }
          }

          if (uploadedCoverVideo.startsWith('data:')) {
            updateBody.coverVideoBase64 = uploadedCoverVideo;
          } else if (uploadedCoverVideo) {
            updateBody.coverVideo = uploadedCoverVideo;
          }

          if (uploadedCoverImage) {
            updateBody.coverImage = uploadedCoverImage;
          }

          if (!isNewAfterProvided) {
            if (uploadedCoverImage) {
              updateBody.cover = uploadedCoverImage;
            } else if (uploadedSampleResult) {
              updateBody.cover = uploadedSampleResult;
            }
          }

          if (uploadedMediaPreview) {
            updateBody.preview = uploadedMediaPreview;
          }

          if (uploadedDrivingVideo) {
            updateBody.drivingVideoUrl = uploadedDrivingVideo;
          }

          const res = await fetch(`/api/admin/templates/${encodeURIComponent(editingTemplate.id)}`, {
            method: 'PUT',
            headers: getAdminHeaders(),
            body: JSON.stringify(updateBody),
            signal: saveController.signal
          });

          const resData = await res.json().catch(() => null);
          if (res.ok) {
            if (resData?.savedAsSeparateDraft) {
              setDraftReadinessNotice({
                title: 'Original Active Template Preserved · Separate Draft Saved',
                message:
                  resData.message ||
                  'Published template stays Active untouched. Incomplete edits were saved as a separate Draft.',
                missingFields: resData?.readiness?.missingFields || [],
                preservedOriginal: true
              });
              showNotification('Published original preserved! Incomplete changes saved separately as Draft.');
            } else if (resData?.savedAsDraft) {
              setDraftReadinessNotice({
                title: 'Saved as Incomplete Draft (Not Published Active)',
                message: resData.message || 'Complete missing fields below before publishing live.',
                missingFields: resData?.readiness?.missingFields || []
              });
              showNotification('Template updated as Draft (missing readiness fields).');
            } else {
              setDraftReadinessNotice(null);
              showNotification('Template updated successfully!');
            }
            await Promise.all([fetchAdminTemplates(), refreshTemplates()]);
            setSubTab('list');
            setEditingTemplate(null);
          } else {
            const baseErr =
              resData?.error ||
              (res.status === 403
                ? 'Admin authorization failed. Account is not an authorized administrator.'
                : `Failed to update template (HTTP ${res.status})`);
            const errMsg = resData?.code ? `${baseErr} [${resData.code}]` : baseErr;
            setTplSaveError(errMsg);
            showNotification(errMsg, 'error');
            if (res.status === 403) {
              setIsAdminVerified(false);
            }
          }
        } else {
          // CREATE new (incomplete submissions are safely stored server-side as DRAFT_INCOMPLETE instead of publishing broken live cards)
          const isVideoMediaStr = (val?: string) =>
            Boolean(val && (/^data:video\//i.test(val) || /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(val)));
          const safeStillCoverImage =
            uploadedCoverImage && !isVideoMediaStr(uploadedCoverImage)
              ? uploadedCoverImage
              : uploadedSampleResult && !isVideoMediaStr(uploadedSampleResult)
              ? uploadedSampleResult
              : '';
          const effectiveCover =
            tplDetectedType === 'video'
              ? safeStillCoverImage || uploadedMediaPreview || uploadedDrivingVideo
              : safeStillCoverImage || uploadedMediaPreview;
          const createPayload: any = {
            title: tplTitle.trim(),
            description: tplDescription.trim() || `Trending ${tplCategory} AI Template`,
            category: tplCategory,
            aspectRatio: tplAspectRatio,
            isFeatured: tplIsFeatured,
            isActive: tplIsActive,
            isCouple: isCoupleSelected,
            optionalPartner: effectiveOptionalPartner,
            faceSwapTarget: isCoupleSelected
              ? {
                  couple: {
                    personA: { targetIndex: tplCouplePersonAIndex, targetGender: tplCouplePersonAGender },
                    personB: { targetIndex: tplCouplePersonBIndex, targetGender: tplCouplePersonBGender },
                    targetFaceCount: tplCoupleFaceCount
                  }
                }
              : {
                  single: { targetIndex: tplSingleTargetIndex, targetGender: tplSingleTargetGender }
                },
            ...(tplAvatarLookEnabled && !isCoupleSelected
              ? {
                  avatarLook: {
                    enabled: true,
                    category: tplAvatarLookCategory,
                    pose: tplAvatarLookPose,
                    singlePersonVerified: tplAvatarLookSingleVerified,
                    ...(tplAvatarLookBodyBuild ? { bodyBuild: tplAvatarLookBodyBuild } : {}),
                    ...(tplAvatarLookOutfit.trim() ? { outfitSummary: tplAvatarLookOutfit.trim() } : {}),
                    ...(tplAvatarLookHeadAngle.trim() ? { headAngle: tplAvatarLookHeadAngle.trim() } : {}),
                    ...(tplAvatarLookBackground.trim() ? { backgroundSummary: tplAvatarLookBackground.trim() } : {}),
                    ...(tplAvatarLookFraming.trim() ? { framingNote: tplAvatarLookFraming.trim() } : {})
                  }
                }
              : {}),
            badge: tplBadge || undefined,
            tags,
            type: tplDetectedType,
            inputType: tplInputType,
            mediaBase64: uploadedMediaPreview || effectiveCover || undefined,
            cover: effectiveCover || undefined,
            coverImage: safeStillCoverImage || undefined,
            ...(uploadedCoverVideo.startsWith('data:')
              ? { coverVideoBase64: uploadedCoverVideo }
              : uploadedCoverVideo
              ? { coverVideo: uploadedCoverVideo }
              : {}),
            sampleFaceThumbnail: uploadedSampleFace || undefined,
            sampleBefore: uploadedSampleBefore || undefined,
            sampleResult: uploadedSampleResult || undefined,
            drivingVideoUrl: uploadedDrivingVideo || undefined,
            routingMode: tplRoutingMode,
            operation: tplOperation,
            provider: recipeProvider,
            adapter: resolvedAdapter,
            workflow: recipeWorkflow,
            model: recipeModel,
            engine: tplEngine,
            resolutionLabel: tplResolutionLabel,
            durationSeconds: resolvedDuration,
            recipe: recipePayload,
            requiredInputs: effectiveRequiredInputs,
            customerCustomizationOptions: tplCustomOptions.length > 0 ? tplCustomOptions : undefined,
            providerCostUsd: resolveAuthoritativeTemplatePricing({
              modelId: recipeModel,
              type: tplDetectedType,
              engine: tplEngine,
              resolution: (tplResolutionLabel === '480p' || tplResolutionLabel === '720p' || tplResolutionLabel === '1080p' ? tplResolutionLabel : undefined) as any,
              durationSeconds: resolvedDuration,
              fallbackProviderCostUsd: Number(tplCostUsd) || undefined
            }).providerCostUsd
          };

          const res = await fetch('/api/admin/templates', {
            method: 'POST',
            headers: getAdminHeaders(),
            body: JSON.stringify(createPayload),
            signal: saveController.signal
          });

          const resData = await res.json().catch(() => null);
          if (res.ok) {
            if (resData?.savedAsDraft) {
              setDraftReadinessNotice({
                title: 'Saved as Draft (Not Published Active)',
                message:
                  resData.message ||
                  'Required readiness fields are incomplete, so this template was saved safely as an inactive Draft.',
                missingFields: resData?.readiness?.missingFields || []
              });
              showNotification('Saved as Draft (incomplete fields listed in notice).');
            } else {
              setDraftReadinessNotice(null);
              showNotification('Template published live to catalog!');
            }
            await Promise.all([fetchAdminTemplates(), refreshTemplates()]);
            setSubTab('list');
            setTplTitle('');
            setTplMediaPreview('');
            setTplCoverPreview('');
            setTplCoverVideoPreview('');
            setTplSampleResultPreview('');
            setTplSampleFaceThumbnail('');
            setTplSampleBefore('');
            setRecipeDrivingVideoPreview('');
            setRecipeDrivingVideoUrl('');
            setTplOptionalPartner(false);
            setTplCustomOptions([]);
            setCustomOptionDrafts([]);
            setCustomOptionsError(null);
            setImportNotice(null);
          } else {
            const errMsg =
              resData?.error ||
              (res.status === 403
                ? 'Admin authorization failed. Account is not an authorized administrator.'
                : `Failed to create template (HTTP ${res.status})`);
            setTplSaveError(errMsg);
            showNotification(errMsg, 'error');
            if (res.status === 403) {
              setIsAdminVerified(false);
            }
          }
        }
      } finally {
        clearTimeout(saveTimeoutId);
      }
    } catch (err: any) {
      const errMsg =
        err?.name === 'AbortError'
          ? 'Template save request timed out after 60s. Please retry.'
          : err?.message || 'Network error while saving template';
      setTplSaveError(errMsg);
      showNotification(errMsg, 'error');
    } finally {
      setIsSubmitting(false);
      setTplUploadStage(null);
    }
  };

  const handleDeleteTemplate = (target: string | Template) => {
    if (typeof target === 'string') {
      const found = displayTemplates.find((t) => t.id === target);
      setItemToDelete({
        type: 'template',
        id: target,
        title: found?.title || target
      });
    } else {
      setItemToDelete({
        type: 'template',
        id: target.id,
        title: target.title
      });
    }
  };

  const handleScanAndRecoverR2 = async () => {
    setIsRecoveringR2(true);
    setRecoveryNotice(null);
    try {
      const res = await fetch('/api/admin/templates/recover-r2', {
        method: 'POST',
        headers: getAdminHeaders()
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const text = await res.text();
        const errMsg = `R2 Scan failed (HTTP ${res.status}): ${text.slice(0, 120) || 'Non-JSON server response'}`;
        setRecoveryNotice(errMsg);
        showNotification(errMsg, 'error');
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.recoveredCount > 0) {
          const msg = `🎉 Found ${data.scanned} R2 assets: Restored ${data.recoveredCount} missing templates back to catalog!`;
          setRecoveryNotice(msg);
          showNotification(msg, 'success');
        } else {
          const msg = `✅ R2 Audit Clean: Scanned ${data.scanned} assets. All catalog templates are 100% durable in Firestore.`;
          setRecoveryNotice(msg);
          showNotification(msg, 'success');
        }
        await Promise.all([fetchAdminTemplates(), refreshTemplates()]);
      } else {
        const errMsg = `R2 Scan failed: ${data.error || 'Unknown error'}`;
        setRecoveryNotice(errMsg);
        showNotification(errMsg, 'error');
      }
    } catch (err: any) {
      const errMsg = `Failed to contact recovery service: ${err.message}`;
      setRecoveryNotice(errMsg);
      showNotification(errMsg, 'error');
    } finally {
      setIsRecoveringR2(false);
    }
  };

  // --- TEMPLATE & FACE SWAP DRAG-AND-DROP REORDERING HANDLERS ---
  const handleMoveTemplate = async (templateId: string, direction: 'up' | 'down') => {
    // When a category filter is active, move relative to visible templates in this category
    const visibleList = displayTemplates.filter((t) => listCategoryFilter === 'all' || t.category === listCategoryFilter);
    const visibleIndex = visibleList.findIndex((t) => t.id === templateId);
    if (visibleIndex === -1) return;
    const targetVisibleIndex = direction === 'up' ? visibleIndex - 1 : visibleIndex + 1;
    if (targetVisibleIndex < 0 || targetVisibleIndex >= visibleList.length) return;

    const targetTemplateId = visibleList[targetVisibleIndex].id;
    const fromIndex = displayTemplates.findIndex((t) => t.id === templateId);
    const toIndex = displayTemplates.findIndex((t) => t.id === targetTemplateId);
    if (fromIndex === -1 || toIndex === -1) return;

    const newTemplates = [...displayTemplates];
    const [moved] = newTemplates.splice(fromIndex, 1);
    newTemplates.splice(toIndex, 0, moved);

    setAdminTemplates(newTemplates);
    setIsReorderingTemplates(true);

    try {
      const res = await fetch('/api/admin/templates/reorder', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ orderedIds: newTemplates.map((t) => t.id) })
      });
      if (res.ok) {
        showNotification('Template order updated and saved!');
        if (refreshTemplates) await refreshTemplates();
      } else {
        const data = await res.json().catch(() => null);
        showNotification(data?.error || 'Failed to save template order', 'error');
        await fetchAdminTemplates();
      }
    } catch (err: any) {
      showNotification(err.message || 'Network error while reordering', 'error');
      await fetchAdminTemplates();
    } finally {
      setIsReorderingTemplates(false);
    }
  };

  const handleDropTemplate = async (targetTemplateId: string) => {
    if (!draggedTemplateId || draggedTemplateId === targetTemplateId) {
      setDraggedTemplateId(null);
      return;
    }

    const fromIndex = displayTemplates.findIndex((t) => t.id === draggedTemplateId);
    const toIndex = displayTemplates.findIndex((t) => t.id === targetTemplateId);
    if (fromIndex === -1 || toIndex === -1) {
      setDraggedTemplateId(null);
      return;
    }

    const newTemplates = [...displayTemplates];
    const [moved] = newTemplates.splice(fromIndex, 1);
    newTemplates.splice(toIndex, 0, moved);

    setAdminTemplates(newTemplates);
    setDraggedTemplateId(null);
    setIsReorderingTemplates(true);

    try {
      const res = await fetch('/api/admin/templates/reorder', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ orderedIds: newTemplates.map((t) => t.id) })
      });
      if (res.ok) {
        showNotification('Template order saved!');
        if (refreshTemplates) await refreshTemplates();
      } else {
        const data = await res.json().catch(() => null);
        showNotification(data?.error || 'Failed to save template order', 'error');
        await fetchAdminTemplates();
      }
    } catch (err: any) {
      showNotification(err.message || 'Network error while reordering', 'error');
      await fetchAdminTemplates();
    } finally {
      setIsReorderingTemplates(false);
    }
  };

  const handleMoveScene = async (sceneId: string, direction: 'up' | 'down') => {
    const sceneList = adminFaceSwapScenes.length > 0 ? adminFaceSwapScenes : faceSwapScenes;
    const currentIndex = sceneList.findIndex((s) => s.id === sceneId);
    if (currentIndex === -1) return;
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= sceneList.length) return;

    const newScenes = [...sceneList];
    const [moved] = newScenes.splice(currentIndex, 1);
    newScenes.splice(targetIndex, 0, moved);

    setAdminFaceSwapScenes(newScenes);
    setIsReorderingScenes(true);

    try {
      const res = await fetch('/api/admin/faceswap/scenes/reorder', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ orderedIds: newScenes.map((s) => s.id) })
      });
      if (res.ok) {
        showNotification('Face Swap scene order saved!');
        if (refreshFaceSwapScenes) await refreshFaceSwapScenes();
      } else {
        const data = await res.json().catch(() => null);
        showNotification(data?.error || 'Failed to save scene order', 'error');
        await fetchAdminFaceSwapScenes();
      }
    } catch (err: any) {
      showNotification(err.message || 'Network error while reordering', 'error');
      await fetchAdminFaceSwapScenes();
    } finally {
      setIsReorderingScenes(false);
    }
  };

  const handleDropScene = async (targetSceneId: string) => {
    if (!draggedSceneId || draggedSceneId === targetSceneId) {
      setDraggedSceneId(null);
      return;
    }

    const sceneList = adminFaceSwapScenes.length > 0 ? adminFaceSwapScenes : faceSwapScenes;
    const fromIndex = sceneList.findIndex((s) => s.id === draggedSceneId);
    const toIndex = sceneList.findIndex((s) => s.id === targetSceneId);
    if (fromIndex === -1 || toIndex === -1) {
      setDraggedSceneId(null);
      return;
    }

    const newScenes = [...sceneList];
    const [moved] = newScenes.splice(fromIndex, 1);
    newScenes.splice(toIndex, 0, moved);

    setAdminFaceSwapScenes(newScenes);
    setDraggedSceneId(null);
    setIsReorderingScenes(true);

    try {
      const res = await fetch('/api/admin/faceswap/scenes/reorder', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ orderedIds: newScenes.map((s) => s.id) })
      });
      if (res.ok) {
        showNotification('Face Swap scene order saved!');
        if (refreshFaceSwapScenes) await refreshFaceSwapScenes();
      } else {
        const data = await res.json().catch(() => null);
        showNotification(data?.error || 'Failed to save scene order', 'error');
        await fetchAdminFaceSwapScenes();
      }
    } catch (err: any) {
      showNotification(err.message || 'Network error while reordering', 'error');
      await fetchAdminFaceSwapScenes();
    } finally {
      setIsReorderingScenes(false);
    }
  };

  const handleToggleActive = async (tpl: Template) => {
    try {
      const currentActive = tpl.isActive !== false;
      const newStatus = !currentActive;
      await fetch(`/api/admin/templates/${tpl.id}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ isActive: newStatus })
      });
      showNotification(`Template ${newStatus ? 'activated' : 'deactivated'}`);
      await Promise.all([fetchAdminTemplates(), refreshTemplates()]);
    } catch (err: any) {
      showNotification(err.message, 'error');
    }
  };

  const handleToggleGenerationGate = async () => {
    setIsTogglingGate(true);
    try {
      const nextPaused = !generationGate.customerGenerationPaused;
      const res = await fetch('/api/admin/generation-gate', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          customerGenerationPaused: nextPaused,
          reason: nextPaused
            ? 'Paid customer generation is temporarily paused while template & delivery checks complete. No credits will be charged.'
            : ''
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        await refreshGenerationGate();
        showNotification(
          nextPaused
            ? 'Customer generation PAUSED cleanly. Admin 0-credit tests remain active.'
            : 'Customer generation RESUMED live for all READY templates!'
        );
      } else {
        showNotification(data?.error || 'Failed to update customer generation gate', 'error');
      }
    } catch (err: any) {
      showNotification(err?.message || 'Network error updating generation gate', 'error');
    } finally {
      setIsTogglingGate(false);
    }
  };

  const handleTestSlotFileSelect = (templateId: string, slotId: string, file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setTestSlotPayloads((prev) => ({
        ...prev,
        [templateId]: {
          ...(prev[templateId] || {}),
          [slotId]: {
            dataUrl,
            fileName: file.name,
            mimeType: file.type || 'image/png',
            sizeBytes: file.size || 0
          }
        }
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleRunTemplateVerifyTest = async (tpl: Template, mode: 'smoke' | 'real_slots' = 'smoke') => {
    if (testingTemplateId) return;
    const schemaSlots = resolveTemplateInputSlots(tpl);
    let bodyPayload: Record<string, any> = {};

    if (mode === 'real_slots') {
      const slotMap = testSlotPayloads[tpl.id] || {};
      const testInputs = schemaSlots
        .map((slot) => {
          const uploaded = slotMap[slot.slotId] || slotMap[slot.id];
          if (!uploaded?.dataUrl) return null;
          return {
            slotId: slot.slotId,
            role: slot.role,
            type: slot.type,
            mediaBase64: uploaded.dataUrl
          };
        })
        .filter(Boolean);

      const missingRequired = schemaSlots.filter(
        (s) => s.isRequired && !(slotMap[s.slotId]?.dataUrl || slotMap[s.id]?.dataUrl)
      );
      if (missingRequired.length > 0) {
        showNotification(
          `Upload real test input(s) for: ${missingRequired.map((s) => s.label).join(', ')}`,
          'error'
        );
        return;
      }
      bodyPayload = { testInputs };
    }

    setTestingTemplateId(tpl.id);
    setLastTemplateTestResult(null);
    try {
      const res = await fetch(`/api/admin/templates/${encodeURIComponent(tpl.id)}/verify-test`, {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify(bodyPayload)
      });
      const data = await res.json().catch(() => null);
      const passed = Boolean(res.ok && data?.success && (data?.verification?.passed ?? true));
      const mediaInfo = data?.verification || data?.deliverable;
      const nextReadiness = data?.readinessStatus || data?.status || (passed ? 'TEST_REQUIRED' : 'FAILED');
      const nextLastResult = data?.lastTestResult || data?.verification?.lastTestResult;
      const inputMode = data?.verificationInputMode || data?.verification?.verificationInputMode;
      const awaitingVisual = Boolean(
        data?.requiresVisualAcceptance || nextLastResult === 'AWAITING_VISUAL_ACCEPTANCE'
      );

      setLastTemplateTestResult({
        templateId: tpl.id,
        title: tpl.title,
        readinessStatus: nextReadiness,
        lastTestResult: nextLastResult,
        verificationInputMode: inputMode,
        requiresVisualAcceptance: awaitingVisual,
        passed,
        message:
          data?.message ||
          data?.error ||
          (passed
            ? 'Test executed and storage deliverable verified.'
            : 'Verification test failed.'),
        signedUrl: mediaInfo?.signedUrl,
        sizeBytes: mediaInfo?.sizeBytes,
        mimeType: mediaInfo?.mimeType,
        diagnostics: data?.diagnostics
      });

      if (!passed) {
        showNotification(`❌ "${tpl.title}" test failed: ${data?.error || 'Check diagnostics'}`, 'error');
      } else if (nextReadiness === 'READY') {
        showNotification(`✅ "${tpl.title}" verified & promoted to READY!`, 'success');
      } else if (awaitingVisual) {
        showNotification(`👁️ "${tpl.title}" real test ran — inspect output & Approve Visual Quality for READY.`, 'success');
      } else {
        showNotification(`🧪 "${tpl.title}" smoke check passed (upload real test input for READY).`, 'success');
      }

      await Promise.all([fetchAdminTemplates(true), refreshTemplates()]);
    } catch (err: any) {
      setLastTemplateTestResult({
        templateId: tpl.id,
        title: tpl.title,
        readinessStatus: 'FAILED',
        passed: false,
        message: err?.message || 'Network error during admin test'
      });
      showNotification(err?.message || 'Test request failed', 'error');
    } finally {
      setTestingTemplateId(null);
    }
  };

  const handleVisualAcceptanceDecision = async (templateId: string, title: string, decision: 'approve' | 'reject') => {
    if (isApprovingVisual) return;
    setIsApprovingVisual(true);
    try {
      const res = await fetch(`/api/admin/templates/${encodeURIComponent(templateId)}/visual-acceptance`, {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ decision })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const approved = decision === 'approve';
        setLastTemplateTestResult((prev) =>
          prev && prev.templateId === templateId
            ? {
                ...prev,
                readinessStatus: data.readinessStatus || (approved ? 'READY' : 'TEST_REQUIRED'),
                lastTestResult: approved ? 'PASSED' : 'FAILED',
                requiresVisualAcceptance: false,
                passed: approved,
                message: approved
                  ? 'Visual quality approved by Admin — template is now READY.'
                  : 'Visual quality rejected — update recipe/assets and re-test.'
              }
            : prev
        );
        showNotification(
          approved
            ? `✅ "${title}" visually approved and promoted to READY!`
            : `⚠️ "${title}" rejected — status reset to TEST REQUIRED.`,
          approved ? 'success' : 'error'
        );
        await Promise.all([fetchAdminTemplates(true), refreshTemplates()]);
      } else {
        showNotification(data?.error || 'Visual acceptance request failed', 'error');
      }
    } catch (err: any) {
      showNotification(err?.message || 'Network error saving visual review', 'error');
    } finally {
      setIsApprovingVisual(false);
    }
  };

  const handleSceneTestFaceSelect = (sceneId: string, file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        setSceneTestFacePayload((prev) => ({
          ...prev,
          [sceneId]: { dataUrl, fileName: file.name }
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRunFaceSwapSceneTest = async (scene: FaceSwapScene) => {
    if (testingSceneId) return;
    setTestingSceneId(scene.id);
    const customFace = sceneTestFacePayload[scene.id]?.dataUrl;
    try {
      const res = await fetch(`/api/admin/faceswap/scenes/${encodeURIComponent(scene.id)}/verify-test`, {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          durationSeconds: 4,
          ...(customFace ? { faceImageBase64: customFace } : {})
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setSceneTestResults((prev) => ({
          ...prev,
          [scene.id]: {
            status: 'failed',
            message: data?.error || 'Admin 480p 4s test blocked or failed.',
            preflight: data?.preflight
          }
        }));
        showNotification(data?.error || `Scene "${scene.title}" test failed`, 'error');
        return;
      }

      const genId = data.generationId || data.generation?.id;
      const preflight = data.preflight;

      if (data.deliverable?.signedUrl || data.generation?.status === 'completed') {
        let signedUrl = data.deliverable?.signedUrl || '';
        if (!signedUrl && data.generation?.resultMediaUrl?.startsWith('/api/media/')) {
          const sRes = await fetch(`${data.generation.resultMediaUrl}/signed-url`, {
            headers: getAdminHeaders()
          }).then((r) => r.json()).catch(() => null);
          signedUrl = sRes?.url || '';
        }
        setSceneTestResults((prev) => ({
          ...prev,
          [scene.id]: {
            status: 'completed',
            message: `Verified ${scene.resolution || '480p'} MP4 completed (est. $${preflight?.estimatedCostUsd?.toFixed(4) ?? '0.0000'}).`,
            generationId: genId,
            signedVideoUrl: signedUrl || undefined,
            preflight
          }
        }));
        showNotification(`Scene "${scene.title}" 480p 4s test passed!`, 'success');
        await Promise.all([fetchAdminFaceSwapScenes(true), refreshFaceSwapScenes?.()]);
        return;
      }

      // Queued async on Higgsfield -> poll status cleanly up to ~90s
      setSceneTestResults((prev) => ({
        ...prev,
        [scene.id]: {
          status: 'processing',
          message: data.message || `Queued on Higgsfield (${genId}). Polling status...`,
          generationId: genId,
          preflight
        }
      }));
      showNotification(`Scene "${scene.title}" queued on Higgsfield — polling status...`, 'success');

      for (let attempt = 0; attempt < 18; attempt++) {
        await new Promise((r) => setTimeout(r, 5000));
        const stRes = await fetch(`/api/generations/${encodeURIComponent(genId)}/status`, {
          headers: getAdminHeaders()
        });
        const stData = await stRes.json().catch(() => null);
        const stGen = stData?.generation;
        if (stGen?.status === 'completed') {
          let signedUrl = '';
          if (stGen.resultMediaUrl?.startsWith('/api/media/')) {
            const sRes = await fetch(`${stGen.resultMediaUrl}/signed-url`, {
              headers: getAdminHeaders()
            }).then((r) => r.json()).catch(() => null);
            signedUrl = sRes?.url || '';
          }
          setSceneTestResults((prev) => ({
            ...prev,
            [scene.id]: {
              status: 'completed',
              message: `Completed ${stGen.resolution || scene.resolution || '480p'} MP4 (${stGen.actualOutputDurationSeconds ?? 4}s output · est. $${preflight?.estimatedCostUsd?.toFixed(4) ?? '0.0000'}).`,
              generationId: genId,
              signedVideoUrl: signedUrl || undefined,
              preflight
            }
          }));
          showNotification(`Scene "${scene.title}" video test completed!`, 'success');
          await Promise.all([fetchAdminFaceSwapScenes(true), refreshFaceSwapScenes?.()]);
          return;
        }
        if (stGen?.status === 'failed') {
          setSceneTestResults((prev) => ({
            ...prev,
            [scene.id]: {
              status: 'failed',
              message: stGen.error || 'Higgsfield generation failed.',
              generationId: genId,
              preflight
            }
          }));
          showNotification(stGen.error || `Scene "${scene.title}" test failed`, 'error');
          return;
        }
      }
    } catch (err: any) {
      setSceneTestResults((prev) => ({
        ...prev,
        [scene.id]: {
          status: 'failed',
          message: err?.message || 'Network error starting FaceSwap test'
        }
      }));
      showNotification(err?.message || 'Scene test failed', 'error');
    } finally {
      setTestingSceneId(null);
    }
  };

  const handleReconcileHistoricalRuns = async (dryRun: boolean) => {
    if (isReconcilingRuns) return;
    if (!dryRun && !dryRunReport) {
      showNotification('Run DRY-RUN check ("Check Past Runs") first and review all affected generations before applying.', 'error');
      return;
    }
    setIsReconcilingRuns(true);
    try {
      const res = await fetch('/api/admin/reconcile-generations', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ dryRun, ...(dryRun ? {} : { confirmApply: true }) })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const s = data;
        if (dryRun) {
          setDryRunReport(s);
        } else {
          setDryRunReport(null);
        }
        setRecoveryNotice(
          `${dryRun ? '[DRY-RUN Preview]' : '[Reconciled]'} Scanned ${s.scanned} generation(s): ${s.restoredValid} valid output(s) verified/restored, ${s.refundedMissing} missing output(s) ${dryRun ? 'eligible for refund' : 'refunded once'}, ${s.skippedAlreadyRefunded} already settled.`
        );
        showNotification(
          dryRun
            ? `Dry-run scan complete (${s.scanned} checked). Review table below before applying.`
            : `Reconciliation complete: ${s.restoredValid} restored, ${s.refundedMissing} refunded.`
        );
      } else {
        showNotification(data?.error || 'Reconciliation failed', 'error');
      }
    } catch (err: any) {
      showNotification(err?.message || 'Network error running reconciliation', 'error');
    } finally {
      setIsReconcilingRuns(false);
    }
  };

  // --- BULK PHOTO TEMPLATE HANDLERS ---
  const handleBulkCategoryChange = (cat: string) => {
    setBulkCategory(cat);
    const effectivePrompt = categoryPromptsMap[cat] || DEFAULT_CATEGORY_PROMPTS[cat] || DEFAULT_CATEGORY_PROMPTS['Trending'];
    setBulkMasterPrompt(effectivePrompt);

    if (cat === 'Devotional') setBulkTags('Devotional, Bhakti, AI Photo, Spiritual');
    else if (cat === 'Trending') setBulkTags('Trending, Viral, AI Photo, Portrait');
    else if (cat === 'Royal Swag') setBulkTags('Royal, Swag, Maharaja, AI Photo');
    else if (cat === 'Couple') setBulkTags('Couple, Romance, Photoshoot, AI Photo');
    else if (cat === 'Retro 80s') setBulkTags('Retro, 80s, Vintage, Bollywood, AI Photo');
    else setBulkTags(`${cat}, AI Photo, Style Reference`);
  };

  const handleSaveCategoryPrompt = async () => {
    const effectiveCat = (bulkCategory === 'Custom' ? bulkCategoryCustom.trim() : bulkCategory) || 'Devotional';
    if (!effectiveCat) {
      showNotification('Please specify a category', 'error');
      return;
    }
    if (!bulkMasterPrompt.trim()) {
      showNotification('Prompt cannot be empty', 'error');
      return;
    }
    try {
      const res = await fetch('/api/admin/categories/prompts', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ category: effectiveCat, prompt: bulkMasterPrompt })
      });
      if (res.ok) {
        setCategoryPromptsMap((prev) => ({ ...prev, [effectiveCat]: bulkMasterPrompt.trim() }));
        showNotification(`Shared Front Message saved for category "${effectiveCat}"!`);
      } else {
        showNotification('Failed to update category prompt', 'error');
      }
    } catch (err: any) {
      showNotification(err.message || 'Failed to update category prompt', 'error');
    }
  };

  const detectClosestAspectRatio = (file: File): Promise<'9:16' | '4:5' | '1:1' | '16:9'> => {
    return new Promise((resolve) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 9;
        const h = img.naturalHeight || 16;
        URL.revokeObjectURL(objUrl);
        const ratio = w / Math.max(1, h);
        const candidates: Array<{ label: '9:16' | '4:5' | '1:1' | '16:9'; val: number }> = [
          { label: '9:16', val: 9 / 16 },
          { label: '4:5', val: 4 / 5 },
          { label: '1:1', val: 1 },
          { label: '16:9', val: 16 / 9 }
        ];
        let best = candidates[0];
        for (const c of candidates) {
          if (Math.abs(c.val - ratio) < Math.abs(best.val - ratio)) best = c;
        }
        resolve(best.label);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(bulkAspectRatio);
      };
      img.src = objUrl;
    });
  };

  const handleBulkFilesSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const videoFiles = files.filter((f) => f.type.startsWith('video/'));
    if (videoFiles.length > 0) {
      showNotification('Bulk upload is Photo-only. Video files were skipped.', 'error');
    }

    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;

    const newItems: BulkTemplateItem[] = await Promise.all(
      imageFiles.map(async (f, idx) => {
        const cleanName = f.name
          .replace(/\.[^/.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const formattedTitle = cleanName
          ? cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
          : `${bulkCategory} Style ${bulkItems.length + idx + 1}`;
        const detectedRatio = await detectClosestAspectRatio(f);
        const stableKey = `bulk_${f.name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 32)}_${f.size}_${f.lastModified}`;

        return {
          id: `bulk_${Date.now()}_${Math.random().toString(36).substr(2, 6)}_${idx}`,
          file: f,
          previewUrl: URL.createObjectURL(f),
          title: formattedTitle,
          aspectRatio: detectedRatio,
          idempotencyKey: stableKey,
          status: 'pending' as const
        };
      })
    );

    setBulkItems((prev) => [...prev, ...newItems]);
    setBulkSummary(null);
  };

  const handleUpdateBulkTitle = (id: string, newTitle: string) => {
    setBulkItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title: newTitle } : item))
    );
  };

  const handleRemoveBulkItem = (id: string) => {
    setBulkItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearBulkItems = () => {
    setBulkItems([]);
    setBulkSummary(null);
  };

  const handleExecuteBulkUpload = async () => {
    const pendingItems = bulkItems.filter((i) => i.status !== 'success');
    if (pendingItems.length === 0) {
      showNotification('No pending templates to upload', 'error');
      return;
    }

    if (bulkCategory === 'Custom' && !bulkCategoryCustom.trim()) {
      showNotification('Custom category name is required when Custom is selected.', 'error');
      return;
    }

    const effectiveCat = (bulkCategory === 'Custom' ? bulkCategoryCustom.trim() : bulkCategory) || 'Devotional';
    if (!effectiveCat) {
      showNotification('Please specify a category', 'error');
      return;
    }

    setIsBulkUploading(true);
    let successCount = bulkItems.filter((i) => i.status === 'success').length;
    let failCount = 0;
    const totalCount = bulkItems.length;

    setBulkProgress({
      current: successCount,
      total: totalCount,
      successCount,
      failCount: 0
    });

    const headers = getAdminHeaders();

    // 1. Preserve shared category Front Message centrally when supplied (never blocks WaveSpeed Face Swap if empty)
    if (bulkMasterPrompt.trim()) {
      try {
        const promptRes = await fetch('/api/admin/categories/prompts', {
          method: 'PUT',
          headers,
          body: JSON.stringify({ category: effectiveCat, prompt: bulkMasterPrompt })
        });
        if (promptRes.ok) {
          setCategoryPromptsMap((prev) => ({ ...prev, [effectiveCat]: bulkMasterPrompt.trim() }));
        }
      } catch {
        // Non-blocking for WaveSpeed Image Face Swap (no prompt parameter sent)
      }
    }

    // 2. Process each photo item through shared /api/admin/templates/bulk (PHOTO-ONLY, WaveSpeed PHOTO_FACE_SWAP, idempotent)
    for (let i = 0; i < bulkItems.length; i++) {
      const item = bulkItems[i];
      if (item.status === 'success') continue;

      setBulkItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: 'uploading', error: undefined } : it))
      );

      try {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(item.file);
        });

        const upRes = await fetch('/api/admin/upload-media', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            mediaBase64: base64Data,
            filename: `tpl_${effectiveCat.toLowerCase().replace(/[^a-z0-9]/g, '_')}`
          })
        });

        const upData = await upRes.json().catch(() => null);
        if (!upRes.ok || !upData?.url) {
          throw new Error(upData?.error || `Upload media failed (HTTP ${upRes.status})`);
        }
        const persistentUrl = upData.url;
        const itemRatio = item.aspectRatio || bulkAspectRatio;
        const itemIdemKey = item.idempotencyKey || `${effectiveCat}_${item.id}`;

        const bulkRes = await fetch('/api/admin/templates/bulk', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            category: effectiveCat,
            prompt: bulkMasterPrompt.trim(),
            aspectRatio: itemRatio,
            tags: bulkTags.split(',').map((t) => t.trim()).filter(Boolean),
            providerCostUsd: Number(bulkCostUsd) || 0.01,
            isFeatured: bulkIsFeatured,
            isActive: bulkIsActive,
            showInAvatarGallery: bulkShowInAvatarGallery,
            templates: [
              {
                title: item.title.trim() || `${effectiveCat} Style ${i + 1}`,
                description: `${effectiveCat} AI Photo Face Swap Template`,
                type: 'photo',
                aspectRatio: itemRatio,
                idempotencyKey: itemIdemKey,
                referenceImageUrl: persistentUrl,
                coverUrl: persistentUrl,
                mediaUrl: persistentUrl
              }
            ]
          })
        });

        const bulkData = await bulkRes.json().catch(() => null);
        const createdTpl = bulkData?.templates?.[0];
        if (!bulkRes.ok || !createdTpl) {
          const itemErr = bulkData?.errors?.[0]?.error || bulkData?.error || `Failed to create template (HTTP ${bulkRes.status})`;
          throw new Error(itemErr);
        }

        successCount++;
        setBulkItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? { ...it, status: 'success', createdTemplateId: createdTpl.id }
              : it
          )
        );
      } catch (err: any) {
        failCount++;
        setBulkItems((prev) =>
          prev.map((it) =>
            it.id === item.id ? { ...it, status: 'failed', error: err.message || 'Failed' } : it
          )
        );
      }

      setBulkProgress({
        current: successCount + failCount,
        total: totalCount,
        successCount,
        failCount
      });
    }

    setIsBulkUploading(false);
    setBulkSummary({
      completed: true,
      total: totalCount,
      successCount,
      failCount
    });

    await Promise.all([fetchAdminTemplates(), refreshTemplates()]);
    if (failCount === 0) {
      showNotification(
        bulkIsActive
          ? `All ${successCount} photo templates published live to ${effectiveCat}!`
          : `All ${successCount} photo templates saved as Draft/Paused in ${effectiveCat}!`
      );
    } else {
      showNotification(
        `${successCount} published, ${failCount} failed. You can retry failed items.`,
        'error'
      );
    }
  };

  // --- BANNER HANDLERS ---
  const handleBannerFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setBannerMediaPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bannerTitle.trim()) {
      showNotification('Banner title is required', 'error');
      return;
    }
    if (!editingBannerId && !bannerMediaPreview) {
      showNotification('Please upload an image or video for the banner', 'error');
      return;
    }
    if (bannerType === 'LINKED_TEMPLATE') {
      const cleanTargetId = bannerTargetId.trim();
      const targetTpl = displayTemplates.find(
        (t) => t.id === cleanTargetId && t.isActive !== false && (t as any).status !== 'draft'
      );
      if (!cleanTargetId || !targetTpl) {
        showNotification('Please select an active, published template for this Linked Banner.', 'error');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      // 1. Upload media if new base64
      let mediaUrl = bannerMediaPreview;
      if (bannerMediaPreview && bannerMediaPreview.startsWith('data:')) {
        const uploadRes = await fetch('/api/admin/upload-media', {
          method: 'POST',
          headers: getAdminHeaders(),
          body: JSON.stringify({ mediaBase64: bannerMediaPreview, filename: 'banner' })
        });
        const uploadData = await uploadRes.json().catch(() => null);
        if (!uploadRes.ok || !uploadData?.url) {
          const errMsg = uploadData?.error || (uploadRes.status === 403 ? 'Admin authorization failed. Account is not an authorized administrator.' : `Media upload failed (HTTP ${uploadRes.status})`);
          if (uploadRes.status === 403) {
            setIsAdminVerified(false);
          }
          throw new Error(errMsg);
        }
        mediaUrl = uploadData.url;
      }

      const normalizedDuration = normalizeBannerDurationSeconds(bannerDurationSeconds);
      let updatedList = [...banners];
      if (editingBannerId) {
        updatedList = updatedList.map((b) =>
          b.id === editingBannerId
            ? {
                ...b,
                title: bannerTitle.trim(),
                subtitle: bannerSubtitle.trim(),
                badge: bannerBadge.trim(),
                category: bannerCategory,
                targetTemplateId: bannerType === 'LINKED_TEMPLATE' ? (bannerTargetId.trim() || b.targetTemplateId || '') : '',
                linkedTemplateId: bannerType === 'LINKED_TEMPLATE' ? (bannerTargetId.trim() || b.linkedTemplateId || '') : undefined,
                type: bannerType,
                image: mediaUrl || b.image,
                coverMedia: mediaUrl || b.coverMedia,
                isActive: bannerIsActive,
                displayDurationSeconds: normalizedDuration,
                crop: {
                  aspectRatio: '1:1',
                  positionX: bannerCropX,
                  positionY: bannerCropY,
                  zoom: bannerCropZoom
                }
              }
            : b
        );
      } else {
        const newBanner: HomeBannerItem = {
          id: `banner_${Date.now()}`,
          title: bannerTitle.trim(),
          subtitle: bannerSubtitle.trim(),
          badge: bannerBadge.trim(),
          category: bannerCategory,
          targetTemplateId: bannerType === 'LINKED_TEMPLATE' ? bannerTargetId.trim() : '',
          linkedTemplateId: bannerType === 'LINKED_TEMPLATE' ? bannerTargetId.trim() : undefined,
          type: bannerType,
          image: mediaUrl,
          coverMedia: mediaUrl,
          mediaType: mediaUrl.endsWith('.mp4') ? 'video' : 'image',
          likesCount: '1.2K',
          commentsCount: '120',
          sharesCount: '300',
          isActive: bannerIsActive,
          displayDurationSeconds: normalizedDuration,
          crop: {
            aspectRatio: '1:1',
            positionX: bannerCropX,
            positionY: bannerCropY,
            zoom: bannerCropZoom
          }
        };
        updatedList.unshift(newBanner);
      }

      const res = await fetch('/api/admin/banners', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ banners: updatedList })
      });

      if (res.ok) {
        setBanners(updatedList);
        showNotification('Home Banners published live!');
        setSubTab('list');
        setBannerTitle('');
        setBannerMediaPreview('');
        setBannerDurationSeconds(DEFAULT_BANNER_DURATION_SECONDS);
        setEditingBannerId(null);
      } else {
        const errData = await res.json().catch(() => null);
        const errMsg = errData?.error || (res.status === 403 ? 'Admin authorization failed. Account is not an authorized administrator.' : `Failed to update banners (HTTP ${res.status})`);
        if (res.status === 403) {
          setIsAdminVerified(false);
        }
        showNotification(errMsg, 'error');
      }
    } catch (err: any) {
      showNotification(err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteBanner = (id: string) => {
    const b = banners.find((item) => item.id === id);
    setItemToDelete({
      type: 'banner',
      id,
      title: b?.title || 'Hero Banner'
    });
  };

  const handleMoveBanner = async (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= banners.length) return;
    const updated = [...banners];
    const temp = updated[index];
    updated[index] = updated[targetIdx];
    updated[targetIdx] = temp;
    setBanners(updated);

    await fetch('/api/admin/banners', {
      method: 'PUT',
      headers: getAdminHeaders(),
      body: JSON.stringify({ banners: updated })
    });
  };

  const handleStartEditBanner = (b: HomeBannerItem) => {
    setEditingBannerId(b.id);
    setBannerTitle(b.title || '');
    setBannerSubtitle(b.subtitle || '');
    setBannerBadge(b.badge || 'VIRAL NOW');
    setBannerCategory(b.category || 'Trending');
    const resolvedTargetId = b.targetTemplateId || b.linkedTemplateId || '';
    setBannerTargetId(resolvedTargetId);
    setBannerMediaPreview(b.coverMedia || b.image || '');
    setBannerIsActive(b.isActive !== false);
    setBannerType(b.type || (b.linkedTemplateId || b.targetTemplateId ? 'LINKED_TEMPLATE' : 'SHOWCASE_ONLY'));
    const linkedTpl = resolvedTargetId ? displayTemplates.find((t) => t.id === resolvedTargetId) : undefined;
    setBannerTemplateFilter(linkedTpl ? (isVideoTemplateItem(linkedTpl) ? 'video' : 'photo') : 'video');
    setBannerCropX(b.crop?.positionX || 0);
    setBannerCropY(b.crop?.positionY || 0);
    setBannerCropZoom(b.crop?.zoom || 1);
    setBannerDurationSeconds(normalizeBannerDurationSeconds(b.displayDurationSeconds));
    setSubTab('add');
  };

  const handleToggleBannerActive = async (b: HomeBannerItem) => {
    const nextStatus = b.isActive === false;
    const updatedList = banners.map((item) =>
      item.id === b.id ? { ...item, isActive: nextStatus } : item
    );
    try {
      const res = await fetch('/api/admin/banners', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ banners: updatedList })
      });
      if (res.ok) {
        setBanners(updatedList);
        showNotification(`बैनर ${nextStatus ? 'Active (सक्रिय)' : 'Disabled (निष्क्रिय)'} कर दिया गया`);
      } else {
        showNotification('बैनर स्थिति बदलने में विफल', 'error');
      }
    } catch (err: any) {
      showNotification(err.message, 'error');
    }
  };

  // --- DEMO VIDEO HANDLERS ---
  const handleDemoVideoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDemoVideoFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      setDemoVideoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDemoVideo = async () => {
    if (!demoVideoPreview && !currentDemoVideoUrl) {
      showNotification('Please select a video from phone gallery or enter URL', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      let finalVideoUrl = demoVideoPreview.startsWith('http') ? demoVideoPreview : currentDemoVideoUrl;

      if (demoVideoPreview.startsWith('data:')) {
        const uploadRes = await fetch('/api/admin/upload-media', {
          method: 'POST',
          headers: getAdminHeaders(),
          body: JSON.stringify({ mediaBase64: demoVideoPreview, filename: 'demo_faceswap' })
        });

        const uploadData = await uploadRes.json().catch(() => null);
        if (!uploadRes.ok || !uploadData?.url) {
          const errMsg = uploadData?.error || (uploadRes.status === 403 ? 'Admin authorization failed. Account is not an authorized administrator.' : `Upload failed with HTTP ${uploadRes.status}`);
          if (uploadRes.status === 403) {
            setIsAdminVerified(false);
          }
          throw new Error(errMsg);
        }
        finalVideoUrl = uploadData.url;
      }

      const res = await fetch('/api/admin/faceswap/config', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ demoVideoUrl: finalVideoUrl })
      });

      const resData = await res.json().catch(() => null);
      if (res.ok && resData?.success) {
        setCurrentDemoVideoUrl(finalVideoUrl);
        setDemoVideoPreview('');
        showNotification('Face Swap Demo Video updated! Home is immediately live with this video.');
      } else {
        const errMsg = resData?.error || (res.status === 403 ? 'Admin authorization failed. Account is not an authorized administrator.' : `Failed to update demo video (HTTP ${res.status})`);
        if (res.status === 403) {
          setIsAdminVerified(false);
        }
        throw new Error(errMsg);
      }
    } catch (err: any) {
      console.error('[Demo Save Error]:', err);
      showNotification(err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // --- ADMIN MULTI-PLACEMENT TUTORIAL VIDEO & BILINGUAL GUIDE HANDLERS (strict Cloudflare R2, 25MB limit) ---
  const handleTutorialVideoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setTutorialError(null);
    const lowerName = file.name.toLowerCase();
    const validType =
      file.type.startsWith('video/') ||
      lowerName.endsWith('.mp4') ||
      lowerName.endsWith('.mov') ||
      lowerName.endsWith('.webm');
    if (!validType) {
      setTutorialError('Please select a valid video file (MP4, MOV, or WEBM).');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setTutorialError('Tutorial video exceeds the 25MB upload limit.');
      return;
    }

    setIsUploadingTutorial(true);
    try {
      const token = getStoredSessionToken() || '';
      const uploadHeaders: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Require-R2': 'true'
      };
      if (token) uploadHeaders['Authorization'] = `Bearer ${token}`;

      const uploadUrl = `/api/admin/upload-media?requireR2=true&purpose=tutorial&allowWebmNormalize=true&filename=${encodeURIComponent(
        `tutorial_${activeTutorialPlacement}`
      )}&mimeType=${encodeURIComponent(file.type || 'video/mp4')}`;

      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: uploadHeaders,
        body: file
      });
      const uploadContentType = res.headers.get('content-type') || '';
      const uploadRawText = await res.text();
      let data: any = null;
      try {
        data = uploadRawText ? JSON.parse(uploadRawText) : null;
      } catch {
        data = null;
      }
      if (!uploadContentType.includes('application/json') || !data) {
        throw new Error(
          `Upload endpoint returned non-JSON response (${uploadContentType || 'unknown'}, HTTP ${res.status}). Check server route / proxy.`
        );
      }
      if (!res.ok || !data?.url) {
        const msg =
          data?.error ||
          (res.status === 503
            ? 'Cloudflare R2 storage unavailable. Tutorial video upload requires Cloudflare R2.'
            : `Upload failed with HTTP ${res.status}`);
        throw new Error(msg);
      }

      setTutorialVideoUrl(data.url);
      setTutorialSizeBytes(data.sizeBytes || file.size);
      setTutorialIdempotencyKey(`tut_idem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
      if (!tutorialTitle.trim()) {
        setTutorialTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Tutorial Walkthrough');
      }
      setTutorialR2Configured(true);
      showNotification('Video uploaded to Cloudflare R2! Click "Add Video Clip" to attach it to this placement.');
    } catch (err: any) {
      const msg = err?.message || 'Cloudflare R2 tutorial upload failed.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsUploadingTutorial(false);
    }
  };

  const handleAddTutorialVideo = async () => {
    setTutorialError(null);
    if (!tutorialVideoUrl.trim()) {
      setTutorialError('Please upload a tutorial video (<=25MB MP4/MOV/WEBM) to Cloudflare R2 first.');
      return;
    }
    const cleanTitle = tutorialTitle.trim() || 'Tutorial Walkthrough';
    const idemKey = tutorialIdempotencyKey || `tut_idem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    if (!tutorialIdempotencyKey) setTutorialIdempotencyKey(idemKey);

    setIsSavingTutorial(true);
    try {
      const existingCount = (tutorialsMap?.[activeTutorialPlacement] || []).length;
      const res = await fetch('/api/admin/tutorials', {
        method: 'POST',
        headers: {
          ...getAdminHeaders(),
          'X-Idempotency-Key': idemKey
        },
        body: JSON.stringify({
          placement: activeTutorialPlacement,
          title: cleanTitle,
          description: tutorialDescription.trim() || undefined,
          videoUrl: tutorialVideoUrl.trim(),
          isPublished: tutorialIsPublished,
          sizeBytes: tutorialSizeBytes,
          order: existingCount,
          idempotencyKey: idemKey
        })
      });
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }
      if (!contentType.includes('application/json') || !data) {
        throw new Error(
          `Tutorial save endpoint returned non-JSON response (${contentType || 'unknown'}, HTTP ${res.status}). Check server deployment / SPA proxy.`
        );
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to save tutorial clip (HTTP ${res.status})`);
      }
      if (data.tutorials) setTutorialsMap(data.tutorials);
      setTutorialVideoUrl('');
      setTutorialTitle('');
      setTutorialDescription('');
      setTutorialSizeBytes(undefined);
      setTutorialIdempotencyKey('');
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
      if (data.optimizationWarning) {
        setTutorialError(data.optimizationWarning);
        showNotification(data.optimizationWarning, 'error');
      } else {
        showNotification(`Tutorial clip added & optimized for "${activeTutorialPlacement}"!`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to add tutorial clip.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsSavingTutorial(false);
    }
  };

  const handleToggleTutorialPublish = async (item: TutorialVideoItem) => {
    setTutorialError(null);
    setIsSavingTutorial(true);
    try {
      const res = await fetch(`/api/admin/tutorials/${encodeURIComponent(item.placement)}/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ isPublished: !item.isPublished })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to update tutorial clip (HTTP ${res.status})`);
      }
      if (data.tutorials) setTutorialsMap(data.tutorials);
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
      showNotification(!item.isPublished ? 'Tutorial clip published live!' : 'Tutorial clip set to draft.');
    } catch (err: any) {
      const msg = err?.message || 'Failed to toggle publish status.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsSavingTutorial(false);
    }
  };

  const handleMoveTutorialOrder = async (item: TutorialVideoItem, delta: -1 | 1) => {
    const list = [...(tutorialsMap?.[item.placement] || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const idx = list.findIndex((t) => t.id === item.id);
    const swapIdx = idx + delta;
    if (idx === -1 || swapIdx < 0 || swapIdx >= list.length) return;
    setIsSavingTutorial(true);
    try {
      const neighbor = list[swapIdx];
      await fetch(`/api/admin/tutorials/${encodeURIComponent(item.placement)}/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ order: swapIdx })
      });
      const res2 = await fetch(`/api/admin/tutorials/${encodeURIComponent(neighbor.placement)}/${encodeURIComponent(neighbor.id)}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ order: idx })
      });
      const data2 = await res2.json().catch(() => null);
      if (data2?.tutorials) setTutorialsMap(data2.tutorials);
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
    } catch (err: any) {
      showNotification(err?.message || 'Reorder failed', 'error');
    } finally {
      setIsSavingTutorial(false);
    }
  };

  const handleDeleteTutorialItem = async (item: TutorialVideoItem) => {
    setTutorialError(null);
    setIsSavingTutorial(true);
    try {
      const res = await fetch(`/api/admin/tutorials/${encodeURIComponent(item.placement)}/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: getAdminHeaders()
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to delete tutorial clip (HTTP ${res.status})`);
      }
      if (data.tutorials) setTutorialsMap(data.tutorials);
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
      showNotification('Tutorial clip deleted.');
    } catch (err: any) {
      const msg = err?.message || 'Failed to delete tutorial clip.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsSavingTutorial(false);
    }
  };

  const handleOptimizeTutorialItem = async (item: TutorialVideoItem) => {
    setTutorialError(null);
    setIsSavingTutorial(true);
    try {
      const res = await fetch(
        `/api/admin/tutorials/${encodeURIComponent(item.placement)}/${encodeURIComponent(item.id)}/optimize`,
        {
          method: 'POST',
          headers: getAdminHeaders()
        }
      );
      const data = await res.json().catch(() => null);
      if (data?.tutorials) setTutorialsMap(data.tutorials);
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
      if (!res.ok || !data?.success) {
        const msg = data?.optimizationWarning || data?.error || `Optimization failed (HTTP ${res.status})`;
        setTutorialError(msg);
        showNotification(msg, 'error');
        return;
      }
      showNotification('Tutorial video optimized (Poster, 480p, 720p & HLS ready)!');
    } catch (err: any) {
      const msg = err?.message || 'Failed to optimize tutorial clip.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsSavingTutorial(false);
    }
  };

  const handleSaveTutorialGuide = async () => {
    setTutorialError(null);
    setIsSavingGuide(true);
    try {
      const res = await fetch(`/api/admin/tutorials/${encodeURIComponent(activeTutorialPlacement)}/guide`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          titleHi: guideTitleHi.trim(),
          titleEn: guideTitleEn.trim(),
          guideTextHi: guideTextHi.trim(),
          guideTextEn: guideTextEn.trim()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to save guide text (HTTP ${res.status})`);
      }
      if (data.guides) setGuidesMap(data.guides);
      await Promise.all([refreshTutorials?.(), refreshFaceSwapConfig?.()]);
      showNotification(`Bilingual Hindi/English guide saved for "${activeTutorialPlacement}"!`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to save bilingual guide.';
      setTutorialError(msg);
      showNotification(msg, 'error');
    } finally {
      setIsSavingGuide(false);
    }
  };

  // ==========================================
  // FACE SWAP SCENES ADMIN HANDLERS
  // ==========================================
  const fetchAdminFaceSwapScenes = async (refresh: boolean = false) => {
    try {
      const url = refresh ? '/api/admin/faceswap/scenes?refresh=true' : '/api/admin/faceswap/scenes';
      const [res, catRes] = await Promise.all([
        fetch(url, { headers: getAdminHeaders() }),
        fetch('/api/admin/faceswap/categories', { headers: getAdminHeaders() }).catch(() => null)
      ]);
      if (catRes && catRes.ok) {
        const catData = await catRes.json().catch(() => null);
        if (catData?.categories && Array.isArray(catData.categories)) {
          setFaceSwapCategoryOptions(catData.categories);
        }
      }
      if (res.ok) {
        const data = await res.json();
        if (data.scenes && Array.isArray(data.scenes)) {
          setAdminFaceSwapScenes(data.scenes);
          return;
        }
      }
    } catch (err) {
      console.warn('[Admin] Could not fetch admin scenes:', err);
    }
    setAdminFaceSwapScenes(faceSwapScenes);
  };

  const handleCreateFaceSwapCategory = async () => {
    const cleaned = newFaceSwapCategoryName.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2 || cleaned.length > 48) {
      showNotification('Category name must be 2–48 characters', 'error');
      return;
    }
    setIsCreatingFaceSwapCategory(true);
    try {
      const res = await fetch('/api/admin/faceswap/categories', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ name: cleaned })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotification(data?.error || 'Failed to save custom category', 'error');
        return;
      }
      if (Array.isArray(data.categories)) {
        setFaceSwapCategoryOptions(data.categories);
      }
      const chosen = data.category || cleaned;
      setSceneCategories((prev) => {
        const next = normalizeFaceSwapCategoriesList([...prev, chosen], chosen);
        setSceneCategory(next[0]);
        return next;
      });
      setNewFaceSwapCategoryName('');
      setShowNewFaceSwapCategoryInput(false);
      showNotification(
        data.alreadyExisted
          ? `Category "${chosen}" added to selection`
          : `Custom category "${chosen}" created & selected`
      );
    } catch (err: any) {
      showNotification(err?.message || 'Network error saving category', 'error');
    } finally {
      setIsCreatingFaceSwapCategory(false);
    }
  };

  const handleToggleSceneCategory = (cat: string) => {
    const clean = (cat || '').trim();
    if (!clean) return;
    setSceneCategories((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === clean.toLowerCase());
      if (exists) {
        if (prev.length <= 1) {
          showNotification('Select at least 1 category for this scene', 'error');
          return prev;
        }
        const next = prev.filter((c) => c.toLowerCase() !== clean.toLowerCase());
        setSceneCategory(next[0]);
        return next;
      }
      const next = normalizeFaceSwapCategoriesList([...prev, clean], prev[0]);
      setSceneCategory(next[0]);
      return next;
    });
  };

  const handleMoveFaceSwapCategory = async (categoryName: string, direction: 'up' | 'down') => {
    const sceneList = adminFaceSwapScenes.length > 0 ? adminFaceSwapScenes : faceSwapScenes;
    const currentOrder = mergeFaceSwapCategoryOrder(faceSwapCategoryOptions, sceneList);
    const currentIndex = currentOrder.findIndex(
      (c) => c.toLowerCase() === categoryName.toLowerCase()
    );
    if (currentIndex === -1) return;
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= currentOrder.length) return;

    const nextOrder = [...currentOrder];
    const [moved] = nextOrder.splice(currentIndex, 1);
    nextOrder.splice(targetIndex, 0, moved);

    setFaceSwapCategoryOptions(nextOrder);
    setIsReorderingFaceSwapCategories(true);
    try {
      const res = await fetch('/api/admin/faceswap/categories', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({ orderedCategories: nextOrder })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        if (Array.isArray(data.categories)) {
          setFaceSwapCategoryOptions(data.categories);
        }
        showNotification('FaceSwap category row order saved!');
        if (refreshFaceSwapScenes) {
          await refreshFaceSwapScenes();
        }
      } else {
        showNotification(data?.error || 'Failed to save category row order', 'error');
        await fetchAdminFaceSwapScenes();
      }
    } catch (err: any) {
      showNotification(err?.message || 'Network error saving category order', 'error');
      await fetchAdminFaceSwapScenes();
    } finally {
      setIsReorderingFaceSwapCategories(false);
    }
  };

  const handleSelectSampleFace = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDetailedError(null);

    // 1. MIME Type check
    const validImageTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const hasImageExt = Boolean(file.name.match(/\.(jpe?g|png|webp)$/i));
    if (!file.type.startsWith('image/') && !hasImageExt) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 1: Sample Face Photo',
        fileName: file.name,
        fileType: file.type || 'unknown',
        fileSizeFormatted: formatBytes(file.size),
        probableCause: 'Selected file is not an image (JPEG, PNG, or WEBP).',
        nextStep: 'Please select a clear portrait image in JPG, PNG, or WEBP format.'
      });
      e.target.value = '';
      return;
    }

    // 2. File size check (15MB limit)
    const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
    if (file.size > MAX_PHOTO_BYTES) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 1: Sample Face Photo',
        fileName: file.name,
        fileType: file.type,
        fileSizeFormatted: formatBytes(file.size),
        probableCause: `Image size (${formatBytes(file.size)}) exceeds the maximum allowed 15MB limit.`,
        nextStep: 'Please compress the photo or choose an image under 15MB.'
      });
      e.target.value = '';
      return;
    }

    setSceneSampleFaceName(file.name);
    setSceneSampleFaceFile({ name: file.name, size: file.size, type: file.type || 'image/jpeg' });
    const reader = new FileReader();
    reader.onload = () => {
      setSceneSampleFace(reader.result as string);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSelectSourceVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDetailedError(null);

    // 1. MIME type validation
    const hasVideoExt = Boolean(file.name.match(/\.(mp4|mov|webm)$/i));
    if (!file.type.startsWith('video/') && !hasVideoExt) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 2: Original Video',
        fileName: file.name,
        fileType: file.type || 'unknown',
        fileSizeFormatted: formatBytes(file.size),
        probableCause: 'Selected file is not a supported video format.',
        nextStep: 'Please select an MP4, MOV, or WEBM video file.'
      });
      e.target.value = '';
      return;
    }

    // 2. File size validation (50MB limit)
    const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
    if (file.size > MAX_VIDEO_BYTES) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 2: Original Video',
        fileName: file.name,
        fileType: file.type || 'video/*',
        fileSizeFormatted: formatBytes(file.size),
        probableCause: `Video size (${formatBytes(file.size)}) exceeds the 50MB upload limit.`,
        nextStep: 'Please compress the video or trim it to a short 5-15 second clip.'
      });
      e.target.value = '';
      return;
    }

    // 3. Duration check
    try {
      const vidObj = document.createElement('video');
      vidObj.preload = 'metadata';
      const objUrl = URL.createObjectURL(file);
      vidObj.onloadedmetadata = () => {
        URL.revokeObjectURL(objUrl);
        const dur = Math.round(vidObj.duration);
        if (dur > 60) {
          setDetailedError({
            stage: 'Media Validation',
            stepNumber: 'Asset 2: Original Video',
            fileName: file.name,
            fileType: file.type,
            fileSizeFormatted: formatBytes(file.size),
            probableCause: `Video duration (${dur}s) is longer than 60s. Template scenes should be short loops (5-15s).`,
            nextStep: 'Please trim your driving video to a short 5-15 second reel loop.'
          });
        } else {
          setSceneDurationSeconds(Math.min(15, Math.max(4, dur)));
        }
      };
      vidObj.src = objUrl;
    } catch {}

    setSceneSourceVideoName(file.name);
    setSceneSourceVideoFile({ name: file.name, size: file.size, type: file.type || 'video/mp4' });
    const reader = new FileReader();
    reader.onload = () => {
      setSceneSourceVideo(reader.result as string);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSelectResultVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDetailedError(null);

    // 1. MIME type validation
    const hasVideoExt = Boolean(file.name.match(/\.(mp4|mov|webm)$/i));
    if (!file.type.startsWith('video/') && !hasVideoExt) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 3: Swapped Video',
        fileName: file.name,
        fileType: file.type || 'unknown',
        fileSizeFormatted: formatBytes(file.size),
        probableCause: 'Selected file is not an MP4, MOV, or WEBM video.',
        nextStep: 'Please select an MP4, MOV, or WEBM video file.'
      });
      e.target.value = '';
      return;
    }

    // 2. File size validation (50MB limit)
    const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
    if (file.size > MAX_VIDEO_BYTES) {
      setDetailedError({
        stage: 'Media Validation',
        stepNumber: 'Asset 3: Swapped Video',
        fileName: file.name,
        fileType: file.type || 'video/*',
        fileSizeFormatted: formatBytes(file.size),
        probableCause: `Video size (${formatBytes(file.size)}) exceeds the 50MB upload limit.`,
        nextStep: 'Please compress the result video or trim it to 5-15 seconds.'
      });
      e.target.value = '';
      return;
    }

    setSceneResultVideoName(file.name);
    setSceneResultVideoFile({ name: file.name, size: file.size, type: file.type || 'video/mp4' });
    const reader = new FileReader();
    reader.onload = () => {
      setSceneResultVideo(reader.result as string);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleNewScene = () => {
    const defaultCat = faceSwapCategoryOptions[0] || 'Viral & Trending';
    setEditingScene(null);
    setSceneTitle('');
    setSceneDescription('');
    setSceneCategory(defaultCat);
    setSceneCategories([defaultCat]);
    setSceneTags('Face Swap, Viral, Reels');
    setSceneCreditCost(45);
    setSceneDurationSeconds(7);
    setSceneAspectRatio('9:16');
    setSceneIsActive(true);
    setSceneStatus('published');
    setSceneIsFeatured(false);
    setSceneOrder(0);
    setSceneCoverSource('auto');
    setSceneRoutingMode('auto');
    setSceneOperation('MOTION_TRANSFER');
    setShowSceneManualOverride(false);
    setSceneProvider('higgsfield');
    setSceneAdapter('faceSwapAdapter');
    setSceneModel('hf_mult_motion_control_flash');
    setSceneWorkflow('MOTION_TRANSFER');
    setSceneResolution('480p');
    fetchSceneOperationRecommendation('MOTION_TRANSFER', 7, true);

    setSceneSampleFace('');
    setSceneSampleFaceName('');
    setSceneSourceVideo('');
    setSceneSourceVideoName('');
    setSceneResultVideo('');
    setSceneResultVideoName('');
    setSceneMasterRecipePrompt(DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT);

    setFaceSwapSubTab('add');
  };

  const handleEditScene = (scene: FaceSwapScene) => {
    const resolvedCats = getFaceSwapSceneCategories(scene);
    setEditingScene(scene);
    setSceneTitle(scene.title || '');
    setSceneDescription(scene.description || '');
    setSceneCategory(resolvedCats[0] || scene.category || 'Viral & Trending');
    setSceneCategories(resolvedCats);
    setSceneTags(Array.isArray(scene.tags) ? scene.tags.join(', ') : 'Face Swap, Viral');
    setSceneCreditCost(scene.creditCost || 45);
    setSceneDurationSeconds(scene.durationSeconds || 7);
    setSceneAspectRatio(scene.aspectRatio || '9:16');
    setSceneIsActive(scene.isActive !== false);
    setSceneStatus(scene.status || 'published');
    setSceneIsFeatured(Boolean(scene.isFeatured));
    setSceneOrder(scene.order || 0);
    setSceneCoverSource(scene.coverSource || 'auto');
    setSceneProvider(scene.provider || 'higgsfield');
    setSceneAdapter(scene.adapter || 'faceSwapAdapter');
    setSceneModel(scene.model || 'hf_mult_motion_control_flash');
    setSceneWorkflow(scene.workflow || 'MOTION_TRANSFER');
    setSceneResolution((scene.resolution as '480p' | '720p' | '1080p') || '480p');
    const isAutoScene = scene.routingMode === 'auto';
    const inferredSceneOp = scene.operation || (scene.workflow === 'OBJECT_SWAP' ? 'OBJECT_SWAP' : 'MOTION_TRANSFER');
    setSceneRoutingMode(isAutoScene ? 'auto' : 'manual');
    setSceneOperation(inferredSceneOp);
    setShowSceneManualOverride(!isAutoScene);
    fetchSceneOperationRecommendation(inferredSceneOp, scene.durationSeconds || 7, false);

    setSceneSampleFace(scene.sampleFace || '');
    setSceneSampleFaceName(scene.sampleFace ? 'Current sample face' : '');
    setSceneSourceVideo(scene.sourceVideoPreview || '');
    setSceneSourceVideoName(scene.sourceVideoPreview ? 'Current original video' : '');
    setSceneResultVideo(scene.resultVideoPreview || '');
    setSceneResultVideoName(scene.resultVideoPreview ? 'Current swapped video' : '');
    setSceneMasterRecipePrompt(scene.masterRecipePrompt?.trim() ? scene.masterRecipePrompt : DEFAULT_MOTION_TRANSFER_RECIPE_PROMPT);

    setFaceSwapSubTab('edit');
  };

  const handleToggleSceneActive = async (scene: FaceSwapScene) => {
    try {
      const headers = getAdminHeaders();
      const currentActive = scene.isActive !== false;
      const nextActive = !currentActive;
      const res = await fetch(`/api/admin/faceswap/scenes/${scene.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ isActive: nextActive })
      });
      if (res.ok) {
        showNotification(`Scene "${scene.title}" ${nextActive ? 'activated' : 'deactivated'}`);
        await fetchAdminFaceSwapScenes();
        if (refreshFaceSwapScenes) await refreshFaceSwapScenes();
      } else {
        showNotification('Failed to toggle active state', 'error');
      }
    } catch {
      showNotification('Failed to toggle active state', 'error');
    }
  };

  const handleToggleSceneStatus = async (scene: FaceSwapScene) => {
    try {
      const headers = getAdminHeaders();
      const nextStatus = scene.status === 'draft' ? 'published' : 'draft';
      const res = await fetch(`/api/admin/faceswap/scenes/${scene.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ status: nextStatus })
      });
      if (res.ok) {
        showNotification(`Scene "${scene.title}" set to ${nextStatus}`);
        await fetchAdminFaceSwapScenes();
        if (refreshFaceSwapScenes) await refreshFaceSwapScenes();
      } else {
        showNotification('Failed to change status', 'error');
      }
    } catch {
      showNotification('Failed to change status', 'error');
    }
  };

  const handleDeleteScene = (scene: FaceSwapScene) => {
    setItemToDelete({
      type: 'scene',
      id: scene.id,
      title: scene.title
    });
  };

  // Helper to extract first frame from video as automatic thumbnail poster
  const extractFirstFrameFromVideo = async (videoSource: string): Promise<string> => {
    return new Promise((resolve) => {
      try {
        const video = document.createElement('video');
        const isSameOriginOrLocal =
          videoSource.startsWith('/') ||
          videoSource.startsWith('blob:') ||
          videoSource.startsWith('data:') ||
          (typeof window !== 'undefined' && videoSource.startsWith(window.location.origin));
        if (!isSameOriginOrLocal) {
          video.crossOrigin = 'anonymous';
        }
        video.muted = true;
        video.playsInline = true;
        video.src = videoSource;

        const timeout = setTimeout(() => resolve(''), 5000);

        video.onloadeddata = () => {
          video.currentTime = 0.1;
        };

        video.onseeked = () => {
          clearTimeout(timeout);
          try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth || 480;
            canvas.height = video.videoHeight || 854;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              resolve(canvas.toDataURL('image/jpeg', 0.85));
            } else {
              resolve('');
            }
          } catch {
            resolve('');
          }
        };

        video.onerror = () => {
          clearTimeout(timeout);
          resolve('');
        };

        video.load();
      } catch {
        resolve('');
      }
    });
  };

  const handleSaveFaceSwapScene = async (targetStatus: 'published' | 'draft' = 'published') => {
    setDetailedError(null);
    setUploadStageInfo(null);

    if (!sceneTitle.trim()) {
      showNotification('Scene title is required', 'error');
      return;
    }
    if (!sceneSourceVideo) {
      showNotification('Original Driving Video is required (upload from phone or paste URL)', 'error');
      return;
    }

    setIsSubmitting(true);
    let finalSampleFace = sceneSampleFace;
    let finalSourceVideo = sceneSourceVideo;
    let finalResultVideo = sceneResultVideo;
    let lastStorageProvider = 'local';

    // Automatic First-Frame Extraction if Sample Face is not manually provided
    if (!finalSampleFace && finalSourceVideo) {
      try {
        setUploadStageInfo({ step: 'Step 1 of 4', message: 'Extracting first frame from video...' });
        const extracted = await extractFirstFrameFromVideo(finalSourceVideo);
        if (extracted) {
          finalSampleFace = extracted;
        }
      } catch {
        // Fallback gracefully
      }
    }

    try {
      const headers = getAdminHeaders();

      // ========================================================
      // STAGE 1: SAMPLE FACE PHOTO UPLOAD (Optional Poster)
      // ========================================================
      if (finalSampleFace && finalSampleFace.startsWith('data:')) {
        setUploadStageInfo({ step: 'Step 1 of 4', message: 'Uploading Sample Face Photo...' });
        let upRes: Response;
        try {
          upRes = await fetch('/api/admin/upload-media', {
            method: 'POST',
            headers,
            body: JSON.stringify({ mediaBase64: finalSampleFace, filename: 'sample_face' })
          });
        } catch (netErr: any) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Photo Upload',
            stepNumber: 'Step 1 of 4',
            errorCode: 'NETWORK_ERROR',
            serverError: netErr.message || 'Connection lost during photo upload',
            fileName: sceneSampleFaceFile?.name || sceneSampleFaceName || 'sample_face.jpg',
            fileType: sceneSampleFaceFile?.type || 'image/jpeg',
            fileSizeFormatted: sceneSampleFaceFile ? formatBytes(sceneSampleFaceFile.size) : 'Unknown size',
            probableCause: 'Network disconnect or server connection timeout.',
            nextStep: 'Check internet connectivity and retry uploading.'
          });
          return;
        }

        const upData = await upRes.json().catch(() => null);
        if (!upRes.ok || !upData?.url) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Photo Upload',
            stepNumber: 'Step 1 of 4',
            httpStatus: upRes.status,
            errorCode: upData?.code || `HTTP_${upRes.status}`,
            serverError: upData?.error || upRes.statusText || 'Server rejected photo upload',
            fileName: sceneSampleFaceFile?.name || sceneSampleFaceName || 'sample_face.jpg',
            fileType: sceneSampleFaceFile?.type || 'image/jpeg',
            fileSizeFormatted: sceneSampleFaceFile ? formatBytes(sceneSampleFaceFile.size) : 'Unknown size',
            probableCause: upRes.status === 413
              ? 'Photo payload exceeded server limit.'
              : upRes.status === 403
                ? 'Admin authorization expired or unauthorized account.'
                : 'Server storage driver error.',
            nextStep: upRes.status === 403
              ? 'Please sign in with your authorized administrator Google account.'
              : 'Try compressing the photo or selecting another image.'
          });
          return; // ABORT: Do not proceed to subsequent uploads
        }
        finalSampleFace = upData.url;
        lastStorageProvider = upData.provider || 'local';
      }

      // ========================================================
      // STAGE 2: ORIGINAL / BEFORE VIDEO UPLOAD
      // ========================================================
      if (sceneSourceVideo.startsWith('data:')) {
        setUploadStageInfo({ step: 'Step 2 of 4', message: 'Uploading Original / Before Video...' });
        let upRes: Response;
        try {
          upRes = await fetch('/api/admin/upload-media', {
            method: 'POST',
            headers,
            body: JSON.stringify({ mediaBase64: sceneSourceVideo, filename: 'source_video' })
          });
        } catch (netErr: any) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Original Video Upload',
            stepNumber: 'Step 2 of 4',
            errorCode: 'NETWORK_ERROR',
            serverError: netErr.message || 'Connection lost during original video upload',
            fileName: sceneSourceVideoFile?.name || sceneSourceVideoName || 'source_video.mp4',
            fileType: sceneSourceVideoFile?.type || 'video/mp4',
            fileSizeFormatted: sceneSourceVideoFile ? formatBytes(sceneSourceVideoFile.size) : 'Unknown size',
            probableCause: 'Network connection broke or timed out during large video payload transfer.',
            nextStep: 'Ensure stable internet connection and consider compressing the video clip.'
          });
          return;
        }

        const upData = await upRes.json().catch(() => null);
        if (!upRes.ok || !upData?.url) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Original Video Upload',
            stepNumber: 'Step 2 of 4',
            httpStatus: upRes.status,
            errorCode: upData?.code || `HTTP_${upRes.status}`,
            serverError: upData?.error || upRes.statusText || 'Server rejected original video upload',
            fileName: sceneSourceVideoFile?.name || sceneSourceVideoName || 'source_video.mp4',
            fileType: sceneSourceVideoFile?.type || 'video/mp4',
            fileSizeFormatted: sceneSourceVideoFile ? formatBytes(sceneSourceVideoFile.size) : 'Unknown size',
            probableCause: upRes.status === 413
              ? 'Original video file size exceeds the server request body limit.'
              : upRes.status === 502
                ? 'Storage driver failed to commit video object to storage.'
                : 'Server processing error or upload timeout.',
            nextStep: 'Please compress the video or trim it to 5-15 seconds before uploading.'
          });
          return; // ABORT: Do not proceed to next upload
        }
        finalSourceVideo = upData.url;
        lastStorageProvider = upData.provider || lastStorageProvider;
      }

      // ========================================================
      // STAGE 3: SWAPPED FACE / AFTER VIDEO UPLOAD (Optional Demo)
      // ========================================================
      if (finalResultVideo && finalResultVideo.startsWith('data:')) {
        setUploadStageInfo({ step: 'Step 3 of 4', message: 'Uploading Swapped Face / After Video...' });
        let upRes: Response;
        try {
          upRes = await fetch('/api/admin/upload-media', {
            method: 'POST',
            headers,
            body: JSON.stringify({ mediaBase64: finalResultVideo, filename: 'result_video' })
          });
        } catch (netErr: any) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Result Video Upload',
            stepNumber: 'Step 3 of 4',
            errorCode: 'NETWORK_ERROR',
            serverError: netErr.message || 'Connection lost during result video upload',
            fileName: sceneResultVideoFile?.name || sceneResultVideoName || 'result_video.mp4',
            fileType: sceneResultVideoFile?.type || 'video/mp4',
            fileSizeFormatted: sceneResultVideoFile ? formatBytes(sceneResultVideoFile.size) : 'Unknown size',
            probableCause: 'Network dropped during result video upload.',
            nextStep: 'Check internet connection and try uploading again.'
          });
          return;
        }

        const upData = await upRes.json().catch(() => null);
        if (!upRes.ok || !upData?.url) {
          setIsSubmitting(false);
          setUploadStageInfo(null);
          setDetailedError({
            stage: 'Result Video Upload',
            stepNumber: 'Step 3 of 4',
            httpStatus: upRes.status,
            errorCode: upData?.code || `HTTP_${upRes.status}`,
            serverError: upData?.error || upRes.statusText || 'Server rejected swapped video upload',
            fileName: sceneResultVideoFile?.name || sceneResultVideoName || 'result_video.mp4',
            fileType: sceneResultVideoFile?.type || 'video/mp4',
            fileSizeFormatted: sceneResultVideoFile ? formatBytes(sceneResultVideoFile.size) : 'Unknown size',
            probableCause: upRes.status === 413
              ? 'Result video file size exceeds the server request limit.'
              : 'Storage driver or file encoding error.',
            nextStep: 'Compress the result video clip or convert to MP4 format.'
          });
          return; // ABORT: Do not proceed to save
        }
        finalResultVideo = upData.url;
        lastStorageProvider = upData.provider || lastStorageProvider;
      }

      // ========================================================
      // STAGE 4: SAVE SCENE RECORD (DATABASE METADATA)
      // ========================================================
      setUploadStageInfo({ step: 'Step 4 of 4', message: 'Saving Face Swap Scene record to database...' });
      const resolvedCategories = normalizeFaceSwapCategoriesList(
        sceneCategories,
        sceneCategory || 'Viral & Trending'
      );
      const payload = {
        title: sceneTitle.trim(),
        description: (sceneDescription || sceneTitle).trim(),
        category: resolvedCategories[0],
        categories: resolvedCategories,
        tags: sceneTags.split(',').map((t) => t.trim()).filter(Boolean),
        creditCost: Number(sceneCreditCost) || 45,
        durationSeconds: Number(sceneDurationSeconds) || 7,
        aspectRatio: sceneAspectRatio,
        sampleFace: finalSampleFace || undefined,
        sourceVideoPreview: finalSourceVideo,
        resultVideoPreview: finalResultVideo || undefined,
        masterRecipePrompt: sceneMasterRecipePrompt.trim() || undefined,
        isActive: sceneIsActive,
        status: targetStatus,
        isFeatured: sceneIsFeatured,
        order: Number(sceneOrder) || 0,
        coverSource: sceneCoverSource || 'auto',
        routingMode: sceneRoutingMode,
        operation: sceneOperation,
        provider: sceneProvider,
        adapter: sceneAdapter,
        model: sceneModel,
        workflow: sceneWorkflow,
        resolution: sceneResolution
      };

      const url = editingScene
        ? `/api/admin/faceswap/scenes/${editingScene.id}`
        : '/api/admin/faceswap/scenes';
      const method = editingScene ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setIsSubmitting(false);
        setUploadStageInfo(null);
        setDetailedError({
          stage: 'Save Scene',
          stepNumber: 'Step 4 of 4',
          httpStatus: res.status,
          errorCode: errData?.code || `HTTP_${res.status}`,
          serverError: errData?.error || res.statusText || 'Failed to save Face Swap scene',
          probableCause: res.status === 400
            ? 'Invalid payload format or missing required scene properties.'
            : 'Server database write failure.',
          nextStep: 'Verify all metadata inputs and click save again.'
        });
        return;
      }

      showNotification(
        editingScene
          ? `Face Swap scene "${sceneTitle}" updated! [Stored: ${lastStorageProvider === 'cloudflare_r2' ? 'Cloudflare R2' : 'Local Disk'}]`
          : `Face Swap scene "${sceneTitle}" published live! [Stored: ${lastStorageProvider === 'cloudflare_r2' ? 'Cloudflare R2' : 'Local Disk'}]`
      );

      await fetchAdminFaceSwapScenes();
      if (refreshFaceSwapScenes) {
        await refreshFaceSwapScenes();
      }
      setFaceSwapSubTab('list');
      setEditingScene(null);
      setSceneSampleFaceFile(null);
      setSceneSourceVideoFile(null);
      setSceneResultVideoFile(null);
    } catch (err: any) {
      setDetailedError({
        stage: 'Save Scene',
        stepNumber: 'Unexpected Error',
        serverError: err.message || 'An unexpected failure occurred while processing the scene',
        probableCause: 'Client runtime or unhandled network exception.',
        nextStep: 'Check console logs and verify network connection.'
      });
    } finally {
      setIsSubmitting(false);
      setUploadStageInfo(null);
    }
  };

  const handleAdminBellNavigate = (target: AdminAlertJumpTarget) => {
    if (target === 'templates') {
      setActiveTab('templates');
      setSubTab('list');
    } else if (target === 'catalog') {
      setActiveTab('catalog');
      if (catalogItems.length === 0) fetchProviderCatalog();
    } else if (target === 'adapters') {
      setActiveTab('adapters');
      fetchAdapterAudit();
    }
  };

  const studioBackLabel =
    activeTab === 'templates' && subTab !== 'list'
      ? 'Back to Template List'
      : activeTab === 'banners' && subTab !== 'list'
      ? 'Back to Banners List'
      : (activeTab === 'faceswap' || activeTab === 'demo') && faceSwapSubTab !== 'list'
      ? 'Back to Scenes List'
      : activeTab !== 'templates'
      ? 'Back to Template List'
      : onBackToParent
      ? 'Back to Admin Dashboard'
      : 'Back to App';

  const studioLocationSubtitle =
    activeTab === 'templates'
      ? subTab === 'edit'
        ? 'Templates → Edit Template'
        : subTab === 'add'
        ? 'Templates → Add Template'
        : subTab === 'bulk'
        ? 'Templates → Bulk Upload'
        : 'Templates, banners और AI settings प्रबंधित करें'
      : activeTab === 'catalog'
      ? 'Provider Catalog'
      : activeTab === 'banners'
      ? 'Hero Banners'
      : activeTab === 'pricing_banner'
      ? 'Pricing Banner'
      : activeTab === 'adapters'
      ? 'Adapter Audit'
      : 'Face Swap Studio';

  return (
    <div className="fixed inset-0 z-50 bg-[#0d0d12] overflow-hidden">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="relative w-full h-[100dvh] bg-[#0d0d12] flex flex-col overflow-hidden"
      >
        {/* Compact Sticky Top Header ONLY (Safe-Area Ready) */}
        <div className="shrink-0 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5 px-3 sm:px-6 lg:px-10 xl:px-12 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] border-b border-white/10 flex items-center justify-between gap-2 bg-stone-950/95 backdrop-blur-md">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={handleStudioBack}
              aria-label={studioBackLabel}
              title={studioBackLabel}
              className="min-h-[40px] min-w-[40px] p-2 text-stone-200 hover:text-white rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 transition-colors cursor-pointer flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <div className="hidden sm:flex w-9 h-9 rounded-2xl bg-[#ff9f00]/20 border border-[#ff9f00]/30 items-center justify-center text-[#ff9f00] shrink-0">
              <Sliders className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 truncate">
                <span className="truncate">Content Studio</span>
                <span className="text-[10px] font-black tracking-wider uppercase px-1.5 py-0.5 rounded-full bg-[#ff9f00] text-black shrink-0 hidden sm:inline">
                  Admin
                </span>
              </h3>
              <p className="text-[11px] text-stone-400 truncate">{studioLocationSubtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAdminVerified === true && (
              <AdminNotificationBell
                isAuthorizedAdmin={true}
                adminScopeKey={user?.id || user?.email || 'studio_admin'}
                onNavigate={handleAdminBellNavigate}
              />
            )}
            <button
              type="button"
              onClick={handleCloseButton}
              aria-label="Close Content Studio"
              className="min-h-[40px] min-w-[40px] p-2 text-stone-300 hover:text-white rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 transition-colors cursor-pointer flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Authoritative Server Verification Gate */}
        {isAdminVerified === null ? (
          <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-3 min-h-[320px]">
            <RefreshCw className="w-8 h-8 text-[#ff9f00] animate-spin" />
            <p className="text-sm font-bold text-white">Verifying Studio Admin Credentials...</p>
            <p className="text-xs text-stone-400">Authenticating session token with server allowlist</p>
          </div>
        ) : isAdminVerified === false ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4 min-h-[340px]">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Lock className="w-7 h-7" />
            </div>
            <div className="max-w-md space-y-1.5">
              <h4 className="text-base font-bold text-white">Administrator Access Required</h4>
              <p className="text-xs text-stone-400 leading-relaxed">
                Content Studio is strictly restricted to authorized studio administrators (<span className="text-amber-300 font-mono">backupvideoemail@gmail.com</span> and <span className="text-amber-300 font-mono">ai.prime.studio.pro@gmail.com</span>).
              </p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setAuthModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold transition-all cursor-pointer shadow-lg"
              >
                Sign In with Admin Google Account
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-stone-300 text-xs font-semibold transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Unified Scrollable Workspace: Banner + Tabs + Content scroll together smoothly */}
            <div ref={workspaceScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar">
            {/* Admin Authorization Status Banner */}
            <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-2.5">
              <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-semibold text-emerald-300 truncate">
                    Verified Studio Admin Access Active ({user?.email || 'Authorized Lead'})
                  </span>
                </div>
                <span className="text-[10px] font-mono text-emerald-400/80 bg-emerald-500/20 px-2 py-0.5 rounded-full border border-emerald-500/30 shrink-0">
                  Server-Authenticated
                </span>
              </div>
            </div>

        {/* Global Feedback Toast */}
        {feedback && (
          <div
            className={`mx-4 mt-3 p-3 rounded-xl flex items-center gap-2 text-xs font-semibold ${
              feedback.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-red-500/20 text-red-300 border border-red-500/30'
            }`}
          >
            {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Template Readiness Draft & Preservation Banner */}
        {draftReadinessNotice && (
          <div className="mx-4 mt-2.5 p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{draftReadinessNotice.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setDraftReadinessNotice(null)}
                className="text-amber-300/70 hover:text-amber-100 text-[11px] font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <p className="text-[11px] text-amber-100/90">{draftReadinessNotice.message}</p>
            {draftReadinessNotice.missingFields.length > 0 && (
              <div className="text-[11px] font-mono text-amber-300">
                Missing Fields: {draftReadinessNotice.missingFields.join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Studio Navigation Tabs (Inside Vertical Scroll Flow for Maximum Working Height) */}
        <div className="border-b border-white/10 bg-stone-900/60 py-2 px-4 sm:px-6 lg:px-10 xl:px-12 mt-2">
          <div className="grid grid-cols-2 sm:flex sm:flex-row gap-1.5">
            <button
              onClick={() => {
                setActiveTab('templates');
                setSubTab('list');
              }}
              className={`py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer sm:flex-1 ${
                activeTab === 'templates'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <Layers className="w-4 h-4 text-[#ff9f00] shrink-0" />
              <span className="truncate">Templates ({displayTemplates.length})</span>
            </button>

            <button
              onClick={() => {
                setActiveTab('catalog');
                if (catalogItems.length === 0) fetchProviderCatalog();
              }}
              className={`py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer sm:flex-1 ${
                activeTab === 'catalog'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="truncate">Provider Catalog</span>
            </button>

            <button
              onClick={() => {
                setActiveTab('banners');
                setSubTab('list');
              }}
              className={`py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer sm:flex-1 ${
                activeTab === 'banners'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <Film className="w-4 h-4 text-pink-400 shrink-0" />
              <span className="truncate">Hero Banners</span>
            </button>

            <button
              onClick={() => {
                setActiveTab('pricing_banner');
                fetchPricingBannerConfig();
              }}
              className={`py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer sm:flex-1 ${
                activeTab === 'pricing_banner'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <CreditCard className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">Pricing Banner</span>
            </button>

            <button
              onClick={() => {
                setActiveTab('faceswap');
                if (adminFaceSwapScenes.length === 0) fetchAdminFaceSwapScenes();
              }}
              className={`col-span-2 sm:col-span-1 sm:flex-1 py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer ${
                activeTab === 'faceswap' || activeTab === 'demo'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <VideoIcon className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">Face Swap</span>
            </button>

            <button
              onClick={() => {
                setActiveTab('adapters');
                fetchAdapterAudit();
              }}
              className={`col-span-1 sm:flex-1 py-2 px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer ${
                activeTab === 'adapters'
                  ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                  : 'bg-white/5 text-stone-400 hover:text-white'
              }`}
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">Adapter Audit</span>
            </button>
          </div>
        </div>

        {/* TAB 1: TEMPLATES MANAGEMENT */}
        {activeTab === 'templates' && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            {subTab === 'list' && (
              <div className="space-y-3">
                {/* Customer Generation Gate Banner */}
                <div
                  className={`p-3 rounded-2xl border flex flex-wrap items-center justify-between gap-2 ${
                    generationGate.customerGenerationPaused
                      ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {generationGate.customerGenerationPaused ? (
                      <Pause className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <Play className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                    <div className="text-xs">
                      <span className="font-bold">
                        {generationGate.customerGenerationPaused
                          ? 'Customer Generation: PAUSED (Verification Mode)'
                          : 'Customer Generation: ACTIVE (Live for Active & Verified Templates)'}
                      </span>
                      <p className="text-[10.5px] opacity-80">
                        {generationGate.customerGenerationPaused
                          ? 'Paid customer generation blocked with 0 credit deduction; Admin 0-credit tests remain active.'
                          : 'Existing active & verified templates accept customer generation; new/edited templates require Admin test first.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isTogglingGate}
                    onClick={handleToggleGenerationGate}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                      generationGate.customerGenerationPaused
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'
                        : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40'
                    }`}
                  >
                    {isTogglingGate
                      ? 'Updating...'
                      : generationGate.customerGenerationPaused
                      ? 'Resume Customers'
                      : 'Pause Customers'}
                  </button>
                </div>

                {/* Custom Look AI Avatar Head Swap Emergency Switch & Cost Monitor */}
                {headSwapGateState && (
                  <div
                    className={`p-3 rounded-2xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                      headSwapGateState.headSwapEnabled
                        ? 'bg-emerald-950/25 border-emerald-500/35 text-emerald-100'
                        : 'bg-rose-950/35 border-rose-500/45 text-rose-100'
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <ShieldCheck
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          headSwapGateState.headSwapEnabled ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          Custom Look Head Swap:{' '}
                          <span className={headSwapGateState.headSwapEnabled ? 'text-emerald-300' : 'text-rose-300'}>
                            {headSwapGateState.headSwapEnabled ? 'ACTIVE' : 'PAUSED (Emergency OFF)'}
                          </span>
                        </p>
                        <p className="text-[11px] text-stone-300 tabular-nums">
                          Launch Charge: FREE (0 Credits) · Limit: {headSwapGateState.dailyLimitPerUser}/user/day · Est. Owner Cost: $0.025/run
                          {headSwapUsageSummary
                            ? ` · Runs: ${headSwapUsageSummary.totalRuns} (${headSwapUsageSummary.customerFreeRuns} free / ${headSwapUsageSummary.adminRuns} admin, $${headSwapUsageSummary.estimatedOwnerCostUsd.toFixed(3)} / $${(headSwapUsageSummary.ownerSpendLimitUsd ?? headSwapGateState.ownerSpendLimitUsd ?? 25).toFixed(2)})`
                            : ''}
                          {headSwapUsageSummary?.spendLimitReached ? ' · SPEND LIMIT REACHED' : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-stone-300">
                        <span>Spend Cap $</span>
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          step={1}
                          value={ownerSpendLimitInput}
                          onChange={(e) => setOwnerSpendLimitInput(e.target.value)}
                          className="w-16 rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-xs font-semibold text-white tabular-nums outline-none focus:border-[#f5d77f]"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={togglingHeadSwapGate}
                        onClick={handleSaveOwnerSpendLimit}
                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-stone-100 cursor-pointer disabled:opacity-50"
                      >
                        Save Cap
                      </button>
                      <button
                        type="button"
                        disabled={togglingHeadSwapGate}
                        onClick={handleToggleHeadSwapGate}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                          headSwapGateState.headSwapEnabled
                            ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/40'
                            : 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'
                        }`}
                      >
                        {togglingHeadSwapGate
                          ? 'Updating...'
                          : headSwapGateState.headSwapEnabled
                          ? 'Pause Head Swap'
                          : 'Resume Head Swap'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Admin-only Customer Announcement Broadcast (In-App Bell + optional Web Push) */}
                <AdminBroadcastForm getAdminHeaders={getAdminHeaders} />

                {adminCatalogMeta && (adminCatalogMeta.databaseGuardBlocked || adminCatalogMeta.firestoreConnected === false || (adminCatalogMeta.quarantinedCount ?? 0) > 0) && (
                  <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200 flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-bold text-rose-100">
                          {adminCatalogMeta.databaseGuardBlocked
                            ? 'Firestore Database Guard Blocked'
                            : adminCatalogMeta.firestoreConnected === false
                            ? 'Firestore Disconnected (Live Templates Unavailable)'
                            : `${adminCatalogMeta.quarantinedCount} Template(s) Quarantined`}
                        </p>
                        <p className="text-[11px] text-rose-200/80">
                          {adminCatalogMeta.blockedReason ||
                            adminCatalogMeta.lastFirestoreError ||
                            (adminCatalogMeta.quarantinedCount
                              ? `${adminCatalogMeta.quarantinedCount} template record(s) skipped validation during catalog load.`
                              : 'Check Firestore target ai-prime-studio / (default) and Admin SDK credentials in System Health.')}
                        </p>
                      </div>
                    </div>
                    {(adminCatalogMeta.quarantinedCount ?? 0) > 0 && !adminCatalogMeta.databaseGuardBlocked && adminCatalogMeta.firestoreConnected !== false && (
                      <button
                        type="button"
                        onClick={openQuarantineDetails}
                        className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/45 text-rose-100 text-xs font-bold transition-colors cursor-pointer"
                      >
                        View Details
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-stone-400">
                      Catalog: {displayTemplates.length} total
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleReconcileHistoricalRuns(true)}
                      disabled={isReconcilingRuns}
                      className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 text-xs font-bold flex items-center gap-1.5 border border-purple-500/30 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                      title="Run mandatory DRY-RUN preview of historical generations before any wallet write"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{isReconcilingRuns ? 'Checking...' : 'Check Past Runs (Dry-Run)'}</span>
                    </button>
                    {dryRunReport && (
                      <button
                        type="button"
                        onClick={() => handleReconcileHistoricalRuns(false)}
                        disabled={isReconcilingRuns}
                        className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-bold flex items-center gap-1.5 border border-emerald-500/40 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                        title="Apply reviewed DRY-RUN reconciliation writes (exact-once)"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Apply Approved Reconciliation</span>
                      </button>
                    )}
                    <button
                      onClick={handleScanAndRecoverR2}
                      disabled={isRecoveringR2}
                      className="px-3 py-1.5 rounded-xl bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 text-xs font-bold flex items-center gap-1.5 border border-blue-500/30 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                      title="Scan Cloudflare R2 for orphaned assets and restore missing templates"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRecoveringR2 ? 'animate-spin text-blue-400' : ''}`} />
                      <span>{isRecoveringR2 ? 'Scanning R2...' : 'Scan & Recover R2'}</span>
                    </button>
                    <button
                      onClick={() => {
                        setSubTab('bulk');
                        setBulkSummary(null);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 text-xs font-black flex items-center gap-1.5 shadow-md hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                      title="Bulk add multiple photo templates using WaveSpeed Image Face Swap (no prompt required)"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Bulk Add Photo Templates</span>
                    </button>
                    <button
                      onClick={() => {
                        setEditingTemplate(null);
                        setTplTitle('');
                        setTplDescription('');
                        setTplMediaPreview('');
                        setTplCoverPreview('');
                        setTplSampleResultPreview('');
                        setTplSampleBefore('');
                        setTplSampleFaceThumbnail('');
                        setRecipeDrivingVideoUrl('');
                        setRecipeDrivingVideoPreview('');
                        setTplCustomOptions([]);
                        setCustomOptionDrafts([]);
                        setCustomOptionsError(null);
                        setTplAvatarLookEnabled(false);
                        setTplAvatarLookCategory('Business / Professional');
                        setTplAvatarLookPose('standing');
                        setTplAvatarLookSingleVerified(false);
                        setTplRoutingMode('auto');
                        setTplDetectedType('photo');
                        setTplOperation('PHOTO_FACE_SWAP');
                        setRecipePreset('custom');
                        setRecipeProvider('wavespeed');
                        setRecipeModel('wavespeed-ai/image-face-swap');
                        setRecipeWorkflow('PHOTO_FACE_SWAP');
                        setShowManualOverride(false);
                        setSmartAnalysis(null);
                        setSmartAnalysisError(null);
                        setSmartAnalysisStatus('idle');
                        lastAnalyzedPayloadRef.current = null;
                        setRecipePrompt(DEFAULT_PHOTO_RECIPE_PROMPT);
                        fetchTemplateOperationRecommendation('PHOTO_FACE_SWAP', 'photo', true);
                        setSubTab('add');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 border border-white/15 active:scale-95 transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Single</span>
                    </button>
                  </div>
                </div>

                {/* Live Admin Verify-Test & Visual Acceptance Card */}
                {lastTemplateTestResult && (
                  <div
                    className={`p-3 rounded-2xl border flex items-start justify-between gap-3 text-xs ${
                      !lastTemplateTestResult.passed
                        ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                        : lastTemplateTestResult.readinessStatus === 'READY'
                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                        : 'bg-amber-950/40 border-amber-500/40 text-amber-100'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {lastTemplateTestResult.signedUrl && (
                        lastTemplateTestResult.mimeType?.startsWith('video/') ? (
                          <video
                            src={lastTemplateTestResult.signedUrl}
                            muted
                            playsInline
                            controls
                            className="w-20 h-24 rounded-xl object-cover bg-black border border-white/15 shrink-0"
                          />
                        ) : (
                          <img
                            src={lastTemplateTestResult.signedUrl}
                            alt={lastTemplateTestResult.title}
                            className="w-20 h-24 rounded-xl object-cover bg-black border border-white/15 shrink-0"
                          />
                        )
                      )}
                      <div className="min-w-0 space-y-1.5 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white">{lastTemplateTestResult.title}</span>
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-black/40 border border-white/15">
                            {lastTemplateTestResult.readinessStatus}
                          </span>
                          {lastTemplateTestResult.verificationInputMode && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white/10 border border-white/15">
                              {lastTemplateTestResult.verificationInputMode === 'real_input' ? 'Real Input' : 'Smoke Check'}
                            </span>
                          )}
                          {lastTemplateTestResult.mimeType && (
                            <span className="text-[10px] font-mono opacity-80">
                              {lastTemplateTestResult.mimeType}
                            </span>
                          )}
                          {typeof lastTemplateTestResult.sizeBytes === 'number' && (
                            <span className="text-[10px] font-mono opacity-80">
                              {formatBytes(lastTemplateTestResult.sizeBytes)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] opacity-90">{lastTemplateTestResult.message}</p>
                        {Array.isArray(lastTemplateTestResult.diagnostics?.inputs) &&
                          lastTemplateTestResult.diagnostics.inputs.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {lastTemplateTestResult.diagnostics.inputs.map((inp: any, i: number) => (
                                <span
                                  key={`${inp.slotId}_${i}`}
                                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-stone-300"
                                >
                                  {inp.role} · {inp.sizeBytes}B · sha:{inp.sha256Prefix || 'ok'}
                                </span>
                              ))}
                            </div>
                          )}
                        {lastTemplateTestResult.passed &&
                          lastTemplateTestResult.readinessStatus !== 'READY' &&
                          (lastTemplateTestResult.requiresVisualAcceptance ||
                            lastTemplateTestResult.lastTestResult === 'AWAITING_VISUAL_ACCEPTANCE') && (
                            <div className="flex items-center gap-2 pt-1 flex-wrap">
                              <button
                                type="button"
                                disabled={isApprovingVisual}
                                onClick={() =>
                                  handleVisualAcceptanceDecision(
                                    lastTemplateTestResult.templateId,
                                    lastTemplateTestResult.title,
                                    'approve'
                                  )
                                }
                                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{isApprovingVisual ? 'Saving...' : 'Approve Visual Quality → Mark READY'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isApprovingVisual}
                                onClick={() =>
                                  handleVisualAcceptanceDecision(
                                    lastTemplateTestResult.templateId,
                                    lastTemplateTestResult.title,
                                    'reject'
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/40 text-rose-100 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Reject Output
                              </button>
                            </div>
                          )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLastTemplateTestResult(null)}
                      className="text-stone-400 hover:text-white text-xs font-bold px-2 py-0.5 rounded cursor-pointer shrink-0"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* R2 Recovery / Reconciliation Notice Banner */}
                {recoveryNotice && (
                  <div className="p-3 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-between text-xs font-medium text-blue-200">
                    <span>{recoveryNotice}</span>
                    <button
                      onClick={() => setRecoveryNotice(null)}
                      className="text-stone-400 hover:text-white text-xs font-bold px-2 py-0.5 rounded cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Mandatory DRY-RUN Reconciliation Audit Review Panel */}
                {dryRunReport && (
                  <div className="p-3 rounded-2xl bg-purple-950/30 border border-purple-500/30 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-purple-200">
                        DRY-RUN Historical Audit Report ({dryRunReport.scanned} scanned · 0 writes made)
                      </span>
                      <button
                        type="button"
                        onClick={() => setDryRunReport(null)}
                        className="text-stone-400 hover:text-white text-xs font-bold px-2 py-0.5 rounded cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="text-[11px] text-purple-200/80">
                      Restorable: {dryRunReport.restoredValid} · Refundable once: {dryRunReport.refundedMissing} · Already settled: {dryRunReport.skippedAlreadyRefunded} · Errors: {dryRunReport.errors}
                    </div>
                    {Array.isArray(dryRunReport.items) && dryRunReport.items.length > 0 && (
                      <div className="max-h-48 overflow-y-auto overflow-x-auto rounded-xl border border-white/10 bg-black/50">
                        <table className="w-full text-left text-[10.5px] font-mono">
                          <thead className="bg-white/5 text-stone-300">
                            <tr>
                              <th className="p-1.5">Gen ID</th>
                              <th className="p-1.5">Template</th>
                              <th className="p-1.5">Credits</th>
                              <th className="p-1.5">Refund State</th>
                              <th className="p-1.5">Proposed Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5 text-stone-300">
                            {dryRunReport.items.slice(0, 40).map((it: any) => (
                              <tr key={it.generationId}>
                                <td className="p-1.5 text-sky-300">{it.generationId}</td>
                                <td className="p-1.5">{it.templateId}</td>
                                <td className="p-1.5">{it.originalCreditDeduction ?? 0}</td>
                                <td className="p-1.5">{it.existingRefundStatus || 'none'}{it.existingRefundTxId ? ` (${it.existingRefundTxId})` : ''}</td>
                                <td className="p-1.5 font-bold text-amber-300">{it.proposedAction || it.action}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Two-State Admin Readiness Filter Chips (READY vs NOT READY) */}
                {(() => {
                  let readyCount = 0;
                  let notReadyCount = 0;
                  displayTemplates.forEach((t) => {
                    const norm = normalizeTemplateReadinessStatus(t);
                    if (norm.adminDisplayStatus === 'READY') readyCount += 1;
                    else notReadyCount += 1;
                  });
                  const chips: Array<{ key: 'ALL' | 'READY' | 'NOT READY'; label: string; activeCls: string }> = [
                    { key: 'ALL', label: `All (${displayTemplates.length})`, activeCls: 'bg-amber-400 text-stone-950' },
                    { key: 'READY', label: `Ready (${readyCount})`, activeCls: 'bg-emerald-500 text-stone-950' },
                    { key: 'NOT READY', label: `Not Ready (${notReadyCount})`, activeCls: 'bg-rose-500 text-white' }
                  ];
                  return (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                      {chips.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => setReadinessFilter(c.key)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                            readinessFilter === c.key
                              ? `${c.activeCls} shadow`
                              : 'bg-white/5 text-stone-400 hover:text-white border border-white/5'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {/* Category Filter Chips for Live Catalog Inspection */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  <button
                    onClick={() => setListCategoryFilter('all')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      listCategoryFilter === 'all'
                        ? 'bg-amber-400 text-stone-950 font-bold'
                        : 'bg-white/5 text-stone-400 hover:text-white'
                    }`}
                  >
                    All ({displayTemplates.length})
                  </button>
                  {allKnownCategories.map((cat) => {
                    const count = displayTemplates.filter((t) => t.category === cat).length;
                    const isEmpty = count === 0;
                    return (
                      <button
                        key={cat}
                        disabled={isEmpty}
                        onClick={() => !isEmpty && setListCategoryFilter(cat)}
                        title={isEmpty ? `${cat} (0 templates - empty)` : `${cat} (${count} templates)`}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1 ${
                          listCategoryFilter === cat
                            ? 'bg-amber-400 text-stone-950 font-bold'
                            : isEmpty
                            ? 'opacity-35 cursor-not-allowed bg-white/[0.02] text-stone-600 border border-white/5'
                            : 'bg-white/5 text-stone-400 hover:text-white cursor-pointer'
                        }`}
                      >
                        <span>{cat}</span>
                        <span className="text-[10px] opacity-75">({count})</span>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  {(() => {
                    const filtered = displayTemplates.filter((t) => {
                      if (listCategoryFilter !== 'all' && t.category !== listCategoryFilter) return false;
                      if (readinessFilter !== 'ALL' && normalizeTemplateReadinessStatus(t).adminDisplayStatus !== readinessFilter) {
                        return false;
                      }
                      return true;
                    });
                    return filtered.map((tpl, index) => {
                      const norm = normalizeTemplateReadinessStatus(tpl);
                      const statusBadgeCls =
                        norm.adminDisplayStatus === 'READY'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : norm.status === 'NEEDS_SETUP'
                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                          : norm.status === 'FAILED'
                          ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                          : 'bg-stone-700/60 text-stone-300 border-stone-500/40';
                      const providerLabel = tpl.recipe?.provider || (tpl.engine === 'SMART_TEMPLATE' ? 'smart_template' : tpl.type === 'video' ? 'higgsfield' : 'gemini');
                      const modelLabel = tpl.model || tpl.recipe?.model || 'default';
                      const lastVerifiedDisplay = tpl.lastVerifiedAt
                        ? new Date(tpl.lastVerifiedAt).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                        : 'Never';

                      const templateSlots = resolveTemplateInputSlots(tpl);
                      const needsRealVisual = requiresCustomerPhotoPersonalization(tpl);
                      const isRealPanelOpen = testInputPanelTemplateId === tpl.id;
                      const tplSlotUploads = testSlotPayloads[tpl.id] || {};

                      return (
                        <div
                          key={tpl.id}
                          draggable
                          onDragStart={() => setDraggedTemplateId(tpl.id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropTemplate(tpl.id)}
                          className={`p-3 rounded-2xl bg-stone-900/60 border flex flex-col gap-2.5 transition-all ${
                            draggedTemplateId === tpl.id
                              ? 'opacity-40 border-amber-400/60 shadow-lg'
                              : 'border-white/10 hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 sm:gap-3">
                          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                            {/* Drag Handle & Mobile Move Up/Down Controls */}
                            <div className="flex items-center gap-0.5 shrink-0">
                              <div
                                className="p-1 text-stone-500 hover:text-amber-400 cursor-grab active:cursor-grabbing"
                                title="Drag to reorder"
                              >
                                <GripVertical className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={index === 0 || isReorderingTemplates}
                                  onClick={() => handleMoveTemplate(tpl.id, 'up')}
                                  className="p-0.5 text-stone-400 hover:text-white disabled:opacity-20 cursor-pointer"
                                  title="Move up"
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={index === filtered.length - 1 || isReorderingTemplates}
                                  onClick={() => handleMoveTemplate(tpl.id, 'down')}
                                  className="p-0.5 text-stone-400 hover:text-white disabled:opacity-20 cursor-pointer"
                                  title="Move down"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <img
                              src={tpl.cover}
                              alt={tpl.title}
                              className="w-12 h-14 rounded-xl object-cover border border-white/10 bg-black flex-shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="text-xs font-bold text-white truncate">{tpl.title}</h4>
                                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded border ${statusBadgeCls}`}>
                                  {norm.adminDisplayLabel}
                                </span>
                                {norm.adminDisplayStatus === 'READY' && norm.lastTestResult === 'PASSED' && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/30">
                                    Representative Tested
                                  </span>
                                )}
                                {tpl.badge && (
                                  <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                    {tpl.badge}
                                  </span>
                                )}
                                {tpl.draftOfTemplateId && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                    Draft Copy
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-stone-400">
                                <span className="text-amber-300/80 font-medium">{tpl.category}</span>
                                <span>•</span>
                                <span>{tpl.type.toUpperCase()}</span>
                                <span>•</span>
                                <span className="text-[#ff9f00] font-semibold">{tpl.creditCost || 30} cr</span>
                                <span>•</span>
                                <span className="font-mono text-[10px] text-stone-300">{providerLabel} / {modelLabel}</span>
                                <span className="text-stone-400 font-mono text-[10px]">• ID: {tpl.id}</span>
                              </div>
                              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5 text-[10px] text-stone-400 font-mono tabular-nums">
                                <span>{norm.adminSubNote}</span>
                                {tpl.lastVerifiedAt && (
                                  <>
                                    <span>•</span>
                                    <span>Last check: <strong className="text-stone-200">{lastVerifiedDisplay}</strong></span>
                                  </>
                                )}
                              </div>
                              {norm.adminDisplayStatus === 'NOT READY' && (
                                <div className="mt-1.5 p-2 rounded-lg bg-rose-950/30 border border-rose-500/30 space-y-0.5 text-[10.5px] leading-snug">
                                  <div className="text-rose-200">
                                    <span className="font-bold text-rose-400">Issue:</span> {norm.reason}
                                  </div>
                                  {norm.recommendedFix && (
                                    <div className="text-sky-200">
                                      <span className="font-bold text-sky-400">Recommended Fix:</span> {norm.recommendedFix}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={testingTemplateId === tpl.id}
                              onClick={() => handleRunTemplateVerifyTest(tpl, 'smoke')}
                              title="Run 0-credit Smoke Test (SmartCanvas non-personalized promotes READY; AI/personalized runs provider+storage check)"
                              className="px-2.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {testingTemplateId === tpl.id ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FlaskConical className="w-3.5 h-3.5" />
                              )}
                              <span className="hidden sm:inline">{testingTemplateId === tpl.id ? 'Testing' : 'Smoke'}</span>
                            </button>
                            {needsRealVisual && (
                              <button
                                type="button"
                                onClick={() => setTestInputPanelTemplateId(isRealPanelOpen ? null : tpl.id)}
                                title="Upload real schema-mapped test input(s) for visual quality acceptance"
                                className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                  isRealPanelOpen
                                    ? 'bg-amber-500/30 text-amber-100 border-amber-400/50'
                                    : 'bg-white/5 hover:bg-white/10 text-amber-200 border-amber-500/30'
                                }`}
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Real Test</span>
                              </button>
                            )}
                            <button
                              onClick={() => handleToggleActive(tpl)}
                              title={tpl.isActive !== false ? 'Pause / Deactivate' : 'Activate'}
                              className={`p-2 rounded-xl border text-xs cursor-pointer ${
                                tpl.isActive !== false
                                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                                  : 'bg-stone-800 text-stone-500 border-stone-700'
                              }`}
                            >
                              {tpl.isActive !== false ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => startEditTemplate(tpl)}
                              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 border border-white/10 text-xs cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteTemplate(tpl)}
                              className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isRealPanelOpen && (
                          <div className="p-2.5 rounded-xl bg-black/40 border border-amber-500/25 space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[11px] font-bold text-amber-200">
                                Universal Schema Real-Input Verification ({templateSlots.length} slot{templateSlots.length === 1 ? '' : 's'})
                              </span>
                              <span className="text-[10px] text-stone-400">
                                Test inputs are kept private & deleted after verification (0 credits).
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {templateSlots.map((slot) => {
                                const uploaded = tplSlotUploads[slot.slotId] || tplSlotUploads[slot.id];
                                return (
                                  <label
                                    key={slot.slotId}
                                    className="flex items-center justify-between gap-2 p-2 rounded-lg bg-stone-900/80 border border-white/10 cursor-pointer hover:border-amber-400/40"
                                  >
                                    <div className="min-w-0">
                                      <div className="text-[11px] font-bold text-white truncate">
                                        {slot.label} {slot.isRequired ? '*' : ''}
                                      </div>
                                      <div className="text-[9.5px] font-mono text-stone-400 truncate">
                                        {slot.role} ({slot.type})
                                      </div>
                                      {uploaded && (
                                        <div className="text-[10px] text-emerald-300 truncate mt-0.5">
                                          ✓ {uploaded.fileName} ({formatBytes(uploaded.sizeBytes)})
                                        </div>
                                      )}
                                    </div>
                                    <span className="px-2 py-1 rounded bg-white/10 text-[10px] font-bold text-white shrink-0">
                                      {uploaded ? 'Replace' : 'Choose'}
                                    </span>
                                    <input
                                      type="file"
                                      accept={slot.type === 'video' ? 'video/*' : 'image/*'}
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0] || null;
                                        handleTestSlotFileSelect(tpl.id, slot.slotId, f);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                );
                              })}
                            </div>
                            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                              <span className="text-[10px] text-stone-400">
                                Runs real provider/storage verification → preview output → Approve Visual Quality for READY.
                              </span>
                              <div className="flex items-center gap-2">
                                {norm.lastTestResult === 'AWAITING_VISUAL_ACCEPTANCE' && norm.status !== 'READY' && (
                                  <button
                                    type="button"
                                    disabled={isApprovingVisual}
                                    onClick={() => handleVisualAcceptanceDecision(tpl.id, tpl.title, 'approve')}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    Approve Visual Quality
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={testingTemplateId === tpl.id}
                                  onClick={() => handleRunTemplateVerifyTest(tpl, 'real_slots')}
                                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                                >
                                  {testingTemplateId === tpl.id ? 'Running...' : 'Run Real-Input Test (0 cr)'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            {/* SUBTAB: BULK PHOTO TEMPLATES STUDIO */}
            {subTab === 'bulk' && (
              <div className="space-y-4">
                {/* Header with Back button */}
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                  <div>
                    <h4 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-amber-400" />
                      <span>Bulk Add Photo Templates (थोक फोटो टेम्पलेट्स)</span>
                    </h4>
                    <p className="text-[11px] text-stone-400 mt-0.5">
                      Select multiple photos from phone gallery, set the category front message, and publish live in 1-click.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('list')}
                    className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-stone-300 hover:text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    ← Back to Catalog
                  </button>
                </div>

                {/* STEP 1: CATEGORY & SHARED FRONT MESSAGE */}
                <div className="p-3.5 rounded-2xl bg-[#14121a] border border-amber-500/30 space-y-3 shadow-lg">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <label className="text-xs font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">1</span>
                      <span>Target Category & Front Message (साझा AI प्रॉम्ट)</span>
                    </label>
                    <span className="text-[10px] text-emerald-400 font-semibold">Gemini 3.1 Flash Photo</span>
                  </div>

                  {/* Category Selection */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-stone-300 block mb-1">
                        Select Category (कैटेगरी चुनें) *
                      </label>
                      <select
                        value={bulkCategory}
                        onChange={(e) => handleBulkCategoryChange(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-black border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 cursor-pointer"
                      >
                        {allKnownCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat} {cat === 'Devotional' ? '(भक्ति - Hanuman Ji, Mahadev)' : ''}
                          </option>
                        ))}
                        <option value="Custom">+ Custom Category (अन्य नई कैटेगरी)</option>
                      </select>
                    </div>

                    {bulkCategory === 'Custom' ? (
                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">
                          Custom Category Name *
                        </label>
                        <input
                          type="text"
                          value={bulkCategoryCustom}
                          onChange={(e) => setBulkCategoryCustom(e.target.value)}
                          placeholder="e.g. Mahadev Bhakti, Bollywood Retro"
                          className="w-full px-3 py-2 rounded-xl bg-black border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">
                          Aspect Ratio (एस्पेक्ट रेशियो)
                        </label>
                        <select
                          value={bulkAspectRatio}
                          onChange={(e) => setBulkAspectRatio(e.target.value as any)}
                          className="w-full px-3 py-2 rounded-xl bg-black border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono cursor-pointer"
                        >
                          <option value="9:16">9:16 (Vertical Reel / Story)</option>
                          <option value="1:1">1:1 (Square Feed)</option>
                          <option value="4:5">4:5 (Portrait Feed)</option>
                          <option value="16:9">16:9 (Landscape)</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* WaveSpeed Photo Face Swap: no prompt required; legacy category prompt collapsed */}
                  <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/25 space-y-2">
                    <p className="text-[11px] text-cyan-200 leading-snug">
                      ℹ️ <strong>Prompt की ज़रूरत नहीं:</strong> Bulk Photo Templates <strong>WaveSpeed Image Face Swap</strong> से चलते हैं — केवल Base Template Photo और Customer Face Photo ही इस्तेमाल होते हैं। कोई Global या Category Prompt WaveSpeed को नहीं भेजा जाता।
                    </p>
                    <details className="group">
                      <summary className="text-[10px] font-semibold text-stone-400 hover:text-stone-200 cursor-pointer select-none list-none flex items-center gap-1">
                        <span className="transition-transform group-open:rotate-90">▸</span>
                        <span>Optional: Legacy / Future Compatibility Category Prompt (WaveSpeed इसे उपयोग नहीं करता)</span>
                      </summary>
                      <div className="mt-2 space-y-1.5 pt-2 border-t border-white/10">
                        <div className="flex items-center justify-between flex-wrap gap-1">
                          <label className="text-[10.5px] font-bold text-stone-300 flex items-center gap-1.5">
                            <Wand2 className="w-3 h-3 text-amber-400" />
                            <span>Category Front Message (Legacy / Compatibility Only)</span>
                          </label>
                          <button
                            type="button"
                            onClick={handleSaveCategoryPrompt}
                            className="text-[10px] font-bold text-amber-400 hover:text-amber-300 underline cursor-pointer"
                            title="Persist this prompt centrally for future non-WaveSpeed workflows"
                          >
                            Save as Central Category Prompt
                          </button>
                        </div>
                        <textarea
                          value={bulkMasterPrompt}
                          onChange={(e) => setBulkMasterPrompt(e.target.value)}
                          rows={2}
                          placeholder="Optional — only saved for future non-WaveSpeed workflows..."
                          className="w-full p-2 rounded-xl bg-black/60 border border-white/15 text-xs text-stone-200 focus:outline-none focus:border-amber-400 font-sans"
                        />
                      </div>
                    </details>
                  </div>

                  {/* Avatar Gallery Dual-Visibility Toggle (DEFAULT OFF) */}
                  <div className="p-2.5 rounded-xl bg-black/50 border border-white/10 space-y-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkShowInAvatarGallery}
                        onChange={(e) => setBulkShowInAvatarGallery(e.target.checked)}
                        className="rounded accent-purple-500 w-4 h-4 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-stone-200">
                        Also Show in AI Avatar Look Gallery
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-stone-300 font-semibold">
                        {bulkShowInAvatarGallery ? 'Candidate ON' : 'Default OFF'}
                      </span>
                    </label>
                    <p className="text-[10px] text-stone-400 pl-6">
                      OFF: केवल Main Photo Gallery में दिखेगा। ON होने पर भी प्रत्येक फोटो का <strong>Single Person Verification</strong> Admin द्वारा अलग से करना अनिवार्य रहेगा।
                    </p>
                  </div>

                  {/* Settings Bar */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    <div>
                      <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Tags</label>
                      <input
                        type="text"
                        value={bulkTags}
                        onChange={(e) => setBulkTags(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-black border border-white/10 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Cost USD</label>
                      <input
                        type="number"
                        step="0.01"
                        value={bulkCostUsd}
                        onChange={(e) => setBulkCostUsd(parseFloat(e.target.value) || 0.01)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-black border border-white/10 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                      />
                    </div>

                    <label className="flex items-center gap-2 p-2 rounded-xl bg-black/40 border border-white/10 cursor-pointer self-end">
                      <input
                        type="checkbox"
                        checked={bulkIsActive}
                        onChange={(e) => setBulkIsActive(e.target.checked)}
                        className="rounded accent-emerald-500 w-4 h-4 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-stone-300">Active Live</span>
                    </label>

                    <label className="flex items-center gap-2 p-2 rounded-xl bg-black/40 border border-white/10 cursor-pointer self-end">
                      <input
                        type="checkbox"
                        checked={bulkIsFeatured}
                        onChange={(e) => setBulkIsFeatured(e.target.checked)}
                        className="rounded accent-amber-500 w-4 h-4 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-stone-300">Featured</span>
                    </label>
                  </div>
                </div>

                {/* STEP 2: SELECT REFERENCE PHOTOS FROM PHONE */}
                <div className="space-y-3 p-3.5 rounded-2xl bg-black/40 border border-white/10">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <label className="text-xs font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">2</span>
                      <span>Select Style Reference Photos (गैलरी से फोटो चुनें)</span>
                    </label>
                    <span className="text-[10px] text-stone-400">Multi-File Upload</span>
                  </div>

                  <input
                    ref={bulkFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleBulkFilesSelect}
                    className="hidden"
                  />

                  {/* Big Tap Area */}
                  <div
                    onClick={() => bulkFileInputRef.current?.click()}
                    className="relative w-full p-6 rounded-2xl border-2 border-dashed border-white/20 hover:border-[#ff9f00] bg-stone-900/40 hover:bg-stone-900/60 flex flex-col items-center justify-center cursor-pointer transition-all group"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-2 group-hover:scale-105 transition-transform">
                      <Upload className="w-6 h-6" />
                    </div>
                    <span className="text-sm font-bold text-white text-center">
                      Tap to Choose Multiple Photos from Gallery
                    </span>
                    <span className="text-xs text-stone-400 text-center mt-1">
                      (उदाहरण: हनुमान जी, राम जी, या रॉयल स्वैग की 5-20 अलग-अलग फोटो एक साथ चुनें)
                    </span>
                    <span className="text-[10px] text-amber-300/80 font-mono mt-1">
                      Each photo becomes an individual style template under "{bulkCategory}"
                    </span>
                  </div>

                  {/* Selected Photos List */}
                  {bulkItems.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-stone-300">
                          Selected Photos ({bulkItems.length}):
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => bulkFileInputRef.current?.click()}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-200 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            + Add More
                          </button>
                          <button
                            type="button"
                            onClick={handleClearBulkItems}
                            className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Clear All
                          </button>
                        </div>
                      </div>

                      <div className="max-h-64 overflow-y-auto space-y-2 pr-1 no-scrollbar">
                        {bulkItems.map((item, idx) => (
                          <div
                            key={item.id}
                            className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                              item.status === 'success'
                                ? 'bg-emerald-500/10 border-emerald-500/30'
                                : item.status === 'failed'
                                ? 'bg-rose-500/10 border-rose-500/30'
                                : item.status === 'uploading'
                                ? 'bg-amber-500/10 border-amber-500/30 animate-pulse'
                                : 'bg-stone-900/70 border-white/10'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <img
                                src={item.previewUrl}
                                alt="Thumb"
                                className="w-10 h-12 rounded-lg object-cover bg-black border border-white/10 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <input
                                  type="text"
                                  value={item.title}
                                  onChange={(e) => handleUpdateBulkTitle(item.id, e.target.value)}
                                  disabled={item.status === 'uploading' || item.status === 'success'}
                                  placeholder={`Template Title ${idx + 1}`}
                                  className="w-full px-2 py-1 rounded-md bg-black/60 border border-white/10 text-xs text-white focus:outline-none focus:border-amber-400"
                                />
                                {item.error && (
                                  <span className="text-[10px] text-rose-400 block truncate mt-0.5">
                                    Error: {item.error}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {item.aspectRatio && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/50 border border-white/10 text-amber-200 font-mono">
                                  {item.aspectRatio}
                                </span>
                              )}
                              {item.status === 'pending' && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md bg-white/10 text-stone-300 font-semibold">
                                  Ready
                                </span>
                              )}
                              {item.status === 'uploading' && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 font-bold flex items-center gap-1">
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                  <span>Saving...</span>
                                </span>
                              )}
                              {item.status === 'success' && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-bold flex items-center gap-1">
                                  <Check className="w-3 h-3" />
                                  <span>{bulkIsActive ? 'Live' : 'Draft'}</span>
                                </span>
                              )}
                              {item.status === 'failed' && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 font-bold">
                                  Failed
                                </span>
                              )}

                              {item.status !== 'uploading' && item.status !== 'success' && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveBulkItem(item.id)}
                                  className="p-1.5 rounded-lg text-stone-400 hover:text-red-400 hover:bg-white/5 cursor-pointer"
                                  title="Remove this photo"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Progress Bar & Summary */}
                {isBulkUploading && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                      <span>Publishing templates to catalog...</span>
                      <span>{bulkProgress.current} / {bulkProgress.total}</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-black/60 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 to-[#d4af37] transition-all duration-300"
                        style={{ width: `${(bulkProgress.current / Math.max(1, bulkProgress.total)) * 100}%` }}
                      />
                    </div>
                  </div>
                )}

                {bulkSummary && (
                  <div
                    className={`p-3 rounded-xl border flex items-center justify-between text-xs font-semibold ${
                      bulkSummary.failCount === 0
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    <span>
                      {bulkSummary.failCount === 0
                        ? bulkIsActive
                          ? `🎉 All ${bulkSummary.successCount} photo templates are live in "${bulkCategory}"!`
                          : `✅ All ${bulkSummary.successCount} photo templates saved as Draft/Paused in "${bulkCategory}"!`
                        : `⚠️ ${bulkSummary.successCount} templates saved, ${bulkSummary.failCount} failed. You can retry failed items.`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSubTab('list');
                        setListCategoryFilter(bulkCategory);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-black/40 hover:bg-black/60 text-white font-bold text-[11px] underline cursor-pointer"
                    >
                      View in Catalog →
                    </button>
                  </div>
                )}

                {/* Submit 1-Tap Action Button */}
                <button
                  type="button"
                  onClick={handleExecuteBulkUpload}
                  disabled={isBulkUploading || bulkItems.length === 0 || bulkItems.every((i) => i.status === 'success')}
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg hover:brightness-110 active:scale-95 disabled:opacity-40 transition-all cursor-pointer"
                >
                  {isBulkUploading ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{bulkIsActive ? 'Publishing' : 'Saving Drafts'} ({bulkProgress.current} / {bulkProgress.total})...</span>
                    </>
                  ) : bulkItems.every((i) => i.status === 'success') && bulkItems.length > 0 ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>{bulkIsActive ? 'All Templates Live · Done' : 'All Templates Saved as Draft · Done'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {bulkIsActive
                          ? `Publish ${bulkItems.filter((i) => i.status !== 'success').length} Templates to "${bulkCategory}" (लाइव पब्लिश करें)`
                          : `Save ${bulkItems.filter((i) => i.status !== 'success').length} Templates as Paused/Draft in "${bulkCategory}" (ड्राफ्ट सेव करें)`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* SUBTAB: ADD OR EDIT SINGLE TEMPLATE */}
            {(subTab === 'add' || subTab === 'edit') && (
              // ADD / EDIT TEMPLATE FORM
              <form onSubmit={handleSaveTemplate} className="space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                    {subTab === 'edit' ? 'Edit Template Details' : 'Upload New Template from Phone'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setSubTab('list')}
                    className="text-xs text-stone-400 hover:text-white"
                  >
                    Back to List
                  </button>
                </div>

                {/* Step 1: Input Type Selection (Crucial) */}
                <div className="space-y-1.5 p-3 rounded-2xl bg-stone-900/90 border border-white/10">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">1</span>
                      <span>User Input Type (What will user upload?)</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setTplInputType('IMAGE_ONLY')}
                      className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        tplInputType === 'IMAGE_ONLY'
                          ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white shadow-sm'
                          : 'bg-black/40 border-white/10 text-stone-400 hover:text-white'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4 mx-auto mb-1 text-amber-400" />
                      <span className="text-[11px] font-bold block">Photo Only</span>
                      <span className="text-[9px] text-stone-500 block">Requires Image</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTplInputType('VIDEO_ONLY')}
                      className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        tplInputType === 'VIDEO_ONLY'
                          ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white shadow-sm'
                          : 'bg-black/40 border-white/10 text-stone-400 hover:text-white'
                      }`}
                    >
                      <VideoIcon className="w-4 h-4 mx-auto mb-1 text-pink-400" />
                      <span className="text-[11px] font-bold block">Video Only</span>
                      <span className="text-[9px] text-stone-500 block">Requires Video</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTplInputType('IMAGE_OR_VIDEO')}
                      className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        tplInputType === 'IMAGE_OR_VIDEO'
                          ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white shadow-sm'
                          : 'bg-black/40 border-white/10 text-stone-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="w-4 h-4 mx-auto mb-1 text-emerald-400" />
                      <span className="text-[11px] font-bold block">Photo or Video</span>
                      <span className="text-[9px] text-stone-500 block">Accepts Both</span>
                    </button>
                  </div>
                </div>

                {/* Step 2: 3 Independent Template Media Assets (Face Thumbnail, BEFORE, AFTER & Auto-Cover) */}
                <div className="space-y-3.5 p-3.5 rounded-2xl bg-stone-900/90 border border-white/10">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">2</span>
                      <span>Template Media Assets (3 Independent Inputs)</span>
                    </label>
                    <span className="text-[10px] text-amber-300 font-medium">Face · Before · After</span>
                  </div>

                  {/* ASSET 1: Face Photo / Thumbnail (चेहरा थंबनेल) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-stone-200 flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-purple-400" />
                        <span>1. Face Photo / Thumbnail (चेहरा थंबनेल)</span>
                      </span>
                      <span className="text-[9px] text-stone-400">Optional · Face Portrait</span>
                    </div>

                    <input
                      ref={sampleFaceThumbnailFileRef}
                      type="file"
                      accept="image/*"
                      onChange={handleSampleFaceFileSelect}
                      className="hidden"
                    />

                    <div
                      onClick={() => sampleFaceThumbnailFileRef.current?.click()}
                      className="relative w-full h-24 rounded-xl border border-dashed border-white/20 hover:border-purple-400 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden group"
                    >
                      {tplSampleFaceThumbnail ? (
                        <div className="flex items-center gap-3 p-2 w-full h-full">
                          <img src={tplSampleFaceThumbnail} alt="Face Sample Thumbnail" className="w-20 h-full object-cover rounded-lg border border-purple-400/40" />
                          <div className="text-left flex-1 min-w-0">
                            <span className="text-xs font-bold text-white block">Face Thumbnail Configured</span>
                            <span className="text-[10px] text-purple-300 block">Click to replace</span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center text-center p-2">
                          <Upload className="w-5 h-5 text-purple-400 mb-1" />
                          <span className="text-xs font-semibold text-white">Upload Reference Face Thumbnail</span>
                          <span className="text-[9px] text-stone-400">Shown in customer Template Detail next to BEFORE/AFTER example</span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-xs font-bold text-white">
                        Replace Face Thumbnail
                      </div>
                    </div>
                    <p className="text-[9.5px] text-stone-400 leading-tight">
                      Admin example face. User Face photo will be used for actual AI generation.
                    </p>
                  </div>

                  {/* ASSET 2: BEFORE / Source Sample (बिफोर ओरिजिनल) */}
                  <div className="space-y-1.5 pt-2 border-t border-white/5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-stone-200 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                        <span>2. BEFORE / Source Sample (बिफोर ओरिजिनल)</span>
                      </span>
                      <span className="text-[9px] text-stone-400">Optional · Photo or Video</span>
                    </div>

                    <input
                      ref={sampleBeforeFileRef}
                      type="file"
                      accept="image/*,video/*"
                      onChange={handleSampleBeforeFileSelect}
                      className="hidden"
                    />

                    <div
                      onClick={() => sampleBeforeFileRef.current?.click()}
                      className="relative w-full h-24 rounded-xl border border-dashed border-white/20 hover:border-blue-400 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden group"
                    >
                      {tplSampleBefore ? (
                        <div className="flex items-center gap-3 p-2 w-full h-full">
                          {tplSampleBefore.endsWith('.mp4') || tplSampleBefore.startsWith('data:video/') ? (
                            <video src={tplSampleBefore} autoPlay loop muted playsInline className="w-24 h-full object-cover rounded-lg border border-blue-400/40" />
                          ) : (
                            <img src={tplSampleBefore} alt="Before Reference" className="w-20 h-full object-cover rounded-lg border border-blue-400/40" />
                          )}
                          <div className="text-left flex-1 min-w-0">
                            <span className="text-xs font-bold text-white block">BEFORE Sample Configured</span>
                            <span className="text-[10px] text-blue-300 block">Click to replace</span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center text-center p-2">
                          <Upload className="w-5 h-5 text-blue-400 mb-1" />
                          <span className="text-xs font-semibold text-white">Upload Original BEFORE Sample</span>
                          <span className="text-[9px] text-stone-400">Displayed on customer screen as the starting look</span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-xs font-bold text-white">
                        Replace BEFORE Sample
                      </div>
                    </div>
                    <p className="text-[9.5px] text-stone-400 leading-tight">
                      Shows the original scene/person before the AI transformation was applied.
                    </p>
                  </div>

                  {/* ASSET 3: AFTER / Sample Result (आफ्टर फाइनल रिजल्ट & ऑटो कवर) */}
                  <div className="space-y-1.5 pt-2 border-t border-white/5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-stone-200 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                        <span>3. AFTER / Sample Result (आफ्टर फाइनल रिजल्ट)</span>
                      </span>
                      <span className={`text-[9px] font-bold ${tplDetectedType === 'photo' && tplEngine !== 'SMART_TEMPLATE' ? 'text-emerald-400' : 'text-stone-400'}`}>
                        {tplDetectedType === 'photo' && tplEngine !== 'SMART_TEMPLATE'
                          ? 'Required · Auto-assigned as Cover Photo'
                          : 'Optional Demo · Poster/Cover used if uploaded'}
                      </span>
                    </div>

                    <input
                      ref={sampleResultFileRef}
                      type="file"
                      accept="image/*,video/*"
                      onChange={handleSampleResultFileSelect}
                      className="hidden"
                    />

                    <div
                      onClick={() => sampleResultFileRef.current?.click()}
                      className="relative w-full h-28 rounded-xl border-2 border-dashed border-emerald-500/40 hover:border-emerald-400 bg-black/50 flex items-center justify-center cursor-pointer overflow-hidden group shadow-inner"
                    >
                      {tplSampleResultPreview ? (
                        tplSampleResultPreview.endsWith('.mp4') || tplSampleResultPreview.startsWith('data:video/') ? (
                          <video src={tplSampleResultPreview} autoPlay loop muted playsInline className="w-full h-full object-cover" />
                        ) : (
                          <img src={tplSampleResultPreview} alt="Sample Result" className="w-full h-full object-cover" />
                        )
                      ) : (
                        <div className="flex flex-col items-center text-center p-2">
                          <Upload className="w-6 h-6 text-emerald-400 mb-1" />
                          <span className="text-xs font-bold text-white">Upload Final AFTER Sample</span>
                          <span className="text-[9.5px] text-stone-400">Acts as visual style target & automatically sets Cover Photo</span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-xs font-bold text-white">
                        Replace AFTER Sample
                      </div>
                    </div>

                    {tplSampleResultPreview && (
                      <div className="flex items-center gap-1.5 p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10.5px] font-medium">
                        <Check className="w-3.5 h-3.5 stroke-[3] text-emerald-400 shrink-0" />
                        <span>Reused automatically as Cover Photo (no second upload needed).</span>
                      </div>
                    )}
                  </div>

                  {/* Optional Custom Cover Override & Preview Media Accordion */}
                  <div className="pt-2 border-t border-white/5">
                    <button
                      type="button"
                      onClick={() => setShowCustomCoverOverride((prev) => !prev)}
                      className="text-[10.5px] font-semibold text-stone-400 hover:text-white flex items-center justify-between w-full p-1"
                    >
                      <span>Custom Cover Override or Preview Video (Optional)</span>
                      <span>{showCustomCoverOverride ? '▲ Hide' : '▼ Show'}</span>
                    </button>

                    {showCustomCoverOverride && (
                      <div className="space-y-3 pt-2">
                        {/* Custom Cover Photo Override */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-stone-300">Override Cover Photo</span>
                            <span className="text-[9px] text-stone-500">Only if different from AFTER</span>
                          </div>
                          <input
                            ref={coverFileRef}
                            type="file"
                            accept="image/*"
                            onChange={handleCoverFileSelect}
                            className="hidden"
                          />
                          <div
                            onClick={() => coverFileRef.current?.click()}
                            className="relative w-full h-20 rounded-xl border border-dashed border-white/15 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden"
                          >
                            {tplCoverPreview ? (
                              <img src={tplCoverPreview} alt="Cover Preview" className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-[10px] text-stone-400">Click to upload separate cover image</span>
                            )}
                          </div>
                        </div>

                        {/* Custom Cover Video (MP4) */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-stone-300">Cover Video (MP4)</span>
                            <span className="text-[9px] text-stone-500">Optional teaser video</span>
                          </div>
                          <input
                            ref={coverVideoFileRef}
                            type="file"
                            accept="video/*"
                            onChange={handleCoverVideoFileSelect}
                            className="hidden"
                          />
                          <div
                            onClick={() => coverVideoFileRef.current?.click()}
                            className="relative w-full h-20 rounded-xl border border-dashed border-white/15 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden"
                          >
                            {tplCoverVideoPreview ? (
                              <video src={tplCoverVideoPreview} autoPlay loop muted playsInline className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-[10px] text-stone-400">Click to upload cover video</span>
                            )}
                          </div>
                        </div>

                        {/* Custom Preview Media Override */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-stone-300">Override Preview Media (Video/Demo)</span>
                            <span className="text-[9px] text-stone-500">For video templates</span>
                          </div>
                          <input
                            ref={tplFileRef}
                            type="file"
                            accept="image/*,video/*"
                            onChange={handleTplFileSelect}
                            className="hidden"
                          />
                          <div
                            onClick={() => tplFileRef.current?.click()}
                            className="relative w-full h-20 rounded-xl border border-dashed border-white/15 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden"
                          >
                            {tplMediaPreview ? (
                              tplDetectedType === 'video' ? (
                                <video src={tplMediaPreview} autoPlay loop muted playsInline className="w-full h-full object-cover" />
                              ) : (
                                <img src={tplMediaPreview} alt="Preview" className="w-full h-full object-cover" />
                              )
                            ) : (
                              <span className="text-[10px] text-stone-400">Click to upload demo video</span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Step 3: Execution Recipe (AUTO Recommended + Collapsible Advanced Manual Override) */}
                <div className="space-y-3 p-3.5 rounded-2xl bg-[#14121a] border border-amber-500/30 shadow-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                    <label className="text-xs font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">3</span>
                      <span>Execution Recipe (AI Logic)</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTplRoutingMode('auto');
                          setShowManualOverride(false);
                          const inferredType: 'photo' | 'video' =
                            tplOperation === 'PHOTO_FACE_SWAP' || tplOperation === 'PHOTO_GENERATION' || tplOperation === 'PHOTO_EDIT' ? 'photo' : 'video';
                          fetchTemplateOperationRecommendation(tplOperation, inferredType, true);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                          tplRoutingMode === 'auto'
                            ? 'bg-emerald-500 text-stone-950 shadow-sm'
                            : 'bg-white/5 text-stone-300 hover:text-white border border-white/10'
                        }`}
                      >
                        AUTO (RECOMMENDED)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTplRoutingMode('manual');
                          setShowManualOverride(true);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                          tplRoutingMode === 'manual'
                            ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                            : 'bg-white/5 text-stone-400 hover:text-white border border-white/10'
                        }`}
                      >
                        Manual Override
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-stone-400 leading-snug">
                    <span className="text-stone-300 font-semibold">Execution Recipe:</span> यह तय करता है कि Template पर कौन-सा AI Operation चलेगा।{' '}
                    <span className="text-emerald-300/90 font-semibold">AUTO (RECOMMENDED):</span> सिस्टम अपने आप उपलब्ध जानकारी के आधार पर सही Provider और Model चुनता है।
                  </p>

                  {/* Operation Selector (Operation-First Auto Routing) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-stone-200">Intended Operation / Workflow</label>
                      {isLoadingAutoRec && (
                        <span className="text-[10px] text-amber-300 flex items-center gap-1">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          <span>Updating recommendation...</span>
                        </span>
                      )}
                    </div>
                    <select
                      value={tplOperation}
                      onChange={(e) => {
                        const op = e.target.value;
                        setTplOperation(op);
                        const inferredType: 'photo' | 'video' =
                          op === 'PHOTO_FACE_SWAP' || op === 'PHOTO_GENERATION' || op === 'PHOTO_EDIT' ? 'photo' : 'video';
                        if (tplRoutingMode === 'auto') {
                          fetchTemplateOperationRecommendation(op, inferredType, true);
                        } else {
                          fetchTemplateOperationRecommendation(op, inferredType, false);
                        }
                      }}
                      className="w-full px-3 py-2.5 rounded-xl bg-black border border-amber-500/30 text-white text-xs font-semibold focus:border-[#ff9f00] focus:outline-none"
                    >
                      <option value="PHOTO_FACE_SWAP">Main Photo Face Swap (WaveSpeed image-face-swap)</option>
                      <option value="PHOTO_GENERATION">Photo Portrait / Style Generation (Gemini Photo)</option>
                      <option value="PHOTO_EDIT">Photo Editing & Retouching</option>
                      <option value="MOTION_TRANSFER">Video Motion Transfer / Dance / FaceSwap</option>
                      <option value="VIDEO_FACE_REPLACEMENT">Video Face Replacement</option>
                      <option value="OBJECT_SWAP">Video Object / Outfit Replacement</option>
                      <option value="SMART_CANVAS">Smart Canvas Frame Render (Local FFmpeg/Resvg)</option>
                    </select>
                  </div>

                  {/* WaveSpeed Image Face Swap Note & Admin Face Target Mapping (Single & Couple Person A/B) */}
                  {tplDetectedType === 'photo' && (tplOperation === 'PHOTO_FACE_SWAP' || recipeModel === 'wavespeed-ai/image-face-swap') && (
                    <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-2.5">
                      <p className="text-[11px] text-cyan-200 leading-snug">
                        WaveSpeed Face Swap automatically processes the selected Base Template and Customer Face Photo. Natural-language Prompt is not supported by this model.
                      </p>
                      {tplCategory === 'Couple' ? (
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold text-white">Couple Two-Pass Target Mapping (Person A → Pass 1, Person B → Pass 2)</p>
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            <div>
                              <label className="text-[10px] text-stone-400 block">Person A Index</label>
                              <input
                                type="number"
                                min={0}
                                value={tplCouplePersonAIndex}
                                onChange={(e) => setTplCouplePersonAIndex(Math.max(0, parseInt(e.target.value, 10) || 0))}
                                className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-stone-400 block">Person A Gender</label>
                              <select
                                value={tplCouplePersonAGender}
                                onChange={(e) => setTplCouplePersonAGender(e.target.value as any)}
                                className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white"
                              >
                                <option value="male">male</option>
                                <option value="female">female</option>
                                <option value="all">all</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] text-stone-400 block">Person B Index</label>
                              <input
                                type="number"
                                min={0}
                                value={tplCouplePersonBIndex}
                                onChange={(e) => setTplCouplePersonBIndex(Math.max(0, parseInt(e.target.value, 10) || 0))}
                                className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-stone-400 block">Person B Gender</label>
                              <select
                                value={tplCouplePersonBGender}
                                onChange={(e) => setTplCouplePersonBGender(e.target.value as any)}
                                className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white"
                              >
                                <option value="female">female</option>
                                <option value="male">male</option>
                                <option value="all">all</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] text-stone-400 block">Face Count</label>
                              <input
                                type="number"
                                min={2}
                                value={tplCoupleFaceCount}
                                onChange={(e) => setTplCoupleFaceCount(Math.max(2, parseInt(e.target.value, 10) || 2))}
                                className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white font-mono"
                              />
                            </div>
                          </div>
                          <p className="text-[10px] text-stone-400">
                            Published estimate: ~$0.02 (2 sequential runs). Availability is controlled directly by your Active Live / Publish toggle.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-stone-400 block">Target Face Index</label>
                            <input
                              type="number"
                              min={0}
                              value={tplSingleTargetIndex}
                              onChange={(e) => setTplSingleTargetIndex(Math.max(0, parseInt(e.target.value, 10) || 0))}
                              className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-stone-400 block">Target Gender</label>
                            <select
                              value={tplSingleTargetGender}
                              onChange={(e) => setTplSingleTargetGender(e.target.value as any)}
                              className="w-full px-2 py-1 rounded bg-black border border-white/15 text-xs text-white"
                            >
                              <option value="all">all</option>
                              <option value="male">male</option>
                              <option value="female">female</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Recommended Model & Smart Media Auto-Detect Banner */}
                  {(() => {
                    const fallbackPricing = resolveAuthoritativeTemplatePricing({
                      modelId: recipeModel,
                      type: tplDetectedType,
                      engine: tplEngine,
                      resolution: tplResolutionLabel,
                      durationSeconds: tplDurationSeconds,
                      fallbackProviderCostUsd: tplCostUsd
                    });
                    const displayModelLabel = autoRecPreview?.modelLabel || recipeModel;
                    const displayCredits =
                      tplRoutingMode === 'auto' && autoRecPreview?.indicativeCredits !== null && autoRecPreview?.indicativeCredits !== undefined
                        ? autoRecPreview.indicativeCredits
                        : fallbackPricing.creditCost;
                    const hasAnalyzableMedia = Boolean(
                      lastAnalyzedPayloadRef.current ||
                        tplSampleResultPreview ||
                        tplCoverPreview ||
                        (tplMediaPreview && !tplMediaPreview.startsWith('data:video/') && !tplMediaPreview.endsWith('.mp4'))
                    );

                    return (
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="text-[11px] font-black text-emerald-300">
                              {tplRoutingMode === 'auto' ? 'Recommended Model:' : 'Manual Model Active:'}
                            </span>
                            <code className="text-[11px] font-mono text-white bg-black/40 px-2 py-0.5 rounded border border-white/10">
                              {displayModelLabel}
                            </code>
                            {smartAnalysisStatus === 'analyzing' ? (
                              <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[10px] font-bold flex items-center gap-1">
                                <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                                <span>Analyzing Media...</span>
                              </span>
                            ) : smartAnalysisStatus === 'analyzed' ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                                Smart AI Analyzed
                              </span>
                            ) : tplRoutingMode === 'auto' ? (
                              <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-stone-200 text-[10px] font-semibold">
                                {tplDetectedType === 'photo' ? 'WaveSpeed Photo Default' : 'Video Registry Default'}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {hasAnalyzableMedia && (
                              <button
                                type="button"
                                disabled={smartAnalysisStatus === 'analyzing'}
                                onClick={() => void reanalyzeCurrentTemplateMedia()}
                                className="px-2 py-0.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                              >
                                <Sparkles className="w-2.5 h-2.5" />
                                <span>{smartAnalysisStatus === 'analyzing' ? 'Scanning...' : 'Re-analyze Media'}</span>
                              </button>
                            )}
                            <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[10px] font-black">
                              ≈ {displayCredits} Credits (Auto Pricing)
                            </span>
                          </div>
                        </div>

                        {/* Smart Detected Summary Chips */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-stone-200 font-semibold">
                            Type: {tplDetectedType === 'video' ? 'Video' : 'Photo'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-stone-200 font-semibold">
                            Provider: {autoRecPreview?.provider || recipeProvider}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-stone-200 font-semibold">
                            Ratio: {tplAspectRatio}
                          </span>
                          {tplDetectedType === 'video' && tplDurationSeconds && (
                            <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-stone-200 font-semibold">
                              Duration: {tplDurationSeconds}s
                            </span>
                          )}
                          {smartAnalysis?.source === 'gemini_vision' && (
                            <>
                              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-cyan-200 font-semibold">
                                {smartAnalysis.isCouple
                                  ? `Couple (${smartAnalysis.personCount || 2} faces)`
                                  : `Single${smartAnalysis.singleTarget?.targetGender && smartAnalysis.singleTarget.targetGender !== 'all' ? ` · ${smartAnalysis.singleTarget.targetGender}` : ''}`}
                              </span>
                              {smartAnalysis.suggestedCategory && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200 font-semibold">
                                  Category: {smartAnalysis.suggestedCategory}
                                </span>
                              )}
                            </>
                          )}
                        </div>

                        <p className="text-[10.5px] text-stone-300 leading-relaxed">
                          {smartAnalysis?.reasoning ||
                            autoRecPreview?.reason ||
                            (tplDetectedType === 'photo'
                              ? 'Photo templates default to WaveSpeed Image Face Swap (no prompt needed). Switch to Manual Override anytime if you want Gemini or another workflow.'
                              : 'Selected automatically from MODEL_REGISTRY for best quality and lowest verified generation cost.')}
                        </p>

                        {smartAnalysis?.source === 'gemini_vision' && (smartAnalysis.title || smartAnalysis.description || (smartAnalysis.tags && smartAnalysis.tags.length > 0)) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10 text-[10px] text-stone-300">
                            <span className="truncate">
                              AI Suggested: <strong className="text-white">{smartAnalysis.title || tplTitle}</strong>
                              {smartAnalysis.suggestedCategory ? ` · ${smartAnalysis.suggestedCategory}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                applySmartAnalysisMetadata(smartAnalysis, true);
                                showNotification('AI media suggestions applied to Title, Description, Tags & Category.');
                              }}
                              className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-bold cursor-pointer shrink-0"
                            >
                              Apply AI Text &amp; Category
                            </button>
                          </div>
                        )}

                        {smartAnalysisError && (
                          <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 text-[10px] flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span>{smartAnalysisError}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Import Alert Notice (If provider model needs manual recipe setup) */}
                  {importNotice && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-semibold flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                      <span>{importNotice}</span>
                    </div>
                  )}

                  {/* Collapsible Advanced Manual Override (Recipe JSON, Presets, Provider/Model/Workflow) */}
                  <div className="rounded-xl bg-black/40 border border-white/10 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowManualOverride((prev) => !prev)}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-[11px] font-bold text-stone-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Advanced Manual Override (Provider, Model, Workflow &amp; JSON)</span>
                      </span>
                      <span className="text-[10px] text-stone-400">{showManualOverride ? '▲ Hide' : '▼ Show'}</span>
                    </button>

                    {showManualOverride && (
                      <div className="p-3 pt-2 border-t border-white/10 space-y-3">
                        {/* RECIPE JSON INTEGRATION: Upload JSON or Paste JSON */}
                        <div className="p-2.5 rounded-xl bg-black/40 border border-white/10 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-stone-300 flex items-center gap-1.5">
                              <Sliders className="w-3.5 h-3.5 text-[#ff9f00]" />
                              <span>Recipe JSON Import</span>
                            </span>
                            <span className="text-[9px] text-stone-500">Direct Configuration</span>
                          </div>

                          <input
                            ref={recipeJsonFileRef}
                            type="file"
                            accept=".json,application/json"
                            onChange={handleUploadRecipeJson}
                            className="hidden"
                          />

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => recipeJsonFileRef.current?.click()}
                              className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5 text-[#ff9f00]" />
                              <span>Upload Recipe JSON</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setShowPasteJsonModal(true)}
                              className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-cyan-400" />
                              <span>Paste Recipe JSON</span>
                            </button>
                          </div>
                        </div>

                        {/* 1-Tap Reusable Presets */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-bold text-stone-300">Quick Recipe Presets (1-Click)</label>
                            <span className="text-[9.5px] text-amber-300/90 font-semibold">Omni 1.2 = Evaluation-Only</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setTplRoutingMode('manual');
                                applyRecipePreset('gemini_photo');
                              }}
                              className={`p-2 rounded-xl border text-left text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                                recipePreset === 'gemini_photo'
                                  ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white'
                                  : 'bg-black/30 border-white/10 text-stone-400 hover:text-white'
                              }`}
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <div className="truncate">
                                <span>Gemini Photo</span>
                                <span className="text-[9px] text-stone-400 block font-normal truncate">3.1 Flash Lite Image</span>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setTplRoutingMode('manual');
                                applyRecipePreset('higgsfield_motion');
                              }}
                              className={`p-2 rounded-xl border text-left text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                                recipePreset === 'higgsfield_motion'
                                  ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white'
                                  : 'bg-black/30 border-white/10 text-stone-400 hover:text-white'
                              }`}
                            >
                              <Zap className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                              <div className="truncate">
                                <span>Higgsfield Motion</span>
                                <span className="text-[9px] text-stone-400 block font-normal truncate">480p · 4s · Motion</span>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setTplRoutingMode('manual');
                                applyRecipePreset('higgsfield_object_swap');
                              }}
                              className={`p-2 rounded-xl border text-left text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                                recipePreset === 'higgsfield_object_swap'
                                  ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white'
                                  : 'bg-black/30 border-white/10 text-stone-400 hover:text-white'
                              }`}
                            >
                              <Wand2 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                              <div className="truncate">
                                <span>Higgsfield Object Swap</span>
                                <span className="text-[9px] text-stone-400 block font-normal truncate">720p · 4s · Replace</span>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setTplRoutingMode('manual');
                                applyRecipePreset('smart_canvas');
                              }}
                              className={`p-2 rounded-xl border text-left text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                                recipePreset === 'smart_canvas'
                                  ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white'
                                  : 'bg-black/30 border-white/10 text-stone-400 hover:text-white'
                              }`}
                            >
                              <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                              <div className="truncate">
                                <span>Smart Canvas</span>
                                <span className="text-[9px] text-stone-400 block font-normal truncate">Local Resvg + FFmpeg</span>
                              </div>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setTplRoutingMode('manual');
                              applyRecipePreset('custom');
                            }}
                            className={`w-full p-2 rounded-xl border text-left text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                              recipePreset === 'custom'
                                ? 'bg-[#ff9f00]/20 border-[#ff9f00] text-white'
                                : 'bg-black/30 border-white/10 text-stone-400 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <Sliders className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                              <span>Custom Override (Preserve Existing Config)</span>
                            </div>
                            <span className="text-[9px] text-stone-400 font-normal">Advanced</span>
                          </button>
                        </div>

                        {/* Provider, Model & Workflow (Registry-Driven Cascading Selectors + Custom Override) */}
                        {(() => {
                          const providerOptions = getRegistryProviderOptions({ includeEvaluationOnly: true });
                          const normalizedProvKey =
                            recipeProvider === 'google_veo' || (recipeProvider === 'gemini' && recipeModel.includes('omni'))
                              ? 'google_omni'
                              : recipeProvider;
                          const modelsForProvider = getRegistryModelsForProvider(normalizedProvKey, { includeEvaluationOnly: true });
                          const activeModelEntry = getRegisteredModelEntry(recipeModel);
                          const workflowsForModel = activeModelEntry ? getRegistryWorkflowsForModel(activeModelEntry.modelId) : [];
                          const isKnownWorkflow = workflowsForModel.some(
                            (w) => w.workflow.toLowerCase() === recipeWorkflow.toLowerCase()
                          );
                          const liveCap = resolveTemplateCapability({
                            type: tplDetectedType,
                            engine: tplEngine,
                            provider: recipeProvider,
                            model: recipeModel,
                            workflow: recipeWorkflow,
                            inputType: tplInputType,
                            requiredInputs: tplRequiredInputs
                          });

                          const isCustomOverrideMode = recipePreset === 'custom' || liveCap.isLegacyCustomOverride;
                          const editKindLabel =
                            liveCap.iterativeEditKind === 'true_output_edit'
                              ? 'True Output Photo Edit'
                              : liveCap.iterativeEditKind === 'instruction_rerender'
                              ? 'Video Instruction Re-Render'
                              : liveCap.iterativeEditKind === 'caption_rerender'
                              ? 'Caption Text Re-Render'
                              : 'No Iterative Edit';

                          return (
                            <div className="space-y-2.5">
                              {isCustomOverrideMode && (
                                <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-[10.5px] text-cyan-200 flex items-center justify-between gap-2">
                                  <span>
                                    <strong>Custom Override Active:</strong> Legacy or custom provider/model/workflow fields are preserved intact without registry restrictions.
                                  </span>
                                </div>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="text-[11px] font-bold text-stone-300">AI / Render Provider</label>
                                  {isCustomOverrideMode && !providerOptions.some((p) => p.provider === normalizedProvKey) ? (
                                    <input
                                      type="text"
                                      value={recipeProvider}
                                      onChange={(e) => {
                                        setTplRoutingMode('manual');
                                        setRecipeProvider(e.target.value);
                                      }}
                                      placeholder="e.g. gemini or custom provider"
                                      className="w-full mt-1 px-3 py-2 rounded-xl bg-black border border-cyan-500/40 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                                    />
                                  ) : (
                                    <select
                                      value={normalizedProvKey}
                                      onChange={(e) => {
                                        setTplRoutingMode('manual');
                                        const nextProvider = e.target.value;
                                        setRecipeProvider(nextProvider);
                                        if (nextProvider === 'smart_template') {
                                          setTplEngine('SMART_TEMPLATE');
                                        } else {
                                          setTplEngine('AI_GENERATION');
                                        }
                                        if (recipePreset !== 'custom') {
                                          const nextModels = getRegistryModelsForProvider(nextProvider, { includeEvaluationOnly: true });
                                          const firstModel = nextModels[0];
                                          if (firstModel) {
                                            setRecipeModel(firstModel.modelId);
                                            const firstWf = firstModel.supportedWorkflows[0];
                                            if (firstWf) {
                                              setRecipeWorkflow(firstWf.workflow);
                                              const nextType = firstWf.templateTypes[0] || 'photo';
                                              setTplDetectedType(nextType);
                                              setTplResolutionLabel(firstModel.appDefaultResolution || (nextType === 'video' ? '720p' : '1080p'));
                                              setTplDurationSeconds(nextType === 'video' ? (firstModel.appDefaultDurationSeconds || 4) : undefined);
                                            }
                                            setTplCostUsd(
                                              firstModel.publishedPerImageUsd ??
                                                resolveAuthoritativeTemplatePricing({
                                                  modelId: firstModel.modelId,
                                                  type: firstModel.templateTypes[0] || 'photo',
                                                  engine: nextProvider === 'smart_template' ? 'SMART_TEMPLATE' : 'AI_GENERATION'
                                                }).providerCostUsd
                                            );
                                          }
                                        }
                                      }}
                                      className="w-full mt-1 px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                                    >
                                      {providerOptions.map((p) => (
                                        <option key={p.provider} value={p.provider}>
                                          {p.providerLabel}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                <div>
                                  <label className="text-[11px] font-bold text-stone-300">Model Name</label>
                                  {isCustomOverrideMode || modelsForProvider.length === 0 ? (
                                    <input
                                      type="text"
                                      value={recipeModel}
                                      onChange={(e) => {
                                        setTplRoutingMode('manual');
                                        setRecipeModel(e.target.value);
                                      }}
                                      placeholder="e.g. gemini-3.1-flash-lite-image"
                                      className="w-full mt-1 px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none font-mono"
                                    />
                                  ) : (
                                    <select
                                      value={activeModelEntry && modelsForProvider.some((m) => m.modelId === activeModelEntry.modelId) ? activeModelEntry.modelId : recipeModel}
                                      onChange={(e) => {
                                        setTplRoutingMode('manual');
                                        const nextModelId = e.target.value;
                                        setRecipeModel(nextModelId);
                                        const nextEntry = getRegisteredModelEntry(nextModelId);
                                        if (nextEntry) {
                                          const nextWf = nextEntry.supportedWorkflows[0];
                                          if (nextWf && (!nextEntry.allowCustomStyleWorkflows || isKnownWorkflow || !recipeWorkflow)) {
                                            setRecipeWorkflow(nextWf.workflow);
                                          }
                                          const nextType = nextEntry.templateTypes[0] || 'photo';
                                          setTplDetectedType(nextType);
                                          setTplResolutionLabel(nextEntry.appDefaultResolution || (nextType === 'video' ? '720p' : '1080p'));
                                          setTplDurationSeconds(nextType === 'video' ? (nextEntry.appDefaultDurationSeconds || 4) : undefined);
                                          if (nextEntry.publishedPerImageUsd !== undefined) {
                                            setTplCostUsd(nextEntry.publishedPerImageUsd);
                                          }
                                        }
                                      }}
                                      className="w-full mt-1 px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none font-mono"
                                    >
                                      {modelsForProvider.map((m) => (
                                        <option key={m.modelId} value={m.modelId}>
                                          {m.modelLabel || m.modelId}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                              </div>

                              {(tplEngine === 'SMART_TEMPLATE' || recipeProvider === 'smart_template') ? (
                                <div>
                                  <label className="text-[11px] font-bold text-sky-300 block mb-1">
                                    Smart Canvas Workflow (All Native Registry Workflows)
                                  </label>
                                  <select
                                    value={SMART_CANVAS_WORKFLOW_OPTIONS.some((w) => w.value === recipeWorkflow) ? recipeWorkflow : SMART_CANVAS_WORKFLOW_OPTIONS[0]?.value || recipeWorkflow}
                                    onChange={(e) => {
                                      setTplRoutingMode('manual');
                                      const wf = e.target.value;
                                      setRecipeWorkflow(wf);
                                      const matched = SMART_CANVAS_WORKFLOW_OPTIONS.find((w) => w.value === wf);
                                      if (matched) {
                                        setTplDetectedType(matched.type);
                                        setTplDurationSeconds(matched.type === 'video' ? 5 : undefined);
                                        setTplResolutionLabel(matched.type === 'video' ? '720p' : '1080p');
                                      }
                                    }}
                                    className="w-full px-3 py-2 rounded-xl bg-black border border-sky-500/40 text-white text-xs focus:border-sky-400 focus:outline-none"
                                  >
                                    {SMART_CANVAS_WORKFLOW_OPTIONS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                    {!SMART_CANVAS_WORKFLOW_OPTIONS.some((w) => w.value === recipeWorkflow) && recipeWorkflow && (
                                      <option value={recipeWorkflow}>{recipeWorkflow} (Custom)</option>
                                    )}
                                  </select>
                                </div>
                              ) : !isCustomOverrideMode && workflowsForModel.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <div>
                                    <label className="text-[11px] font-bold text-stone-300 block mb-1">
                                      Supported Workflow
                                    </label>
                                    <select
                                      value={isKnownWorkflow ? workflowsForModel.find((w) => w.workflow.toLowerCase() === recipeWorkflow.toLowerCase())?.workflow : '__custom_style__'}
                                      onChange={(e) => {
                                        setTplRoutingMode('manual');
                                        const val = e.target.value;
                                        if (val === '__custom_style__') {
                                          if (isKnownWorkflow) setRecipeWorkflow('custom-style-workflow');
                                          return;
                                        }
                                        setRecipeWorkflow(val);
                                        const wfSpec = workflowsForModel.find((w) => w.workflow === val);
                                        if (wfSpec) {
                                          const nextType = wfSpec.templateTypes[0] || tplDetectedType;
                                          setTplDetectedType(nextType);
                                          if (wfSpec.defaultInputType) setTplInputType(wfSpec.defaultInputType);
                                        }
                                      }}
                                      className="w-full px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                                    >
                                      {workflowsForModel.map((wf) => (
                                        <option key={wf.workflow} value={wf.workflow}>
                                          {wf.workflowLabel}
                                        </option>
                                      ))}
                                      {activeModelEntry?.allowCustomStyleWorkflows && (
                                        <option value="__custom_style__">Custom Style Workflow Slug</option>
                                      )}
                                    </select>
                                  </div>
                                  {activeModelEntry?.allowCustomStyleWorkflows && !isKnownWorkflow && (
                                    <div>
                                      <label className="text-[11px] font-bold text-stone-300 block mb-1">
                                        Style Workflow Slug
                                      </label>
                                      <input
                                        type="text"
                                        value={recipeWorkflow}
                                        onChange={(e) => {
                                          setTplRoutingMode('manual');
                                          setRecipeWorkflow(e.target.value);
                                        }}
                                        placeholder="e.g. neural-portrait-studio"
                                        className="w-full px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs font-mono focus:border-[#ff9f00] focus:outline-none"
                                      />
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div>
                                  <label className="text-[11px] font-bold text-stone-300 block mb-1">
                                    Execution Workflow Identifier
                                  </label>
                                  <input
                                    type="text"
                                    value={recipeWorkflow}
                                    onChange={(e) => {
                                      setTplRoutingMode('manual');
                                      setRecipeWorkflow(e.target.value);
                                    }}
                                    placeholder="e.g. PHOTO_GENERATION or MOTION_TRANSFER"
                                    className="w-full px-3 py-2 rounded-xl bg-black border border-white/10 text-white text-xs font-mono focus:border-[#ff9f00] focus:outline-none"
                                  />
                                </div>
                              )}

                              <div className="px-2.5 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-[10px] text-stone-300 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                  <span>Adapter: <strong className="text-amber-300">{liveCap.adapter}</strong></span>
                                  <span>Input Modality: <strong className="text-cyan-300">{tplInputType}</strong></span>
                                  <span>Output Modality: <strong className={tplDetectedType === 'video' ? 'text-pink-300' : 'text-emerald-300'}>{tplDetectedType.toUpperCase()}</strong></span>
                                  <span>Edit Mode: <strong className="text-sky-300">{editKindLabel}</strong></span>
                                  <span>Quote: <strong className="text-emerald-300">{liveCap.quoteVerificationMode}</strong></span>
                                </div>
                                {isCustomOverrideMode && (
                                  <div className="flex items-center gap-1">
                                    {(['photo', 'video'] as const).map((m) => (
                                      <button
                                        key={m}
                                        type="button"
                                        onClick={() => setTplDetectedType(m)}
                                        className={`px-2 py-0.5 rounded font-bold uppercase text-[9.5px] cursor-pointer ${
                                          tplDetectedType === m ? 'bg-amber-400 text-stone-950' : 'bg-white/5 text-stone-400 hover:text-white'
                                        }`}
                                      >
                                        Out: {m}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>

                  {recipeModel.includes('omni') && (
                    <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10.5px] text-amber-200 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Evaluation-Only Notice:</strong> <code>gemini-omni-1.2-flash</code> is Owner evaluation-only and blocked for regular customer runs. Choose Gemini Photo, Higgsfield Motion/Object Swap, or Smart Canvas for live customer templates.
                      </span>
                    </div>
                  )}

                  {/* Master AI Prompt (collapsed as Legacy/Optional for WaveSpeed Photo Face Swap templates) */}
                  {(() => {
                    const wfUpper = recipeWorkflow.toUpperCase();
                    const modelLower = recipeModel.toLowerCase();
                    const isExplicitWaveSpeedPhoto =
                      tplDetectedType === 'photo' &&
                      tplEngine !== 'SMART_TEMPLATE' &&
                      (tplOperation === 'PHOTO_FACE_SWAP' ||
                        wfUpper === 'PHOTO_FACE_SWAP' ||
                        recipeProvider === 'wavespeed' ||
                        modelLower === 'wavespeed-ai/image-face-swap');
                    const isAutoWaveSpeedMainPhoto =
                      tplDetectedType === 'photo' &&
                      tplEngine !== 'SMART_TEMPLATE' &&
                      tplOperation === 'PHOTO_GENERATION' &&
                      recipeProvider === 'gemini' &&
                      modelLower !== 'academia-v1' &&
                      modelLower !== 'film-grain-engine' &&
                      !['NEURAL-PORTRAIT-STUDIO', 'DARK-ACADEMIA-MOOD', 'RETRO-POLAROID-WARM'].includes(wfUpper);

                    if (isExplicitWaveSpeedPhoto || isAutoWaveSpeedMainPhoto) {
                      return (
                        <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/25 space-y-2">
                          <p className="text-[11px] text-cyan-200 leading-snug">
                            {isExplicitWaveSpeedPhoto
                              ? 'ℹ️ Prompt की ज़रूरत नहीं: WaveSpeed Image Face Swap केवल Base Template Photo और Customer Face Photo लेता है — Global या Recipe Prompt नहीं भेजा जाता।'
                              : 'ℹ️ Prompt की ज़रूरत नहीं: Normal Photo Templates Main Gallery में server द्वारा WaveSpeed Image Face Swap से चलाए जाते हैं — Global या Recipe Prompt नहीं भेजा जाता।'}
                          </p>
                          <details className="group">
                            <summary className="text-[10px] font-semibold text-stone-400 hover:text-stone-200 cursor-pointer select-none list-none flex items-center gap-1">
                              <span className="transition-transform group-open:rotate-90">▸</span>
                              <span>Optional: Legacy / Future Compatibility Master Recipe Prompt (WaveSpeed इसे भेजता नहीं है)</span>
                            </summary>
                            <textarea
                              value={recipePrompt}
                              onChange={(e) => setRecipePrompt(e.target.value)}
                              placeholder="Optional — only kept for legacy / future non-WaveSpeed workflows..."
                              rows={2}
                              className="w-full mt-2 p-2.5 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none resize-none leading-relaxed"
                            />
                          </details>
                        </div>
                      );
                    }

                    return (
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-stone-300">Master Recipe Prompt</label>
                          <span className="text-[10px] text-stone-500">Defines the visual aesthetic</span>
                        </div>
                        <textarea
                          value={recipePrompt}
                          onChange={(e) => setRecipePrompt(e.target.value)}
                          placeholder="e.g. Cinematic slow-motion portrait with dramatic golden hour lighting, lens flare, 4k ultra-detailed..."
                          rows={3}
                          className="w-full mt-1 p-2.5 rounded-xl bg-black border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none resize-none leading-relaxed"
                        />
                      </div>
                    );
                  })()}

                  {/* Driving / Reference Video (Crucial Separation from Preview) */}
                  <div className="p-2.5 rounded-xl bg-black/60 border border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-stone-200 flex items-center gap-1.5">
                        <VideoIcon className="w-3.5 h-3.5 text-pink-400" />
                        <span>Reference / Driving Video (TEMPLATE_DRIVING_VIDEO)</span>
                      </label>
                      <span className={`text-[9px] font-bold ${tplDetectedType === 'video' && (recipeProvider === 'higgsfield' || ['MOTION_TRANSFER', 'VIDEO_FACE_REPLACEMENT', 'OBJECT_SWAP'].includes(recipeWorkflow.toUpperCase())) ? 'text-amber-300' : 'text-stone-400'}`}>
                        {tplDetectedType === 'video' && (recipeProvider === 'higgsfield' || ['MOTION_TRANSFER', 'VIDEO_FACE_REPLACEMENT', 'OBJECT_SWAP'].includes(recipeWorkflow.toUpperCase()))
                          ? 'Required for Video / FaceSwap'
                          : 'Optional unless Motion/FaceSwap'}
                      </span>
                    </div>

                    <p className="text-[10px] text-stone-400 leading-normal">
                      अगर इस टेम्पलेट में user की फ़ोटो को किसी specific डांस या मोशन वीडियो पर animate करना है, तो वह driving वीडियो यहाँ डालें। यह demo preview से अलग है।
                    </p>

                    <input
                      ref={drivingFileRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm"
                      onChange={handleDrivingFileSelect}
                      className="hidden"
                    />

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={recipeDrivingVideoUrl}
                        onChange={(e) => setRecipeDrivingVideoUrl(e.target.value)}
                        placeholder="https://... driving video URL (or upload from device)"
                        className="flex-1 px-3 py-2 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => drivingFileRef.current?.click()}
                        className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold shrink-0 transition-colors cursor-pointer"
                      >
                        Upload Video
                      </button>
                    </div>

                    {(recipeDrivingVideoPreview || recipeDrivingVideoUrl) && (
                      <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between text-[11px] text-emerald-300">
                        <span className="flex items-center gap-1.5 truncate">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                          <span>Driving Video Attached</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setRecipeDrivingVideoPreview('');
                            setRecipeDrivingVideoUrl('');
                          }}
                          className="text-[10px] text-stone-400 hover:text-white underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Per-Template Customer Customization Options (Optional, Max 5, Capability-Filtered) */}
                  {(() => {
                    const candidateTplContext = {
                      type: tplDetectedType,
                      engine: tplEngine,
                      provider: recipeProvider,
                      model: recipeModel,
                      workflow: recipeWorkflow,
                      inputType: tplInputType,
                      title: tplTitle,
                      description: tplDescription,
                      category: tplCategory,
                      recipe: {
                        provider: recipeProvider,
                        model: recipeModel,
                        engine: tplEngine,
                        workflow: recipeWorkflow,
                        inputType: tplInputType,
                        prompt: recipePrompt
                      }
                    } as Partial<Template>;
                    const allowedCaps = getAllowedCustomOptionCapabilities(candidateTplContext);
                    const handleSuggestLocalDrafts = () => {
                      const drafts = generateLocalCustomOptionDrafts(candidateTplContext).filter(
                        (d) => !tplCustomOptions.some((existingOpt) => existingOpt.id === d.id)
                      );
                      setCustomOptionDrafts(drafts);
                      setCustomOptionsError(
                        drafts.length === 0
                          ? 'No additional unused local draft suggestions match this template capability.'
                          : null
                      );
                    };
                    const handleApproveDraft = (draft: CustomOptionDraft) => {
                      if (tplCustomOptions.length >= MAX_CUSTOM_OPTIONS_PER_TEMPLATE) {
                        setCustomOptionsError(
                          `Maximum ${MAX_CUSTOM_OPTIONS_PER_TEMPLATE} options allowed per template. Remove one before approving another.`
                        );
                        return;
                      }
                      const { isDraft: _isDraft, draftReasonHi: _reason, ...cleanOpt } = draft;
                      const candidateList = [...tplCustomOptions, cleanOpt];
                      const check = validateAndSanitizeTemplateCustomOptions(candidateList, candidateTplContext);
                      if (!check.ok) {
                        setCustomOptionsError(check.error);
                        return;
                      }
                      setTplCustomOptions(check.options);
                      setCustomOptionDrafts((prev) => prev.filter((d) => d.id !== draft.id));
                      setCustomOptionsError(null);
                    };
                    const handleAddBlankOption = () => {
                      if (tplCustomOptions.length >= MAX_CUSTOM_OPTIONS_PER_TEMPLATE) {
                        setCustomOptionsError(`Maximum ${MAX_CUSTOM_OPTIONS_PER_TEMPLATE} options allowed per template.`);
                        return;
                      }
                      const defaultCap: TemplateCustomOptionCapability = allowedCaps[0] || 'visual_edit';
                      const nextIdx = tplCustomOptions.length + 1;
                      const newOpt: TemplateCustomOption = {
                        id: `custom_opt_${Date.now().toString(36).slice(-4)}_${nextIdx}`,
                        labelHi: '',
                        labelEn: '',
                        promptDirectiveEn: '',
                        capability: defaultCap,
                        enabled: true
                      };
                      setTplCustomOptions((prev) => [...prev, newOpt]);
                      setCustomOptionsError(null);
                    };

                    return (
                      <div className="mt-3 pt-3 border-t border-white/10 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <label className="text-[11px] font-bold text-amber-200 flex items-center gap-1.5">
                              <Sliders className="w-3.5 h-3.5 text-amber-400" />
                              <span>Customer Quick Options (Optional · {tplCustomOptions.length}/{MAX_CUSTOM_OPTIONS_PER_TEMPLATE})</span>
                            </label>
                            <p className="text-[10px] text-stone-400 mt-0.5">
                              {allowedCaps.length > 0
                                ? `Allowed for this model: ${allowedCaps.map((c) => CAPABILITY_LABELS[c]?.labelEn || c).join(', ')}`
                                : 'Current model/workflow has no editable customer option capabilities.'}
                            </p>
                          </div>
                          {allowedCaps.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleSuggestLocalDrafts}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[10px] font-bold cursor-pointer"
                              >
                                Suggest Drafts (Local)
                              </button>
                              <button
                                type="button"
                                onClick={handleAddBlankOption}
                                disabled={tplCustomOptions.length >= MAX_CUSTOM_OPTIONS_PER_TEMPLATE}
                                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-white text-[10px] font-bold cursor-pointer"
                              >
                                + Add Option
                              </button>
                            </div>
                          )}
                        </div>

                        {customOptionsError && (
                          <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200">
                            {customOptionsError}
                          </div>
                        )}

                        {customOptionDrafts.length > 0 && (
                          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-bold text-amber-200 uppercase tracking-wider">
                                Zero-Cost Local Drafts (Owner Approval Required)
                              </span>
                              <button
                                type="button"
                                onClick={() => setCustomOptionDrafts([])}
                                className="text-[10px] text-stone-400 hover:text-white cursor-pointer"
                              >
                                Dismiss All
                              </button>
                            </div>
                            <div className="space-y-1.5">
                              {customOptionDrafts.map((draft) => (
                                <div key={draft.id} className="p-2 rounded-lg bg-black/40 border border-white/10 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-[11px] font-bold text-white truncate">
                                      {draft.labelEn} · <span className="text-amber-300">{draft.labelHi}</span>
                                    </div>
                                    <div className="text-[10px] text-stone-400 truncate">{draft.promptDirectiveEn}</div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleApproveDraft(draft)}
                                      className="px-2 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30 text-[10px] font-bold cursor-pointer"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setCustomOptionDrafts((prev) => prev.filter((d) => d.id !== draft.id))}
                                      className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 text-stone-400 text-[10px] cursor-pointer"
                                    >
                                      Ignore
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {tplCustomOptions.map((opt, idx) => (
                          <div key={opt.id} className="p-2.5 rounded-xl bg-black/40 border border-white/10 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-mono text-stone-400">
                                #{idx + 1} · ID: {opt.id}
                              </span>
                              <div className="flex items-center gap-2">
                                <label className="flex items-center gap-1 text-[10px] text-stone-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={opt.enabled !== false}
                                    onChange={(e) => {
                                      const next = [...tplCustomOptions];
                                      next[idx] = { ...opt, enabled: e.target.checked };
                                      setTplCustomOptions(next);
                                    }}
                                    className="accent-amber-400"
                                  />
                                  <span>Enabled</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => setTplCustomOptions((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="text-[10px] text-stone-400">
                                  English Label ({opt.labelEn.length}/{MAX_CUSTOM_OPTION_LABEL_LENGTH})
                                </label>
                                <input
                                  type="text"
                                  value={opt.labelEn}
                                  maxLength={MAX_CUSTOM_OPTION_LABEL_LENGTH}
                                  onChange={(e) => {
                                    const next = [...tplCustomOptions];
                                    next[idx] = { ...opt, labelEn: e.target.value.slice(0, MAX_CUSTOM_OPTION_LABEL_LENGTH) };
                                    setTplCustomOptions(next);
                                  }}
                                  placeholder="e.g. Royal Black Outfit"
                                  className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-[11px]"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] text-stone-400">
                                  Hindi Label ({opt.labelHi.length}/{MAX_CUSTOM_OPTION_LABEL_LENGTH})
                                </label>
                                <input
                                  type="text"
                                  value={opt.labelHi}
                                  maxLength={MAX_CUSTOM_OPTION_LABEL_LENGTH}
                                  onChange={(e) => {
                                    const next = [...tplCustomOptions];
                                    next[idx] = { ...opt, labelHi: e.target.value.slice(0, MAX_CUSTOM_OPTION_LABEL_LENGTH) };
                                    setTplCustomOptions(next);
                                  }}
                                  placeholder="जैसे: रॉयल ब्लैक आउटफिट"
                                  className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-[11px]"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="text-[10px] text-stone-400">
                                Server English Prompt Directive ({opt.promptDirectiveEn.length}/{MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH})
                              </label>
                              <input
                                type="text"
                                value={opt.promptDirectiveEn}
                                maxLength={MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH}
                                onChange={(e) => {
                                  const next = [...tplCustomOptions];
                                  next[idx] = {
                                    ...opt,
                                    promptDirectiveEn: e.target.value.slice(0, MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH)
                                  };
                                  setTplCustomOptions(next);
                                }}
                                placeholder="Authoritative English instruction applied server-side"
                                className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-[11px]"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="text-[10px] text-stone-400">Capability</label>
                                <select
                                  value={opt.capability}
                                  onChange={(e) => {
                                    const next = [...tplCustomOptions];
                                    next[idx] = { ...opt, capability: e.target.value as TemplateCustomOptionCapability };
                                    setTplCustomOptions(next);
                                  }}
                                  className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-[11px]"
                                >
                                  {(allowedCaps.length > 0 ? allowedCaps : [opt.capability]).map((cap) => (
                                    <option key={cap} value={cap}>
                                      {CAPABILITY_LABELS[cap]?.labelEn || cap}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="text-[10px] text-stone-400">Conflict Group (Optional)</label>
                                <input
                                  type="text"
                                  value={opt.conflictGroup || ''}
                                  maxLength={32}
                                  onChange={(e) => {
                                    const next = [...tplCustomOptions];
                                    next[idx] = { ...opt, conflictGroup: e.target.value || undefined };
                                    setTplCustomOptions(next);
                                  }}
                                  placeholder="e.g. outfit_style"
                                  className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-[11px]"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Step 4: Template Details & Metadata */}
                <div className="space-y-3 p-3 rounded-2xl bg-stone-900/90 border border-white/10">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-[#ff9f00] text-black text-[10px] font-black flex items-center justify-center">4</span>
                      <span>Catalog Information &amp; Dynamic Pricing</span>
                    </label>
                  </div>

                  {/* Title */}
                  <div>
                    <label className="text-xs font-bold text-stone-300">Template Title *</label>
                    <input
                      type="text"
                      value={tplTitle}
                      onChange={(e) => setTplTitle(e.target.value)}
                      placeholder="e.g. Vintage 80s Cyberpunk Dance"
                      className="w-full mt-1.5 px-3.5 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                      required
                    />
                  </div>

                  {/* Category & Badge */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-stone-300">Category</label>
                      <select
                        value={tplCategory}
                        onChange={(e) => {
                          const newCat = e.target.value;
                          setTplCategory(newCat);
                          if (newCat === 'Couple' && tplRequiredInputs.length === 0) {
                            setTplRequiredInputs([
                              { id: 'partner_1', slotId: 'partner_1', label: 'आपकी Photo', type: 'image', isRequired: true, description: 'Boy / Person A clear face photo' },
                              { id: 'partner_2', slotId: 'partner_2', label: 'Partner की Photo', type: 'image', isRequired: true, description: 'Girl / Person B clear face photo' }
                            ]);
                          }
                        }}
                        className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                      >
                        {allKnownCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-bold text-stone-300">Highlight Badge</label>
                      <select
                        value={tplBadge}
                        onChange={(e) => setTplBadge(e.target.value)}
                        className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                      >
                        <option value="">None</option>
                        <option value="HOT">HOT</option>
                        <option value="TRENDING">TRENDING</option>
                        <option value="VIRAL">VIRAL</option>
                        <option value="PRO">PRO</option>
                      </select>
                    </div>
                  </div>

                  {/* Couple Mode: Optional Partner Toggle (Capability-Gated) */}
                  {(tplCategory === 'Couple' || Boolean(editingTemplate?.isCouple)) && (() => {
                    const optSupport = supportsOptionalPartner({
                      type: tplDetectedType,
                      engine: tplEngine,
                      provider: recipeProvider,
                      model: recipeModel,
                      workflow: recipeWorkflow,
                      isCouple: true
                    } as Partial<Template>);
                    return (
                      <div className="p-3 rounded-xl bg-black/50 border border-amber-500/25 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-bold text-white block">Optional Partner: {tplOptionalPartner ? 'ON' : 'OFF'}</span>
                            <span className="text-[10px] text-stone-400 block">
                              Allow single-person upload to replace Person A while keeping the original Partner in the reference scene.
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={!optSupport.supported && !tplOptionalPartner}
                            onClick={() => {
                              if (!optSupport.supported && !tplOptionalPartner) return;
                              setTplOptionalPartner((prev) => !prev);
                            }}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer shrink-0 ${
                              tplOptionalPartner
                                ? optSupport.supported
                                  ? 'bg-emerald-500 text-stone-950'
                                  : 'bg-rose-500 text-white'
                                : optSupport.supported
                                ? 'bg-white/10 text-stone-200 hover:bg-white/15 border border-white/15'
                                : 'bg-white/5 text-stone-500 border border-white/10 cursor-not-allowed'
                            }`}
                          >
                            {tplOptionalPartner ? 'ON' : 'OFF'}
                          </button>
                        </div>
                        <p className={`text-[10px] ${optSupport.supported ? 'text-emerald-300/90' : 'text-amber-300/90'}`}>
                          {optSupport.reason}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Avatar Look Tagging (Two-Photo Head Swap — Single-Person Only) */}
                  <div className="p-3 rounded-xl bg-black/50 border border-purple-500/25 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-white block">
                          Avatar Look (Two-Photo Head Swap)
                        </span>
                        <span className="text-[10.5px] text-stone-400 block">
                          चालू (ON) करने पर यह Verified single-person photo template AI Avatar Look Gallery में भी दिखेगा (Main Photo से अलग WaveSpeed route)।
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={tplCategory === 'Couple' || Boolean(editingTemplate?.isCouple)}
                        onClick={() => {
                          if (tplCategory === 'Couple' || editingTemplate?.isCouple) return;
                          setTplAvatarLookEnabled((prev) => !prev);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                          tplAvatarLookEnabled && tplCategory !== 'Couple' && !editingTemplate?.isCouple
                            ? 'bg-emerald-500 text-stone-950'
                            : 'bg-white/10 text-stone-200 border border-white/15'
                        }`}
                      >
                        {tplAvatarLookEnabled && tplCategory !== 'Couple' && !editingTemplate?.isCouple ? 'ON' : 'OFF'}
                      </button>
                    </div>

                    {(tplCategory === 'Couple' || Boolean(editingTemplate?.isCouple)) ? (
                      <p className="text-[10px] text-amber-300">
                        Couple templates cannot be used as single-person Avatar Looks.
                      </p>
                    ) : tplAvatarLookEnabled ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Avatar Look Category</label>
                            <select
                              value={tplAvatarLookCategory}
                              onChange={(e) => setTplAvatarLookCategory(e.target.value as AvatarLookCategory)}
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs"
                            >
                              {AVATAR_LOOK_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Look Pose</label>
                            <select
                              value={tplAvatarLookPose}
                              onChange={(e) => setTplAvatarLookPose(e.target.value as AvatarLookPose)}
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs"
                            >
                              <option value="standing">Standing</option>
                              <option value="sitting">Sitting</option>
                            </select>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Body Build (Optional)</label>
                            <select
                              value={tplAvatarLookBodyBuild}
                              onChange={(e) => setTplAvatarLookBodyBuild(e.target.value as AvatarLookBodyBuild | '')}
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs"
                            >
                              <option value="">Not specified</option>
                              {AVATAR_LOOK_BODY_BUILDS.map((fit) => (
                                <option key={fit} value={fit}>
                                  {fit === 'athletic_broad' ? 'Athletic / Broad' : fit.charAt(0).toUpperCase() + fit.slice(1)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Head Angle (Optional)</label>
                            <input
                              type="text"
                              value={tplAvatarLookHeadAngle}
                              onChange={(e) => setTplAvatarLookHeadAngle(e.target.value)}
                              maxLength={80}
                              placeholder="e.g., Front-facing"
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs placeholder-stone-500"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Outfit Summary (Optional)</label>
                            <input
                              type="text"
                              value={tplAvatarLookOutfit}
                              onChange={(e) => setTplAvatarLookOutfit(e.target.value)}
                              maxLength={120}
                              placeholder="e.g., Navy blazer, white shirt"
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs placeholder-stone-500"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-stone-300">Camera Framing (Optional)</label>
                            <input
                              type="text"
                              value={tplAvatarLookFraming}
                              onChange={(e) => setTplAvatarLookFraming(e.target.value)}
                              maxLength={80}
                              placeholder="e.g., Waist-up portrait"
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs placeholder-stone-500"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-[10px] font-bold text-stone-300">Background Summary (Optional)</label>
                            <input
                              type="text"
                              value={tplAvatarLookBackground}
                              onChange={(e) => setTplAvatarLookBackground(e.target.value)}
                              maxLength={120}
                              placeholder="e.g., Soft warm studio office"
                              className="w-full mt-1 px-2.5 py-2 rounded-lg bg-stone-900 border border-white/10 text-white text-xs placeholder-stone-500"
                            />
                          </div>
                        </div>
                        <label className="flex items-center gap-2 text-[11px] text-stone-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={tplAvatarLookSingleVerified}
                            onChange={(e) => setTplAvatarLookSingleVerified(e.target.checked)}
                            className="h-4 w-4 accent-emerald-500"
                          />
                          <span>
                            Single Person Verified — जाँचें कि फोटो में केवल एक ही स्पष्ट व्यक्ति है (customers को दिखाने से पहले आवश्यक)।
                          </span>
                        </label>
                      </div>
                    ) : null}
                  </div>

                  {/* Dynamic Auto Credit Preview or Manual Cost Config */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {tplRoutingMode === 'auto' ? (
                      <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col justify-center">
                        <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                          Indicative Customer Credits (Auto)
                        </span>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-base font-black text-white">
                            {autoRecPreview?.indicativeCredits ??
                              resolveAuthoritativeTemplatePricing({
                                modelId: recipeModel,
                                type: tplDetectedType,
                                engine: tplEngine,
                                resolution: tplResolutionLabel,
                                durationSeconds: tplDurationSeconds,
                                fallbackProviderCostUsd: tplCostUsd
                              }).creditCost}{' '}
                            ✦
                          </span>
                          <span className="text-[10px] text-stone-300">
                            Calculated via central Pricing Service
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="text-xs font-bold text-stone-300">Provider Cost (USD · Manual)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={tplCostUsd}
                          onChange={(e) => setTplCostUsd(Math.max(0, parseFloat(e.target.value) || 0))}
                          className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                        />
                        <span className="text-[10px] text-stone-500 mt-1 block">Dynamic +40% rule will apply</span>
                      </div>
                    )}

                    <div>
                      <label className="text-xs font-bold text-stone-300">Aspect Ratio</label>
                      <select
                        value={tplAspectRatio}
                        onChange={(e) => setTplAspectRatio(e.target.value as any)}
                        className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-[#ff9f00] focus:outline-none"
                      >
                        <option value="9:16">9:16 (Vertical Reel)</option>
                        <option value="1:1">1:1 (Square)</option>
                        <option value="4:5">4:5 (Portrait)</option>
                        <option value="16:9">16:9 (Landscape)</option>
                      </select>
                    </div>
                  </div>

                  {/* Switches: Featured & Active */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-stone-900/70 border border-white/10">
                    <label className="flex items-start gap-2 cursor-pointer text-xs font-bold text-white">
                      <input
                        type="checkbox"
                        checked={tplIsFeatured}
                        onChange={(e) => setTplIsFeatured(e.target.checked)}
                        className="rounded accent-[#ff9f00] w-4 h-4 mt-0.5 shrink-0"
                      />
                      <span>
                        Featured Rail
                        <span className="block text-[10px] font-normal text-stone-400">
                          वैकल्पिक — केवल Featured हाइलाइट सेक्शन के लिए।
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-xs font-bold text-white">
                      <input
                        type="checkbox"
                        checked={tplIsActive}
                        onChange={(e) => setTplIsActive(e.target.checked)}
                        className="rounded accent-emerald-500 w-4 h-4 mt-0.5 shrink-0"
                      />
                      <span>
                        Active Live
                        <span className="block text-[10px] font-normal text-stone-400">
                          इस Template को Customer Gallery में प्रकाशित करें।
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                {/* Step 5: Customer Required Input Slots (e.g. Couple 2-Photo Support) */}
                <div className="space-y-3 p-3 rounded-2xl bg-stone-900/90 border border-white/10">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full bg-pink-500 text-white text-[10px] font-black flex items-center justify-center">5</span>
                      <span>Customer Required Inputs ({tplRequiredInputs.length} Slots)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      {tplCategory === 'Couple' && tplRequiredInputs.length !== 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            setTplRequiredInputs([
                              { id: 'user_photo_a', slotId: 'user_photo_a', label: 'आपकी Photo (Person A)', type: 'image', isRequired: true, description: 'First partner face photo' },
                              { id: 'user_photo_b', slotId: 'user_photo_b', label: 'Partner की Photo (Person B)', type: 'image', isRequired: true, description: 'Second partner face photo' }
                            ]);
                          }}
                          className="px-2 py-1 rounded-lg bg-pink-500/20 text-pink-300 border border-pink-500/30 text-[10px] font-bold hover:bg-pink-500/30 cursor-pointer"
                        >
                          Couple Preset (2 Photos)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const nextIdx = tplRequiredInputs.length + 1;
                          setTplRequiredInputs([
                            ...tplRequiredInputs,
                            {
                              id: `input_${Date.now()}_${nextIdx}`,
                              slotId: `slot_${nextIdx}`,
                              label: `Customer Photo ${nextIdx}`,
                              type: 'image',
                              isRequired: true,
                              description: `Required photo slot ${nextIdx}`
                            }
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Slot</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-[10px] text-stone-400">
                    Couple templates require 2 separate customer photos (Person A & Person B). Each slot is prompted separately with zero face averaging. Default templates use 1 customer photo.
                  </p>

                  {tplRequiredInputs.length === 0 ? (
                    <div className="p-3 rounded-xl bg-black/40 border border-dashed border-white/10 text-center">
                      <span className="text-[11px] text-stone-400">Default Single Input (1 customer photo/video required)</span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {tplRequiredInputs.map((slot, sIdx) => (
                        <div key={slot.id || sIdx} className="p-2.5 rounded-xl bg-black/50 border border-white/10 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-black text-pink-400 flex items-center gap-1">
                              <span>Slot #{sIdx + 1}</span>
                              <span className="text-stone-500 text-[10px]">({slot.slotId || `slot_${sIdx + 1}`})</span>
                            </span>
                            <div className="flex items-center gap-2">
                              <label className="flex items-center gap-1 text-[10px] text-stone-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={slot.isRequired !== false}
                                  onChange={(e) => {
                                    const updated = [...tplRequiredInputs];
                                    updated[sIdx] = { ...updated[sIdx], isRequired: e.target.checked };
                                    setTplRequiredInputs(updated);
                                  }}
                                  className="rounded accent-pink-500 w-3 h-3"
                                />
                                <span>Required</span>
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  setTplRequiredInputs(tplRequiredInputs.filter((_, i) => i !== sIdx));
                                }}
                                className="p-1 rounded-lg hover:bg-red-500/20 text-stone-400 hover:text-red-400 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div className="sm:col-span-2 space-y-1">
                              <div className="flex items-center justify-between">
                                <label className="text-[9.5px] font-semibold text-stone-400">Display Label</label>
                                {sIdx === 0 && (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const updated = [...tplRequiredInputs];
                                        updated[sIdx] = { ...updated[sIdx], label: 'आपकी Photo' };
                                        setTplRequiredInputs(updated);
                                      }}
                                      className="text-[9px] text-pink-300 hover:text-white px-1.5 py-0.5 rounded bg-white/5 cursor-pointer"
                                    >
                                      Default: आपकी Photo
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const updated = [...tplRequiredInputs];
                                        updated[sIdx] = { ...updated[sIdx], label: 'Boy / Person A' };
                                        setTplRequiredInputs(updated);
                                      }}
                                      className="text-[9px] text-amber-300 hover:text-white px-1.5 py-0.5 rounded bg-white/5 cursor-pointer"
                                    >
                                      Alt: Boy / Person A
                                    </button>
                                  </div>
                                )}
                                {sIdx === 1 && (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const updated = [...tplRequiredInputs];
                                        updated[sIdx] = { ...updated[sIdx], label: 'Partner की Photo' };
                                        setTplRequiredInputs(updated);
                                      }}
                                      className="text-[9px] text-pink-300 hover:text-white px-1.5 py-0.5 rounded bg-white/5 cursor-pointer"
                                    >
                                      Default: Partner की Photo
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const updated = [...tplRequiredInputs];
                                        updated[sIdx] = { ...updated[sIdx], label: 'Girl / Person B' };
                                        setTplRequiredInputs(updated);
                                      }}
                                      className="text-[9px] text-amber-300 hover:text-white px-1.5 py-0.5 rounded bg-white/5 cursor-pointer"
                                    >
                                      Alt: Girl / Person B
                                    </button>
                                  </div>
                                )}
                              </div>
                              <input
                                type="text"
                                value={slot.label}
                                onChange={(e) => {
                                  const updated = [...tplRequiredInputs];
                                  updated[sIdx] = { ...updated[sIdx], label: e.target.value };
                                  setTplRequiredInputs(updated);
                                }}
                                placeholder={sIdx === 0 ? 'e.g. आपकी Photo (Boy / Person A)' : 'e.g. Partner की Photo (Girl / Person B)'}
                                className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-[9.5px] font-semibold text-stone-400">Media Type</label>
                              <select
                                value={slot.type}
                                onChange={(e) => {
                                  const updated = [...tplRequiredInputs];
                                  updated[sIdx] = { ...updated[sIdx], type: e.target.value as any };
                                  setTplRequiredInputs(updated);
                                }}
                                className="w-full mt-0.5 px-2 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                              >
                                <option value="image">Image (Photo)</option>
                                <option value="video">Video</option>
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="text-[9.5px] font-semibold text-stone-400">Role / Helper Description</label>
                            <input
                              type="text"
                              value={slot.description || ''}
                              onChange={(e) => {
                                const updated = [...tplRequiredInputs];
                                updated[sIdx] = { ...updated[sIdx], description: e.target.value };
                                setTplRequiredInputs(updated);
                              }}
                              placeholder="e.g. Person A clear portrait / Partner clear selfie"
                              className="w-full mt-0.5 px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-stone-300 text-[11px] focus:border-pink-500 focus:outline-none"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Inline Upload Stage & Error Feedback */}
                {tplUploadStage && (
                  <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0 text-amber-400" />
                    <span className="font-semibold">{tplUploadStage}</span>
                  </div>
                )}

                {tplSaveError && (
                  <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    <div className="flex-1 min-w-0">
                      <span className="font-bold block text-white">Template Save Error</span>
                      <span className="text-[11px] leading-snug block">{tplSaveError}</span>
                    </div>
                  </div>
                )}

                {/* Submit Button */}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3 rounded-xl bg-[#ff9f00] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-110 active:scale-95 disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>
                    {tplUploadStage
                      ? tplUploadStage
                      : subTab === 'edit'
                      ? 'Save Changes'
                      : 'Publish Template to Live App'}
                  </span>
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: HERO BANNERS MANAGEMENT */}
        {activeTab === 'banners' && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            {subTab === 'list' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-400">Total Banners: {banners.length}</span>
                  <button
                    onClick={() => {
                      setEditingBannerId(null);
                      setBannerTitle('');
                      setBannerSubtitle('');
                      setBannerMediaPreview('');
                      setBannerDurationSeconds(DEFAULT_BANNER_DURATION_SECONDS);
                      setSubTab('add');
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-pink-500 text-white text-xs font-black flex items-center gap-1.5 shadow-md hover:brightness-110 active:scale-95 transition-all"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Upload Banner</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {banners.map((b, idx) => {
                    const isBannerActive = b.isActive !== false;
                    return (
                      <div
                        key={b.id}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 transition-all ${
                          isBannerActive
                            ? 'bg-stone-900/60 border-white/10'
                            : 'bg-stone-900/30 border-white/5 opacity-60'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {b.mediaType === 'video' ? (
                            <video src={b.coverMedia} className="w-16 h-16 rounded-xl object-contain border border-white/10 bg-black flex-shrink-0" muted loop autoPlay />
                          ) : (
                            <img src={b.coverMedia} alt={b.title} className="w-16 h-16 rounded-xl object-contain border border-white/10 bg-black flex-shrink-0" />
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-xs font-bold text-white truncate">{b.title}</h4>
                              <span
                                className={`text-[8.5px] font-bold px-1.5 py-0.2 rounded-md ${
                                  isBannerActive
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-stone-700 text-stone-400'
                                }`}
                              >
                                {isBannerActive ? 'Active ON' : 'Disabled OFF'}
                              </span>
                            </div>
                            <p className="text-[10px] text-stone-400 truncate">{b.subtitle || 'No subtitle'}</p>
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] font-bold text-pink-400">{b.badge || 'HOT'}</span>
                              <span className="text-[9px] text-stone-500">· {b.category || 'Trending'}</span>
                              <span className="text-[9px] font-mono text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.2 rounded">
                                {normalizeBannerDurationSeconds(b.displayDurationSeconds)}s
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {/* Active ON/OFF Toggle */}
                          <button
                            type="button"
                            onClick={() => handleToggleBannerActive(b)}
                            title={isBannerActive ? 'बैनर बंद करें' : 'बैनर चालू करें'}
                            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                              isBannerActive
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                                : 'bg-white/5 text-stone-400 border-white/10 hover:text-white'
                            }`}
                          >
                            {isBannerActive ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>

                          {/* Edit Button */}
                          <button
                            type="button"
                            onClick={() => handleStartEditBanner(b)}
                            className="p-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 transition-all cursor-pointer"
                            title="बैनर संपादित करें (Edit)"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>

                          {/* Move Up */}
                          <button
                            type="button"
                            onClick={() => handleMoveBanner(idx, 'up')}
                            disabled={idx === 0}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 text-stone-300 cursor-pointer"
                            title="ऊपर ले जाएं"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>

                          {/* Move Down */}
                          <button
                            type="button"
                            onClick={() => handleMoveBanner(idx, 'down')}
                            disabled={idx === banners.length - 1}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 text-stone-300 cursor-pointer"
                            title="नीचे ले जाएं"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>

                          {/* Delete */}
                          <button
                            type="button"
                            onClick={() => handleDeleteBanner(b.id)}
                            className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 cursor-pointer"
                            title="हटाएं"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              // ADD / EDIT BANNER FORM
              <form onSubmit={handleSaveBanner} className="space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                    {editingBannerId ? 'Edit Hero Banner' : 'Upload Hero Banner from Phone'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab('list');
                      setEditingBannerId(null);
                    }}
                    className="text-xs text-stone-400 hover:text-white cursor-pointer"
                  >
                    Back to List
                  </button>
                </div>

                {/* Banner Type: Showcase Only vs Linked Template */}
                <div className="space-y-1.5 p-3 rounded-2xl bg-stone-900/90 border border-white/10">
                  <label className="text-xs font-bold text-white block">Banner Role / Type</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBannerType('SHOWCASE_ONLY')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        bannerType === 'SHOWCASE_ONLY'
                          ? 'bg-gradient-to-r from-pink-500 to-rose-500 text-white shadow-md'
                          : 'bg-white/5 text-stone-400 hover:text-white border border-white/10'
                      }`}
                    >
                      Showcase Only (AI Capabilities Demo)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBannerType('LINKED_TEMPLATE')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        bannerType === 'LINKED_TEMPLATE'
                          ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 font-black shadow-md'
                          : 'bg-white/5 text-stone-400 hover:text-white border border-white/10'
                      }`}
                    >
                      Linked Template (Has CTA Action)
                    </button>
                  </div>
                  <p className="text-[10px] text-stone-400">
                    {bannerType === 'SHOWCASE_ONLY'
                      ? 'ग्राहक केवल वीडियो या फोटो देख सकता है। इस पर कोई "Use This Template" बटन नहीं होगा।'
                      : 'ग्राहक क्लिक करके "Use This Template" से सीधे अपनी फोटो या वीडियो बना सकता है।'}
                  </p>
                </div>

                {/* If Linked Template: Choose Template to Link (All / Video / Photo, default Video) */}
                {bannerType === 'LINKED_TEMPLATE' && (() => {
                  const eligibleTemplates = displayTemplates.filter(
                    (tpl) => tpl && tpl.id && tpl.isActive !== false && (tpl as any).status !== 'draft'
                  );
                  const filteredTemplates = eligibleTemplates.filter((tpl) => {
                    const isVid = isVideoTemplateItem(tpl);
                    if (bannerTemplateFilter === 'video') return isVid;
                    if (bannerTemplateFilter === 'photo') return !isVid;
                    return true;
                  });
                  const videoCount = eligibleTemplates.filter((t) => isVideoTemplateItem(t)).length;
                  const photoCount = eligibleTemplates.length - videoCount;

                  return (
                    <div className="space-y-2 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-bold text-amber-300">Link to Published Template</label>
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-black/70 border border-white/10">
                          {(
                            [
                              { id: 'video', label: `Video (${videoCount})` },
                              { id: 'photo', label: `Photo (${photoCount})` },
                              { id: 'all', label: `All (${eligibleTemplates.length})` }
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setBannerTemplateFilter(tab.id)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                bannerTemplateFilter === tab.id
                                  ? 'bg-[#d4af37] text-stone-950 shadow-sm'
                                  : 'text-stone-300 hover:text-white'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <select
                        value={bannerTargetId}
                        onChange={(e) => {
                          const targetId = e.target.value;
                          setBannerTargetId(targetId);
                          const found = eligibleTemplates.find((t) => t.id === targetId);
                          if (found) {
                            if (!bannerTitle || bannerTitle === 'e.g. Retro 80s Bollywood') setBannerTitle(found.title);
                            setBannerCategory(found.category);
                            if (!bannerMediaPreview) {
                              setBannerMediaPreview(found.sampleResult || found.cover || found.preview || '');
                            }
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-black border border-amber-500/40 text-xs text-white focus:outline-none"
                      >
                        <option value="">-- Choose a published template to link --</option>
                        {filteredTemplates.map((tpl) => {
                          const typeLabel = isVideoTemplateItem(tpl) ? 'Video' : 'Photo';
                          return (
                            <option key={tpl.id} value={tpl.id}>
                              [{typeLabel}] {tpl.title} · {tpl.category}
                            </option>
                          );
                        })}
                      </select>
                      {filteredTemplates.length === 0 && (
                        <p className="text-[11px] text-amber-200/80">
                          No published {bannerTemplateFilter === 'all' ? '' : `${bannerTemplateFilter} `}templates found. Switch filter or publish a template first.
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Media Upload & 1:1 Square Crop & Pan / Zoom Controls */}
                <div className="space-y-2 p-3 rounded-2xl bg-stone-900/90 border border-white/10">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-stone-300">
                      1:1 Square Media & Crop Editor {editingBannerId ? '(Optional on Edit)' : '*'}
                    </label>
                    <span className="text-[10px] text-pink-400 font-bold">1:1 Client-Side CSS Crop System</span>
                  </div>

                  <input
                    ref={bannerFileRef}
                    type="file"
                    accept="image/*,video/*"
                    onChange={handleBannerFileSelect}
                    className="hidden"
                  />

                  {/* 1:1 Live Square Preview Frame */}
                  <div
                    onClick={() => bannerFileRef.current?.click()}
                    className="relative w-full max-w-[420px] mx-auto aspect-square rounded-2xl border-2 border-dashed border-white/20 hover:border-pink-500 bg-[#000000] flex flex-col items-center justify-center p-0 cursor-pointer overflow-hidden group shadow-inner"
                  >
                    {bannerMediaPreview ? (
                      <>
                        <div className="w-full h-full overflow-hidden flex items-center justify-center bg-[#000000]">
                          {bannerMediaPreview.includes('video') || bannerMediaPreview.endsWith('.mp4') ? (
                            <video
                              src={bannerMediaPreview}
                              autoPlay
                              loop
                              muted
                              playsInline
                              style={{
                                transform: `scale(${bannerCropZoom}) translate(${bannerCropX}%, ${bannerCropY}%)`,
                                transformOrigin: 'center center'
                              }}
                              className="w-full h-full object-cover object-contain transition-transform duration-75"
                            />
                          ) : (
                            <img
                              src={bannerMediaPreview}
                              alt="Preview"
                              style={{
                                transform: `scale(${bannerCropZoom}) translate(${bannerCropX}%, ${bannerCropY}%)`,
                                transformOrigin: 'center center'
                              }}
                              className="w-full h-full object-cover object-contain transition-transform duration-75"
                            />
                          )}
                        </div>
                        <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/90 to-transparent flex items-center justify-between pointer-events-none">
                          <span className="text-[10px] font-bold text-pink-300">1:1 Live Crop Preview</span>
                          <span className="px-2 py-0.5 rounded-lg bg-pink-500 text-white text-[10px] font-black">
                            Tap to Change File
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center text-center p-4">
                        <Upload className="w-8 h-8 text-pink-400 mb-2" />
                        <span className="text-xs font-bold text-white">Tap to Choose Banner Media from Phone</span>
                        <span className="text-[10px] text-stone-400 mt-1">
                          Displays strictly 1:1 square in home hero carousel
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Tactile Sliders for Pan X, Pan Y, and Zoom */}
                  {bannerMediaPreview && (
                    <div className="space-y-2 pt-2 border-t border-white/10">
                      <div className="flex items-center justify-between text-[11px] font-bold text-stone-300">
                        <span>Pan & Zoom (1:1 Frame Alignment)</span>
                        <button
                          type="button"
                          onClick={() => {
                            setBannerCropX(0);
                            setBannerCropY(0);
                            setBannerCropZoom(1);
                          }}
                          className="text-[10px] text-pink-400 hover:text-pink-300 underline cursor-pointer"
                        >
                          Reset Crop
                        </button>
                      </div>

                      {/* Zoom Slider */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-stone-400">
                          <span>Zoom: {bannerCropZoom.toFixed(1)}x</span>
                          <span>1.0x - 3.0x</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={3}
                          step={0.05}
                          value={bannerCropZoom}
                          onChange={(e) => setBannerCropZoom(parseFloat(e.target.value))}
                          className="w-full accent-pink-500 h-1.5 bg-white/20 rounded cursor-pointer"
                        />
                      </div>

                      {/* Pan X Slider */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-stone-400">
                          <span>Pan Horizontal (X): {bannerCropX}%</span>
                          <span>Left ◄ ► Right</span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={bannerCropX}
                          onChange={(e) => setBannerCropX(parseInt(e.target.value))}
                          className="w-full accent-pink-500 h-1.5 bg-white/20 rounded cursor-pointer"
                        />
                      </div>

                      {/* Pan Y Slider */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-stone-400">
                          <span>Pan Vertical (Y): {bannerCropY}%</span>
                          <span>Up ▲ ▼ Down</span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={bannerCropY}
                          onChange={(e) => setBannerCropY(parseInt(e.target.value))}
                          className="w-full accent-pink-500 h-1.5 bg-white/20 rounded cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold text-stone-300">Banner Title *</label>
                  <input
                    type="text"
                    value={bannerTitle}
                    onChange={(e) => setBannerTitle(e.target.value)}
                    placeholder="e.g. Retro 80s Bollywood"
                    className="w-full mt-1.5 px-3.5 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-stone-300">Category</label>
                    <select
                      value={bannerCategory}
                      onChange={(e) => setBannerCategory(e.target.value)}
                      className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                    >
                      {allKnownCategories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-stone-300">Badge Text</label>
                    <input
                      type="text"
                      value={bannerBadge}
                      onChange={(e) => setBannerBadge(e.target.value)}
                      placeholder="e.g. VIRAL NOW"
                      className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-stone-300">Subtitle</label>
                  <input
                    type="text"
                    value={bannerSubtitle}
                    onChange={(e) => setBannerSubtitle(e.target.value)}
                    placeholder="e.g. Create 80s Disco Reels"
                    className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-stone-300">Target Template ID (Optional)</label>
                  <input
                    type="text"
                    value={bannerTargetId}
                    onChange={(e) => setBannerTargetId(e.target.value)}
                    placeholder="e.g. tpl_full_swag_1"
                    className="w-full mt-1.5 px-3.5 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-white text-xs focus:border-pink-500 focus:outline-none"
                  />
                </div>

                {/* Display Duration Seconds (3–15s, Default 5s) */}
                <div className="p-3 rounded-2xl bg-stone-900/90 border border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-stone-200">
                      Display Duration (Seconds)
                    </label>
                    <span className="px-2 py-0.5 rounded-lg bg-pink-500/20 border border-pink-500/40 text-pink-300 text-[11px] font-black font-mono">
                      {bannerDurationSeconds}s
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={MIN_BANNER_DURATION_SECONDS}
                      max={MAX_BANNER_DURATION_SECONDS}
                      step={1}
                      value={bannerDurationSeconds}
                      onChange={(e) => setBannerDurationSeconds(normalizeBannerDurationSeconds(e.target.value))}
                      className="flex-1 accent-pink-500 h-1.5 bg-white/20 rounded cursor-pointer"
                    />
                    <input
                      type="number"
                      min={MIN_BANNER_DURATION_SECONDS}
                      max={MAX_BANNER_DURATION_SECONDS}
                      value={bannerDurationSeconds}
                      onChange={(e) => {
                        const raw = parseInt(e.target.value, 10);
                        setBannerDurationSeconds(
                          Number.isFinite(raw) ? normalizeBannerDurationSeconds(raw) : DEFAULT_BANNER_DURATION_SECONDS
                        );
                      }}
                      className="w-14 px-2 py-1 rounded-lg bg-black border border-white/15 text-center text-xs font-bold text-white focus:border-pink-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className="text-[10px] text-stone-400">
                      Default {DEFAULT_BANNER_DURATION_SECONDS}s · Allowed range {MIN_BANNER_DURATION_SECONDS}–{MAX_BANNER_DURATION_SECONDS}s
                    </span>
                    <div className="flex items-center gap-1">
                      {[3, 5, 8, 10, 15].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setBannerDurationSeconds(sec)}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                            bannerDurationSeconds === sec
                              ? 'bg-pink-500 text-white'
                              : 'bg-white/5 text-stone-400 hover:text-white border border-white/10'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Active Switch */}
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-white p-3 rounded-xl bg-stone-900 border border-white/10">
                  <input
                    type="checkbox"
                    checked={bannerIsActive}
                    onChange={(e) => setBannerIsActive(e.target.checked)}
                    className="rounded accent-pink-500 w-4 h-4 cursor-pointer"
                  />
                  <span>Active Live (Show banner on customer home carousel)</span>
                </label>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3 rounded-xl bg-pink-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-110 active:scale-95 disabled:opacity-50 cursor-pointer shadow-lg shadow-pink-500/20"
                >
                  {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{editingBannerId ? 'Update Hero Banner' : 'Save & Publish Banner'}</span>
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB: PRICING PAGE MULTI-BANNER ROTATION POOL MANAGEMENT */}
        {activeTab === 'pricing_banner' && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            {/* Header & Quick Stats */}
            <div className="p-4 rounded-2xl bg-stone-900/60 border border-white/10 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-amber-400" />
                    <span>💰 प्राइसिंग पेज बैनर रोटेशन पूल (Pricing Banner Pool)</span>
                  </h4>
                  <p className="text-xs text-stone-300 mt-1">
                    यहाँ आप 4 से 5 फोटो या वीडियो अपलोड कर सकते हैं। ग्राहक जब भी प्लान पेज पर आएगा या रिफ्रेश करेगा, उसे हर बार अलग-अलग फोटो दिखाई देगा (टाइमर पर नहीं बदलेगा, सिर्फ रिफ्रेश करने पर बदलेगा)।
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2.5 py-1 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
                    पूल में: {pricingBannerPool.length} बैनर
                  </span>
                  <button
                    type="button"
                    onClick={fetchPricingBannerConfig}
                    disabled={isLoadingPricingBanner}
                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 transition-colors cursor-pointer"
                    title="पूल दोबारा लोड करें"
                  >
                    <RefreshCw className={`w-4 h-4 ${isLoadingPricingBanner ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Notice regarding pre-printed highlights */}
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-emerald-200 leading-relaxed">
                  <strong>क्लीन कैनवास गारंटी:</strong> आपके अपलोड किए गए फोटो में ऐप के फीचर्स (500+ Templates, No Watermark, Trending AI Effects) पहले से लिखे हुए हैं। इसलिए प्राइसिंग पेज से सभी पुराने HTML ओवरले टेक्स्ट और चिप्स हटा दिए गए हैं, ताकि आपका लिखा हुआ कभी ओवरलैप या ओवरराइट न हो।
                </div>
              </div>
            </div>

            {/* SECTION 1: UPLOAD NEW BANNER TO POOL */}
            <div className="p-4 rounded-2xl bg-stone-900/60 border border-white/10 space-y-4">
              <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Upload className="w-3.5 h-3.5 text-amber-400" />
                <span>1. नया फोटो या वीडियो बैनर जोड़ें (Upload New Banner)</span>
              </h5>

              {/* Media Format Picker */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewBannerType('image')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                    newBannerType === 'image'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm'
                      : 'bg-black/40 text-stone-400 border-white/10 hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>📷 फोटो / पोस्टर (Recommended)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewBannerType('video')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                    newBannerType === 'video'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm'
                      : 'bg-black/40 text-stone-400 border-white/10 hover:text-white'
                  }`}
                >
                  <VideoIcon className="w-3.5 h-3.5" />
                  <span>🎥 लूपिंग वीडियो (Optional)</span>
                </button>
              </div>

              {/* Upload Box */}
              <div>
                {newBannerPreview ? (
                  <div className="relative rounded-2xl overflow-hidden border border-amber-500/40 bg-black max-h-64 w-full flex items-center justify-center">
                    {newBannerType === 'video' ? (
                      <video
                        src={newBannerPreview}
                        poster={newBannerPosterPreview || undefined}
                        muted
                        loop
                        autoPlay
                        playsInline
                        className="max-h-64 w-full object-contain"
                      />
                    ) : (
                      <img
                        src={newBannerPreview}
                        alt="New Banner Preview"
                        className="max-h-64 w-full object-contain"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setNewBannerPreview('');
                        setNewBannerPosterPreview('');
                      }}
                      className="absolute top-2 right-2 px-2.5 py-1 rounded-xl bg-black/80 hover:bg-rose-500 text-white text-[11px] font-bold border border-white/20 transition-colors cursor-pointer"
                    >
                      हटाएं (Remove)
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center h-44 rounded-2xl border-2 border-dashed border-white/20 hover:border-amber-400/60 bg-black/40 cursor-pointer p-4 text-center transition-colors">
                    <Upload className="w-8 h-8 text-amber-400/70 mb-2" />
                    <span className="text-xs font-bold text-white">
                      फोन से {newBannerType === 'video' ? 'वीडियो' : 'फोटो'} चुनें
                    </span>
                    <span className="text-[10px] text-stone-400 mt-1">
                      {newBannerType === 'video'
                        ? 'MP4 या WebM वीडियो (हल्का और आकर्षक)'
                        : 'JPEG, PNG या WebP (जिसमें फीचर्स और ऑफर्स लिखे हों)'}
                    </span>
                    <input
                      type="file"
                      accept={newBannerType === 'video' ? 'video/mp4,video/webm' : 'image/*'}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const isVideo = file.type.startsWith('video');
                        setNewBannerType(isVideo ? 'video' : 'image');
                        const reader = new FileReader();
                        reader.onload = () => {
                          setNewBannerPreview(reader.result as string);
                        };
                        reader.readAsDataURL(file);
                      }}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {/* If Video: Optional Poster */}
              {newBannerType === 'video' && newBannerPreview && (
                <div className="p-3 rounded-xl bg-black/30 border border-white/10 space-y-2">
                  <label className="text-[11px] font-bold text-stone-300 block">
                    वीडियो पोस्टर थंबनेल (Optional Poster Image)
                  </label>
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs text-stone-300 cursor-pointer">
                    <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                    <span>{newBannerPosterPreview ? 'पोस्टर बदलें' : 'पोस्टर फोटो अपलोड करें'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => setNewBannerPosterPreview(reader.result as string);
                        reader.readAsDataURL(file);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              {/* Banner Label Input */}
              <div>
                <label className="text-[11px] font-bold text-stone-300 block mb-1">
                  बैनर का नाम / पहचान (Label/Alt Text)
                </label>
                <input
                  type="text"
                  value={newBannerAltText}
                  onChange={(e) => setNewBannerAltText(e.target.value)}
                  placeholder="उदा. AI Reels Pro Banner 1"
                  className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              {/* Add to Pool Submit Button */}
              <button
                type="button"
                onClick={handleAddPricingBannerToPool}
                disabled={isSavingPricingBanner || !newBannerPreview}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-400 to-[#ff9f00] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-40 cursor-pointer shadow-lg shadow-amber-500/20"
              >
                {isSavingPricingBanner ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4 stroke-[3]" />
                )}
                <span>बैनर पूल में जोड़ें (Add to Banner Pool)</span>
              </button>
            </div>

            {/* SECTION 2: TEST ROTATION & LIVE CUSTOMER PREVIEW */}
            <div className="p-4 rounded-2xl bg-stone-900/60 border border-white/10 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                    <span>2. ग्राहक अनुभव लाइव टेस्ट (Customer Refresh Simulation)</span>
                  </h5>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    चेक करें कि ग्राहक जब प्राइसिंग पेज खोलेगा या रिफ्रेश करेगा तो उसे कौन-सा बैनर दिखेगा।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTestRandomRefresh}
                  disabled={isTestingRefresh || pricingBannerPool.length === 0}
                  className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 text-xs font-bold flex items-center gap-2 transition-all active:scale-95 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTestingRefresh ? 'animate-spin' : ''}`} />
                  <span>🎲 रिफ्रेश टेस्ट करें (Test Refresh)</span>
                </button>
              </div>

              {testRotatedBanner ? (
                <div className="relative rounded-2xl overflow-hidden border border-white/15 bg-black max-h-72 w-full flex items-center justify-center">
                  {testRotatedBanner.mediaType === 'video' ? (
                    <video
                      src={testRotatedBanner.mediaUrl}
                      poster={testRotatedBanner.posterUrl || undefined}
                      muted
                      loop
                      autoPlay
                      playsInline
                      className="max-h-72 w-full object-contain"
                    />
                  ) : (
                    <img
                      src={testRotatedBanner.mediaUrl}
                      alt={testRotatedBanner.altText || 'Customer Preview'}
                      className="max-h-72 w-full object-contain"
                    />
                  )}
                  <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md text-[10px] font-bold text-cyan-300 border border-cyan-500/30 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                    <span>ग्राहक को दिखने वाला बैनर ({testRotatedBanner.mediaType === 'video' ? 'वीडियो' : 'फोटो'})</span>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center rounded-xl bg-black/30 border border-white/5 text-stone-400 text-xs">
                  अभी कोई बैनर सक्रिय नहीं है। ऊपर से फोटो अपलोड करके पूल में जोड़ें।
                </div>
              )}
            </div>

            {/* SECTION 3: BANNER POOL LIST & CONTROLS */}
            <div className="p-4 rounded-2xl bg-stone-900/60 border border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  <span>3. मौजूदा बैनर सूची (Active Banners Pool: {pricingBannerPool.length})</span>
                </h5>
                <span className="text-[10px] text-stone-400">
                  सक्रिय: {pricingBannerPool.filter((b) => b.isEnabled !== false).length}
                </span>
              </div>

              {pricingBannerPool.length === 0 ? (
                <div className="p-8 text-center rounded-2xl bg-black/30 border border-white/5 space-y-2">
                  <ImageIcon className="w-8 h-8 text-stone-500 mx-auto opacity-60" />
                  <p className="text-xs text-stone-300 font-semibold">
                    पूल में अभी कोई बैनर नहीं है
                  </p>
                  <p className="text-[11px] text-stone-500">
                    ऊपर दिए गए फॉर्म से 4 से 5 फोटो अपलोड करें। हर बार रिफ्रेश करने पर ग्राहक को अलग फोटो दिखेगा।
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {pricingBannerPool.map((banner, index) => {
                    const isActive = banner.isEnabled !== false;
                    return (
                      <div
                        key={banner.id || index}
                        className={`p-3 rounded-2xl border transition-all flex gap-3 ${
                          isActive
                            ? 'bg-black/50 border-white/15 hover:border-amber-500/40'
                            : 'bg-black/30 border-white/5 opacity-60'
                        }`}
                      >
                        {/* Thumbnail */}
                        <div className="relative w-20 h-24 rounded-xl overflow-hidden bg-black shrink-0 border border-white/10 flex items-center justify-center">
                          {banner.mediaType === 'video' ? (
                            <video
                              src={banner.mediaUrl}
                              poster={banner.posterUrl || undefined}
                              muted
                              playsInline
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <img
                              src={banner.mediaUrl}
                              alt={banner.altText || 'Banner'}
                              className="w-full h-full object-cover"
                            />
                          )}
                          <span className="absolute bottom-0 inset-x-0 bg-black/80 text-[8px] font-bold text-amber-300 text-center uppercase py-0.5">
                            {banner.mediaType === 'video' ? 'Video' : 'Photo'}
                          </span>
                        </div>

                        {/* Banner Details & Action Controls */}
                        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-bold text-white truncate max-w-[140px]">
                                {banner.altText || `बैनर #${index + 1}`}
                              </span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.2 rounded-md ${
                                  isActive
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-stone-700 text-stone-400'
                                }`}
                              >
                                {isActive ? 'सक्रिय ON' : 'बंद OFF'}
                              </span>
                            </div>
                            <p className="text-[9.5px] text-stone-400 mt-1 line-clamp-1 font-mono">
                              ID: {banner.id}
                            </p>
                          </div>

                          {/* Toggle, Edit & Delete Buttons */}
                          <div className="flex items-center gap-1.5 pt-2">
                            <button
                              type="button"
                              onClick={() => handleToggleBannerStatus(banner.id, isActive)}
                              className={`flex-1 py-1.5 px-2 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 border transition-all cursor-pointer ${
                                isActive
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                              }`}
                              title={isActive ? 'बैनर बंद करें' : 'बैनर चालू करें'}
                            >
                              {isActive ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                              <span>{isActive ? 'निष्क्रिय' : 'सक्रिय'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleStartEditPricingBanner(banner)}
                              className="p-1.5 rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 transition-all cursor-pointer"
                              title="बैनर संपादित करें (Edit text, replace media/poster)"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeleteBannerFromPool(banner.id)}
                              className="p-1.5 rounded-xl bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 transition-all cursor-pointer"
                              title="पूल से हटाएं"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* EDIT PRICING BANNER DRAWER / FORM */}
              {editingPricingBanner && (
                <div className="mt-4 p-4 rounded-2xl bg-black/90 border-2 border-cyan-500/50 space-y-3 shadow-2xl animate-in fade-in">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <h5 className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>प्राइसिंग बैनर संपादित करें (Edit Pricing Banner #{editingPricingBanner.id})</span>
                    </h5>
                    <button
                      type="button"
                      onClick={() => setEditingPricingBanner(null)}
                      className="p-1 text-stone-400 hover:text-white rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Media Preview & Replace */}
                  <div className="space-y-2">
                    <label className="text-[11px] font-bold text-stone-300 block">
                      बैनर मीडिया (फ़ोटो या वीडियो बदलें)
                    </label>
                    <div className="relative rounded-2xl overflow-hidden border border-cyan-500/30 bg-black max-h-56 w-full flex items-center justify-center p-2">
                      {editPricingBannerType === 'video' ? (
                        <video
                          src={editPricingBannerPreview}
                          poster={editPricingBannerPosterPreview || undefined}
                          muted
                          loop
                          autoPlay
                          playsInline
                          className="max-h-52 w-full object-contain"
                        />
                      ) : (
                        <img
                          src={editPricingBannerPreview}
                          alt="Edit Preview"
                          className="max-h-52 w-full object-contain"
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex-1 py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center justify-center gap-1.5 border border-white/15 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-cyan-400" />
                        <span>नई फ़ोटो या वीडियो चुनें</span>
                        <input
                          type="file"
                          accept="image/*,video/*"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const isVid = file.type.startsWith('video');
                            setEditPricingBannerType(isVid ? 'video' : 'image');
                            const reader = new FileReader();
                            reader.onload = () => setEditPricingBannerPreview(reader.result as string);
                            reader.readAsDataURL(file);
                          }}
                          className="hidden"
                        />
                      </label>

                      {editPricingBannerType === 'video' && (
                        <label className="py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-stone-200 text-xs font-bold flex items-center justify-center gap-1.5 border border-white/15 cursor-pointer">
                          <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                          <span>पोस्टर बदलें</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = () => setEditPricingBannerPosterPreview(reader.result as string);
                              reader.readAsDataURL(file);
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  </div>

                  {/* Alt Text Input */}
                  <div>
                    <label className="text-[11px] font-bold text-stone-300 block mb-1">
                      पहचान / Alt Text (Label)
                    </label>
                    <input
                      type="text"
                      value={editPricingBannerAltText}
                      onChange={(e) => setEditPricingBannerAltText(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  {/* Active ON/OFF */}
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-white p-2.5 rounded-xl bg-stone-900 border border-white/10">
                    <input
                      type="checkbox"
                      checked={editPricingBannerIsEnabled}
                      onChange={(e) => setEditPricingBannerIsEnabled(e.target.checked)}
                      className="rounded accent-cyan-500 w-4 h-4 cursor-pointer"
                    />
                    <span>सक्रिय रखें (Active in Rotation Pool)</span>
                  </label>

                  {/* Buttons */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingPricingBanner(null)}
                      className="py-2.5 px-4 rounded-xl bg-stone-800 hover:bg-stone-700 text-stone-300 text-xs font-bold cursor-pointer"
                    >
                      रद्द करें (Cancel)
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEditPricingBanner}
                      disabled={isUpdatingPricingBanner}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 text-stone-950 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isUpdatingPricingBanner ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>बदलाव सेव करें (Update Banner)</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Strict Isolation Notice */}
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 space-y-1">
              <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-bold">
                <Info className="w-3.5 h-3.5" />
                <span>आइसोलेशन सुरक्षा गारंटी (Strict Isolation)</span>
              </div>
              <p className="text-[10px] text-stone-400 leading-relaxed">
                यह प्राइसिंग बैनर पूल केवल प्लान/प्राइसिंग पेज के लिए सुरक्षित रूप से संग्रहीत होता है। यह कभी भी पब्लिक टेम्पलेट ग्रिड, होम बैनर, या जेनरेशन रेसिपी में शामिल नहीं होता और न ही टेम्पलेट काउंट को प्रभावित करता है।
              </p>
            </div>
          </div>
        )}

        {/* TAB 3: FACE SWAP STUDIO (Scenes Manager, Global Demo Video & Help Tutorial Video) */}
        {(activeTab === 'faceswap' || activeTab === 'demo') && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            {/* Sub-navigation pills: Scenes & Templates vs Global Demo Video vs Help Tutorial Video */}
            <div className="flex flex-wrap items-center gap-2 p-1 rounded-2xl bg-black/40 border border-white/10">
              <button
                type="button"
                onClick={() => setFaceSwapSection('scenes')}
                className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  faceSwapSection === 'scenes'
                    ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 font-black shadow-md'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Scenes ({adminFaceSwapScenes.length || faceSwapScenes.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFaceSwapSection('demo')}
                className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  faceSwapSection === 'demo'
                    ? 'bg-gradient-to-r from-emerald-400 to-teal-500 text-stone-950 font-black shadow-md'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <VideoIcon className="w-3.5 h-3.5" />
                <span>Home Demo Video</span>
              </button>

              <button
                type="button"
                onClick={() => setFaceSwapSection('tutorial')}
                className={`flex-1 min-w-[150px] py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  faceSwapSection === 'tutorial'
                    ? 'bg-gradient-to-r from-purple-400 to-amber-300 text-stone-950 font-black shadow-md'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Play className="w-3.5 h-3.5" />
                <span>Help Tutorial Video</span>
              </button>
            </div>

            {/* SECTION A: INDIVIDUAL FACE SWAP SCENES MANAGER */}
            {faceSwapSection === 'scenes' && (
              <div className="space-y-4">
                {faceSwapSubTab === 'list' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                            Active & Draft Face Swap Scenes
                          </h4>
                          {/* Live Storage Engine Status Badge */}
                          <button
                            type="button"
                            onClick={() => {
                              fetchStorageStatus();
                              setShowStorageDiagnostics(true);
                            }}
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 border transition-all cursor-pointer ${
                              storageStatus?.activeDriver === 'cloudflare_r2' && storageStatus?.r2LiveAuthenticated
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                            }`}
                            title="Inspect live storage driver (Cloudflare R2 vs Local Fallback)"
                          >
                            {storageStatus?.activeDriver === 'cloudflare_r2' && storageStatus?.r2LiveAuthenticated ? (
                              <>
                                <Cloud className="w-3 h-3 text-emerald-400" />
                                <span>Storage: Cloudflare R2 (Active)</span>
                              </>
                            ) : (
                              <>
                                <HardDrive className="w-3 h-3 text-amber-400" />
                                <span>Storage: Local Fallback (R2 Pending)</span>
                              </>
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] text-stone-400">
                          Manage each scene's Sample Face, Before Video, and Swapped After Video.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setShowFaceSwapCategoryOrderPanel((prev) => !prev)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                            showFaceSwapCategoryOrderPanel
                              ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                              : 'bg-white/5 text-stone-200 border-white/15 hover:bg-white/10'
                          }`}
                        >
                          <Layers className="w-3.5 h-3.5 text-amber-400" />
                          <span>Category Row Order</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleNewScene}
                          className="px-3.5 py-1.5 rounded-xl bg-[#ff9f00] text-black text-xs font-black flex items-center gap-1.5 shadow-md hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>New Scene</span>
                        </button>
                      </div>
                    </div>

                    {showFaceSwapCategoryOrderPanel && (() => {
                      const sceneListForCats = adminFaceSwapScenes.length > 0 ? adminFaceSwapScenes : faceSwapScenes;
                      const orderedCategoryRows = mergeFaceSwapCategoryOrder(
                        faceSwapCategoryOptions,
                        sceneListForCats
                      );
                      return (
                        <div className="p-3 rounded-2xl bg-stone-950/85 border border-amber-500/30 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <h5 className="text-xs font-extrabold text-amber-200 flex items-center gap-1.5">
                                <Layers className="w-3.5 h-3.5 text-amber-400" />
                                <span>Home Video Category Row Order</span>
                              </h5>
                              <p className="text-[10px] text-stone-400">
                                Move categories Up / Down to set their horizontal row order on Home. Empty categories stay hidden from customers.
                              </p>
                            </div>
                            {isReorderingFaceSwapCategories && (
                              <span className="text-[10px] font-bold text-amber-300 animate-pulse">
                                Saving order...
                              </span>
                            )}
                          </div>

                          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                            {orderedCategoryRows.map((catName, catIdx) => {
                              const activeCount = sceneListForCats.filter((s) => {
                                if (s.isActive === false || s.status === 'draft') return false;
                                return getFaceSwapSceneCategories(s).some(
                                  (c) => c.toLowerCase() === catName.toLowerCase()
                                );
                              }).length;

                              return (
                                <div
                                  key={catName}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-stone-900/90 border border-white/10"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-[10px] font-mono text-stone-500 w-5 shrink-0">
                                      #{catIdx + 1}
                                    </span>
                                    <span className="text-xs font-bold text-white truncate">
                                      {catName}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                                        activeCount > 0
                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                          : 'bg-stone-800 text-stone-400 border border-white/10'
                                      }`}
                                    >
                                      {activeCount > 0 ? `${activeCount} Live` : 'Empty (Hidden)'}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      disabled={catIdx === 0 || isReorderingFaceSwapCategories}
                                      onClick={() => handleMoveFaceSwapCategory(catName, 'up')}
                                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-stone-200 disabled:opacity-25 cursor-pointer"
                                      title={`Move "${catName}" Up`}
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={catIdx === orderedCategoryRows.length - 1 || isReorderingFaceSwapCategories}
                                      onClick={() => handleMoveFaceSwapCategory(catName, 'down')}
                                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-stone-200 disabled:opacity-25 cursor-pointer"
                                      title={`Move "${catName}" Down`}
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="space-y-2.5">
                      {(() => {
                        const sceneList = adminFaceSwapScenes.length > 0 ? adminFaceSwapScenes : faceSwapScenes;
                        return sceneList.map((scene, index) => {
                        const sceneNorm = normalizeFaceSwapSceneAdminStatus(scene);
                        const isTestOpen = sceneTestPanelId === scene.id;
                        const testRes = sceneTestResults[scene.id];
                        const uploadedFace = sceneTestFacePayload[scene.id];
                        return (
                        <div
                          key={scene.id}
                          draggable
                          onDragStart={() => setDraggedSceneId(scene.id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropScene(scene.id)}
                          className={`p-3 rounded-2xl bg-stone-900/70 border transition-all space-y-2.5 ${
                            draggedSceneId === scene.id
                              ? 'opacity-40 border-amber-400/60 shadow-lg'
                              : sceneNorm.adminDisplayStatus === 'NOT READY'
                              ? 'border-rose-500/35 hover:border-rose-500/50'
                              : 'border-white/10 hover:border-white/20'
                          }`}
                        >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          {/* Reorder controls + 3 Asset Thumbnails */}
                          <div className="flex items-center gap-2 shrink-0">
                            {/* Drag handle & Mobile buttons */}
                            <div className="flex items-center gap-0.5 shrink-0">
                              <div
                                className="p-1 text-stone-500 hover:text-amber-400 cursor-grab active:cursor-grabbing"
                                title="Drag to reorder scene"
                              >
                                <GripVertical className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={index === 0 || isReorderingScenes}
                                  onClick={() => handleMoveScene(scene.id, 'up')}
                                  className="p-0.5 text-stone-400 hover:text-white disabled:opacity-20 cursor-pointer"
                                  title="Move up"
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={index === sceneList.length - 1 || isReorderingScenes}
                                  onClick={() => handleMoveScene(scene.id, 'down')}
                                  className="p-0.5 text-stone-400 hover:text-white disabled:opacity-20 cursor-pointer"
                                  title="Move down"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            {/* 1. Sample Face */}
                            <div className="relative w-12 h-14 rounded-xl overflow-hidden bg-black border border-white/10">
                              <img
                                src={scene.sampleFace}
                                alt="Sample Face"
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute bottom-0 inset-x-0 bg-black/80 text-[7.5px] font-bold text-amber-300 text-center uppercase py-0.5">
                                Face
                              </span>
                            </div>

                            {/* 2. Before / Original Video */}
                            <div className="relative w-12 h-14 rounded-xl overflow-hidden bg-black border border-white/10">
                              {isVideoMedia(scene.sourceVideoPreview) ? (
                                <video
                                  src={scene.sourceVideoPreview}
                                  muted
                                  playsInline
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img
                                  src={scene.sourceVideoPreview}
                                  alt="Original"
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <span className="absolute bottom-0 inset-x-0 bg-black/80 text-[7.5px] font-bold text-stone-300 text-center uppercase py-0.5">
                                Before
                              </span>
                            </div>

                            {/* 3. After / Swapped Video */}
                            <div className="relative w-12 h-14 rounded-xl overflow-hidden bg-black border border-amber-500/40 shadow-sm">
                              {isVideoMedia(scene.resultVideoPreview) ? (
                                <video
                                  src={scene.resultVideoPreview}
                                  muted
                                  playsInline
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img
                                  src={scene.resultVideoPreview}
                                  alt="Swapped"
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <span className="absolute bottom-0 inset-x-0 bg-amber-500/90 text-[7.5px] font-black text-stone-950 text-center uppercase py-0.5">
                                Swapped
                              </span>
                            </div>
                          </div>

                          {/* Scene Meta */}
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-xs font-bold text-white truncate max-w-[220px]">
                                {scene.title}
                              </h4>
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[9px] font-black ${
                                  sceneNorm.adminDisplayStatus === 'READY'
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                }`}
                              >
                                {sceneNorm.adminDisplayStatus}
                              </span>
                              {getFaceSwapSceneCategories(scene).map((catLabel) => (
                                <span
                                  key={catLabel}
                                  className="px-2 py-0.5 rounded-full bg-white/10 text-[9.5px] font-semibold text-stone-300"
                                >
                                  {catLabel}
                                </span>
                              ))}
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-[9.5px] font-bold text-amber-300 border border-amber-500/30">
                                {scene.creditCost || 45} Credits
                              </span>
                            </div>

                            <p className="text-[10px] text-stone-400 line-clamp-1">
                              {scene.description || 'No description provided'}
                            </p>

                            <div className="flex items-center gap-2 flex-wrap pt-0.5 text-[10px]">
                              <span
                                className={`px-2 py-0.5 rounded-md font-bold uppercase tracking-wider ${
                                  scene.status === 'draft'
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                }`}
                              >
                                {scene.status === 'draft' ? 'Draft' : 'Published'}
                              </span>

                              <span
                                className={`px-2 py-0.5 rounded-md font-bold uppercase tracking-wider ${
                                  scene.isActive !== false
                                    ? 'bg-blue-500/20 text-blue-300'
                                    : 'bg-stone-700 text-stone-400'
                                }`}
                              >
                                {scene.isActive !== false ? 'Active ON' : 'Active OFF'}
                              </span>

                              <span className="text-stone-400 font-mono text-[9.5px]">
                                {scene.provider || 'higgsfield'} / {scene.model || 'hf_mult_motion_control_flash'} · {scene.durationSeconds || 4}s · {scene.resolution || '480p'}
                              </span>
                            </div>

                            {sceneNorm.adminDisplayStatus === 'NOT READY' && (
                              <div className="mt-1 p-2 rounded-lg bg-rose-950/35 border border-rose-500/30 text-[10px] space-y-0.5">
                                <div className="text-rose-200">
                                  <strong className="text-rose-400">Issue:</strong> {sceneNorm.subReason}
                                </div>
                                {sceneNorm.recommendedFix && (
                                  <div className="text-sky-200">
                                    <strong className="text-sky-400">Fix:</strong> {sceneNorm.recommendedFix}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Quick Mobile Actions */}
                          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                            <button
                              type="button"
                              disabled={sceneNorm.adminDisplayStatus === 'NOT READY'}
                              onClick={() => setSceneTestPanelId(isTestOpen ? null : scene.id)}
                              title={sceneNorm.adminDisplayStatus === 'NOT READY' ? 'Fix NOT READY issue first' : 'Run 0-credit Admin FaceSwap test (no cost cap)'}
                              className="px-2.5 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/35 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                            >
                              <FlaskConical className="w-3.5 h-3.5" />
                              <span>Test 480p</span>
                            </button>

                            {/* Active ON/OFF Toggle */}
                            <button
                              type="button"
                              onClick={() => handleToggleSceneActive(scene)}
                              title={scene.isActive !== false ? 'Deactivate scene' : 'Activate scene'}
                              className={`p-2 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                                scene.isActive !== false
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30'
                                  : 'bg-white/5 text-stone-400 hover:text-white'
                              }`}
                            >
                              {scene.isActive !== false ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                            </button>

                            {/* Status Draft/Publish Toggle */}
                            <button
                              type="button"
                              onClick={() => handleToggleSceneStatus(scene)}
                              title="Toggle Draft/Publish"
                              className="px-2 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white text-[10px] font-bold border border-white/10 transition-colors cursor-pointer"
                            >
                              {scene.status === 'draft' ? 'Publish' : 'Draft'}
                            </button>

                            {/* Edit Button */}
                            <button
                              type="button"
                              onClick={() => handleEditScene(scene)}
                              className="p-2 rounded-xl bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 border border-cyan-500/40 text-xs font-bold transition-colors cursor-pointer"
                              title="Edit Scene"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete Button */}
                            <button
                              type="button"
                              onClick={() => handleDeleteScene(scene)}
                              className="p-2 rounded-xl bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-bold transition-colors cursor-pointer"
                              title="Delete Scene"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isTestOpen && (
                          <div className="p-3 rounded-xl bg-black/50 border border-sky-500/30 space-y-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-sky-200">
                                Admin Video Verification Test (0 Customer Credits · Unlimited Admin Testing)
                              </span>
                              <span className="text-[10px] font-mono text-stone-400">
                                {scene.lastVerifiedAt ? `Last verified: ${new Date(scene.lastVerifiedAt).toLocaleString()}` : 'Not tested yet'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <label className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-stone-200 text-[11px] font-semibold cursor-pointer border border-white/10 flex items-center gap-1.5">
                                <Upload className="w-3.5 h-3.5" />
                                <span>{uploadedFace ? `Face: ${uploadedFace.fileName}` : 'Optional: Upload Face Photo (else smoke face)'}</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    handleSceneTestFaceSelect(scene.id, e.target.files?.[0] || null);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                disabled={testingSceneId === scene.id}
                                onClick={() => handleRunFaceSwapSceneTest(scene)}
                                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                {testingSceneId === scene.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                                <span>{testingSceneId === scene.id ? 'Running Admin Video Test...' : `Run ${scene.resolution || '480p'} Admin Test`}</span>
                              </button>
                            </div>

                            {testRes && (
                              <div className={`p-2.5 rounded-lg border text-[11px] space-y-2 ${
                                testRes.status === 'completed'
                                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                                  : testRes.status === 'failed'
                                  ? 'bg-rose-950/35 border-rose-500/35 text-rose-200'
                                  : 'bg-sky-950/30 border-sky-500/35 text-sky-200'
                              }`}>
                                <div className="font-semibold">{testRes.message}</div>
                                {testRes.preflight && (
                                  <div className="text-[10px] font-mono text-stone-300">
                                    Preflight: {testRes.preflight.billableSeconds ?? '?'}s billable ({testRes.preflight.modelFamily || 'Genjutsu'} · {testRes.preflight.outputSeconds}s out) @ ${testRes.preflight.rateUsd ?? '?'}/s ({testRes.preflight.rateBasis}) = Est. ${testRes.preflight.estimatedCostUsd ?? '?'}
                                  </div>
                                )}
                                {testRes.signedVideoUrl && (
                                  <video src={testRes.signedVideoUrl} controls playsInline className="w-full max-h-60 rounded-lg bg-black" />
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        </div>
                        );
                      });
                    })()}
                    </div>
                  </div>
                ) : (
                  /* SCENE EDIT / ADD FORM */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between pb-2 border-b border-white/10">
                      <div>
                        <h4 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                          <Wand2 className="w-4 h-4 text-amber-400" />
                          <span>
                            {faceSwapSubTab === 'add' ? 'Create New Face Swap Scene' : `Edit Scene: ${sceneTitle || 'Scene'}`}
                          </span>
                        </h4>
                        <p className="text-[11px] text-stone-400">
                          Upload all 3 required demonstration assets and configure costs.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setFaceSwapSubTab('list');
                          setEditingScene(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-stone-300 hover:text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        ← Back to Scenes
                      </button>
                    </div>

                    {/* UPLOAD PROGRESS BANNER */}
                    {uploadStageInfo && (
                      <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center gap-3 animate-pulse">
                        <RefreshCw className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                        <div className="min-w-0">
                          <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 block">
                            {uploadStageInfo.step}
                          </span>
                          <p className="text-xs font-bold text-white truncate">
                            {uploadStageInfo.message}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* DETAILED DIAGNOSTIC ERROR DISPLAY */}
                    {detailedError && (
                      <div className="p-4 rounded-2xl bg-red-950/50 border border-red-500/40 text-stone-200 space-y-3 shadow-xl">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="p-2 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30 shrink-0">
                              <AlertTriangle className="w-5 h-5" />
                            </div>
                            <div>
                              <span className="px-2 py-0.5 rounded-md bg-red-500/20 text-red-300 border border-red-500/30 text-[9.5px] font-black uppercase tracking-wider">
                                {detailedError.stepNumber} · {detailedError.stage}
                              </span>
                              <h4 className="text-xs font-black text-white mt-1">
                                Operation Failed: {detailedError.stage}
                              </h4>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setDetailedError(null)}
                            className="text-stone-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Technical Error Details */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-black/60 p-2.5 rounded-xl border border-white/5 font-mono">
                          <div>
                            <span className="text-stone-500 block text-[9.5px]">Server Error:</span>
                            <span className="text-red-300 font-semibold break-words">
                              {detailedError.serverError || 'No error message returned from server'}
                            </span>
                          </div>
                          <div>
                            <span className="text-stone-500 block text-[9.5px]">Status & Code:</span>
                            <span className="text-amber-300 font-semibold">
                              {detailedError.httpStatus ? `HTTP ${detailedError.httpStatus}` : 'Validation Error'} ({detailedError.errorCode || 'FAILED'})
                            </span>
                          </div>
                          {detailedError.fileName && (
                            <div className="sm:col-span-2 pt-1 border-t border-white/5">
                              <span className="text-stone-500 block text-[9.5px]">Target Media Asset:</span>
                              <span className="text-stone-300 truncate block">
                                {detailedError.fileName} · {detailedError.fileType || 'unknown format'} · {detailedError.fileSizeFormatted || 'unknown size'}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Actionable Guidance */}
                        <div className="space-y-1.5 text-xs bg-black/30 p-2.5 rounded-xl border border-white/5">
                          <div className="flex items-start gap-1.5 text-stone-300">
                            <span className="font-bold text-amber-300 shrink-0">Probable Cause:</span>
                            <span className="leading-relaxed">{detailedError.probableCause}</span>
                          </div>
                          <div className="flex items-start gap-1.5 text-stone-300">
                            <span className="font-bold text-emerald-400 shrink-0">Next Step:</span>
                            <span className="leading-relaxed">{detailedError.nextStep}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* THREE DEDICATED ASSET SLOTS */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {/* ASSET 1: SAMPLE FACE PHOTO */}
                      <div className="p-3 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-black text-amber-300 uppercase tracking-wider flex items-center gap-1">
                            <span>1. Sample Face Photo</span>
                          </label>
                          <span className="text-[9px] text-stone-400">image/*</span>
                        </div>
                        <p className="text-[10px] text-stone-400">
                          Portrait photo of an example person. Used for reference thumbnail only.
                        </p>

                        <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-stone-950 border border-white/10 flex items-center justify-center">
                          {sceneSampleFace ? (
                            <img
                              src={sceneSampleFace}
                              alt="Sample Face Preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center p-3 text-stone-500">
                              <ImageIcon className="w-8 h-8 mx-auto mb-1 opacity-50" />
                              <span className="text-[10px] block font-semibold">No face photo selected</span>
                            </div>
                          )}
                        </div>

                        {sceneSampleFaceName && (
                          <span className="text-[10px] text-stone-400 block truncate font-mono">
                            File: {sceneSampleFaceName}
                          </span>
                        )}

                        <input
                          ref={sceneSampleFaceFileRef}
                          type="file"
                          accept="image/*"
                          onChange={handleSelectSampleFace}
                          className="hidden"
                        />

                        <button
                          type="button"
                          onClick={() => sceneSampleFaceFileRef.current?.click()}
                          className="w-full py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                          <span>{sceneSampleFace ? 'Replace Photo' : 'Choose Photo from Gallery'}</span>
                        </button>

                        <input
                          type="text"
                          value={sceneSampleFace.startsWith('data:') ? '' : sceneSampleFace}
                          onChange={(e) => {
                            setSceneSampleFace(e.target.value.trim());
                            setSceneSampleFaceName('Direct URL');
                          }}
                          placeholder="Or paste direct Image URL"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/10 text-[11px] text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      {/* ASSET 2: ORIGINAL / BEFORE VIDEO */}
                      <div className="p-3 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-black text-cyan-300 uppercase tracking-wider flex items-center gap-1">
                            <span>2. Original / Before Video</span>
                          </label>
                          <span className="text-[9px] text-stone-400">video/*</span>
                        </div>
                        <p className="text-[10px] text-stone-400">
                          Original driving video of the scene. Displayed on the "Original" preview tab.
                        </p>

                        <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-stone-950 border border-white/10 flex items-center justify-center">
                          {sceneSourceVideo ? (
                            isVideoMedia(sceneSourceVideo) ? (
                              <video
                                src={sceneSourceVideo}
                                controls
                                playsInline
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={sceneSourceVideo}
                                alt="Original Preview"
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <div className="text-center p-3 text-stone-500">
                              <VideoIcon className="w-8 h-8 mx-auto mb-1 opacity-50" />
                              <span className="text-[10px] block font-semibold">No original video selected</span>
                            </div>
                          )}
                        </div>

                        {sceneSourceVideoName && (
                          <span className="text-[10px] text-stone-400 block truncate font-mono">
                            File: {sceneSourceVideoName}
                          </span>
                        )}

                        <input
                          ref={sceneSourceVideoFileRef}
                          type="file"
                          accept="video/*"
                          onChange={handleSelectSourceVideo}
                          className="hidden"
                        />

                        <button
                          type="button"
                          onClick={() => sceneSourceVideoFileRef.current?.click()}
                          className="w-full py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-cyan-400" />
                          <span>{sceneSourceVideo ? 'Replace Video' : 'Choose Video from Phone'}</span>
                        </button>

                        <input
                          type="text"
                          value={sceneSourceVideo.startsWith('data:') ? '' : sceneSourceVideo}
                          onChange={(e) => {
                            setSceneSourceVideo(e.target.value.trim());
                            setSceneSourceVideoName('Direct URL');
                          }}
                          placeholder="Or paste direct Video URL (MP4)"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/10 text-[11px] text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      {/* ASSET 3: SWAPPED FACE / AFTER VIDEO */}
                      <div className="p-3 rounded-2xl bg-black/40 border border-amber-500/30 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-black text-emerald-300 uppercase tracking-wider flex items-center gap-1">
                            <span>3. Swapped / After Video</span>
                          </label>
                          <span className="text-[9px] text-stone-400">video/*</span>
                        </div>
                        <p className="text-[10px] text-stone-400">
                          Final face-swapped result video. Default preview shown when opening this scene.
                        </p>

                        <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-stone-950 border border-white/10 flex items-center justify-center">
                          {sceneResultVideo ? (
                            isVideoMedia(sceneResultVideo) ? (
                              <video
                                src={sceneResultVideo}
                                controls
                                playsInline
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={sceneResultVideo}
                                alt="Swapped Preview"
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <div className="text-center p-3 text-stone-500">
                              <Sparkles className="w-8 h-8 mx-auto mb-1 opacity-50" />
                              <span className="text-[10px] block font-semibold">No swapped video selected</span>
                            </div>
                          )}
                        </div>

                        {sceneResultVideoName && (
                          <span className="text-[10px] text-stone-400 block truncate font-mono">
                            File: {sceneResultVideoName}
                          </span>
                        )}

                        <input
                          ref={sceneResultVideoFileRef}
                          type="file"
                          accept="video/*"
                          onChange={handleSelectResultVideo}
                          className="hidden"
                        />

                        <button
                          type="button"
                          onClick={() => sceneResultVideoFileRef.current?.click()}
                          className="w-full py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{sceneResultVideo ? 'Replace Video' : 'Choose Video from Phone'}</span>
                        </button>

                        <input
                          type="text"
                          value={sceneResultVideo.startsWith('data:') ? '' : sceneResultVideo}
                          onChange={(e) => {
                            setSceneResultVideo(e.target.value.trim());
                            setSceneResultVideoName('Direct URL');
                          }}
                          placeholder="Or paste direct Video URL (MP4)"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/10 text-[11px] text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* METADATA FORM */}
                    <div className="space-y-3 p-4 rounded-2xl bg-black/40 border border-white/10">
                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">
                          Scene Title *
                        </label>
                        <input
                          type="text"
                          value={sceneTitle}
                          onChange={(e) => setSceneTitle(e.target.value)}
                          placeholder="e.g. Viral Instagram Reels Sequence"
                          className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">
                          Scene Description
                        </label>
                        <textarea
                          value={sceneDescription}
                          onChange={(e) => setSceneDescription(e.target.value)}
                          placeholder="e.g. Electrifying neon stage choreography with fluid hip-hop footwork..."
                          rows={2}
                          className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 resize-none leading-relaxed"
                        />
                      </div>

                      {/* SCENE MASTER RECIPE PROMPT */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Motion Transfer Scene Recipe Prompt (सीन AI प्रॉम्ट - Optional)</span>
                          </label>
                          <span className="text-[9.5px] text-stone-400">
                            {sceneMasterRecipePrompt.length} chars
                          </span>
                        </div>
                        <textarea
                          value={sceneMasterRecipePrompt}
                          onChange={(e) => setSceneMasterRecipePrompt(e.target.value)}
                          placeholder="e.g. High aesthetic cinematic neural motion transfer. Seamlessly map target facial identity..."
                          rows={3}
                          className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 resize-none leading-relaxed font-mono"
                        />
                        <p className="text-[10px] text-stone-400 mt-1">
                          प्रॉम्ट क्रम: Global Identity Prompt → Scene Recipe Prompt → Customer Instructions. Existing scenes बिना इस field के भी सुरक्षित चलेंगे।
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="sm:col-span-2">
                          <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                            <label className="text-[11px] font-bold text-stone-300 flex items-center gap-2">
                              <span>Categories (Multi-Select)</span>
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[9.5px] font-bold">
                                {sceneCategories.length} Selected
                              </span>
                            </label>
                            <button
                              type="button"
                              onClick={() => setShowNewFaceSwapCategoryInput((prev) => !prev)}
                              className="text-[10px] font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                            >
                              {showNewFaceSwapCategoryInput ? 'Cancel' : '+ Add New Custom Category'}
                            </button>
                          </div>

                          <div className="p-2.5 rounded-xl bg-stone-900/90 border border-white/15 flex flex-wrap gap-1.5">
                            {mergeFaceSwapCategoryOrder(
                              faceSwapCategoryOptions,
                              adminFaceSwapScenes,
                              sceneCategories
                            ).map((cat) => {
                              const isChecked = sceneCategories.some(
                                (c) => c.toLowerCase() === cat.toLowerCase()
                              );
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => handleToggleSceneCategory(cat)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                                    isChecked
                                      ? 'bg-amber-400 text-stone-950 border-amber-300 shadow-sm'
                                      : 'bg-stone-800/80 text-stone-300 border-white/10 hover:border-white/25 hover:text-white'
                                  }`}
                                >
                                  {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                                  <span>{cat}</span>
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[10px] text-stone-400 mt-1">
                            एक scene को एक से ज़्यादा categories में चुन सकते हैं (Home पर सभी चुनी हुई Category Rows में दिखेगा)।
                          </p>

                          {showNewFaceSwapCategoryInput && (
                            <div className="mt-2 flex items-center gap-1.5">
                              <input
                                type="text"
                                value={newFaceSwapCategoryName}
                                onChange={(e) => setNewFaceSwapCategoryName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleCreateFaceSwapCategory();
                                  }
                                }}
                                placeholder="New category name..."
                                maxLength={48}
                                className="flex-1 min-w-0 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-black/70 border border-amber-400/50 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                              />
                              <button
                                type="button"
                                onClick={handleCreateFaceSwapCategory}
                                disabled={isCreatingFaceSwapCategory}
                                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-stone-950 font-black text-xs shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                {isCreatingFaceSwapCategory ? '...' : 'Add'}
                              </button>
                            </div>
                          )}
                        </div>

                        {sceneRoutingMode === 'auto' ? (
                          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col justify-center">
                            <span className="text-[10px] font-black text-emerald-300 uppercase tracking-wider">
                              Auto Credit Estimate
                            </span>
                            <span className="text-sm font-black text-white mt-0.5">
                              {sceneAutoRecPreview?.indicativeCredits ?? sceneCreditCost} ✦
                            </span>
                          </div>
                        ) : (
                          <div>
                            <label className="text-[11px] font-bold text-stone-300 block mb-1">
                              Credit Cost (✦ Manual)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={sceneCreditCost}
                              onChange={(e) => setSceneCreditCost(Number(e.target.value) || 45)}
                              className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 font-mono"
                            />
                          </div>
                        )}

                        <div>
                          <label className="text-[11px] font-bold text-stone-300 block mb-1">
                            Duration (seconds)
                          </label>
                          <input
                            type="number"
                            min={4}
                            max={15}
                            value={sceneDurationSeconds}
                            onChange={(e) => {
                              const nextDur = Math.max(4, Math.min(15, Number(e.target.value) || 7));
                              setSceneDurationSeconds(nextDur);
                              if (sceneRoutingMode === 'auto') {
                                fetchSceneOperationRecommendation(sceneOperation, nextDur, true);
                              }
                            }}
                            className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">
                          Tags (comma-separated)
                        </label>
                        <input
                          type="text"
                          value={sceneTags}
                          onChange={(e) => setSceneTags(e.target.value)}
                          placeholder="Face Swap, Dance, Viral, Reels"
                          className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      {/* OPERATION-FIRST AUTO ROUTING + COLLAPSIBLE ADVANCED MANUAL OVERRIDE */}
                      {(() => {
                        const providerObj =
                          FACE_SWAP_COMPATIBLE_COMBINATIONS.find((p) => p.provider === sceneProvider) ||
                          FACE_SWAP_COMPATIBLE_COMBINATIONS[0];
                        const adaptersList = providerObj?.adapters || [];
                        const adapterObj =
                          adaptersList.find((a) => a.adapter === sceneAdapter) || adaptersList[0];
                        const modelsList = adapterObj?.models || [];
                        const modelObj =
                          modelsList.find((m) => m.model === sceneModel) || modelsList[0];
                        const workflowsList = modelObj?.workflows || [];
                        const resolutionsList = modelObj?.supportedResolutions || ['480p', '720p', '1080p'];

                        return (
                          <div className="p-3 rounded-xl bg-stone-950/70 border border-amber-500/20 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">
                                Scene Provider &amp; Model Routing
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSceneRoutingMode('auto');
                                    setShowSceneManualOverride(false);
                                    fetchSceneOperationRecommendation(sceneOperation, sceneDurationSeconds, true);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                                    sceneRoutingMode === 'auto'
                                      ? 'bg-emerald-500 text-stone-950'
                                      : 'bg-white/5 text-stone-300 border border-white/10'
                                  }`}
                                >
                                  AUTO (RECOMMENDED)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSceneRoutingMode('manual');
                                    setShowSceneManualOverride(true);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                                    sceneRoutingMode === 'manual'
                                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                                      : 'bg-white/5 text-stone-400 border border-white/10'
                                  }`}
                                >
                                  Manual Override
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="text-[10px] font-bold text-stone-300 block mb-1">
                                  Scene Operation
                                </label>
                                <select
                                  value={sceneOperation}
                                  onChange={(e) => {
                                    const op = e.target.value;
                                    setSceneOperation(op);
                                    if (sceneRoutingMode === 'auto') {
                                      fetchSceneOperationRecommendation(op, sceneDurationSeconds, true);
                                    }
                                  }}
                                  className="w-full px-2.5 py-2 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                                >
                                  <option value="MOTION_TRANSFER">Motion Transfer / Dance FaceSwap (Genjutsu Light Default)</option>
                                  <option value="VIDEO_FACE_REPLACEMENT">Video Face Replacement</option>
                                  <option value="OBJECT_SWAP">Object / Wardrobe Swap</option>
                                </select>
                              </div>

                              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col justify-center">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-black text-emerald-300">
                                    {sceneRoutingMode === 'auto' ? 'Recommended Model' : 'Active Model'}
                                  </span>
                                  <code className="text-[10px] font-mono text-white bg-black/50 px-1.5 py-0.5 rounded">
                                    {sceneAutoRecPreview?.modelLabel || sceneModel}
                                  </code>
                                </div>
                                <p className="text-[10px] text-stone-300 mt-1 line-clamp-2">
                                  {sceneAutoRecPreview?.reason || `Routed to ${sceneModel} (${sceneResolution}) for lowest verified cost.`}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setShowSceneManualOverride((prev) => !prev)}
                              className="text-[10.5px] font-bold text-stone-400 hover:text-white flex items-center justify-between w-full pt-1 border-t border-white/10 cursor-pointer"
                            >
                              <span>Advanced Manual Override (Provider, Adapter, Model, Workflow &amp; Resolution)</span>
                              <span>{showSceneManualOverride ? '▲ Hide' : '▼ Show'}</span>
                            </button>

                            {showSceneManualOverride && (
                              <div className="space-y-2 pt-1">
                                {modelObj?.isEvaluationOnly && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9.5px] font-bold">
                                    Evaluation Guarded (Owner Test Only)
                                  </span>
                                )}
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                                  <div>
                                    <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Provider</label>
                                    <select
                                      value={providerObj?.provider || sceneProvider}
                                      onChange={(e) => {
                                        setSceneRoutingMode('manual');
                                        const nextProv = FACE_SWAP_COMPATIBLE_COMBINATIONS.find((p) => p.provider === e.target.value);
                                        const nextAd = nextProv?.adapters[0];
                                        const nextMod = nextAd?.models[0];
                                        const nextWf = nextMod?.workflows[0];
                                        const nextRes = nextMod?.supportedResolutions[0] || '480p';
                                        setSceneProvider(e.target.value);
                                        if (nextAd) setSceneAdapter(nextAd.adapter);
                                        if (nextMod) setSceneModel(nextMod.model);
                                        if (nextWf) setSceneWorkflow(nextWf.workflow);
                                        setSceneResolution(nextRes);
                                      }}
                                      className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                                    >
                                      {FACE_SWAP_COMPATIBLE_COMBINATIONS.map((p) => (
                                        <option key={p.provider} value={p.provider}>{p.providerLabel}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Adapter</label>
                                    <select
                                      value={adapterObj?.adapter || sceneAdapter}
                                      onChange={(e) => {
                                        setSceneRoutingMode('manual');
                                        const nextAd = adaptersList.find((a) => a.adapter === e.target.value);
                                        const nextMod = nextAd?.models[0];
                                        const nextWf = nextMod?.workflows[0];
                                        const nextRes = nextMod?.supportedResolutions[0] || '480p';
                                        setSceneAdapter(e.target.value);
                                        if (nextMod) setSceneModel(nextMod.model);
                                        if (nextWf) setSceneWorkflow(nextWf.workflow);
                                        setSceneResolution(nextRes);
                                      }}
                                      className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                                    >
                                      {adaptersList.map((a) => (
                                        <option key={a.adapter} value={a.adapter}>{a.adapterLabel}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Model ID</label>
                                    <select
                                      value={modelObj?.model || sceneModel}
                                      onChange={(e) => {
                                        setSceneRoutingMode('manual');
                                        const nextMod = modelsList.find((m) => m.model === e.target.value);
                                        const nextWf = nextMod?.workflows[0];
                                        const nextRes = nextMod?.supportedResolutions[0] || '480p';
                                        setSceneModel(e.target.value);
                                        if (nextWf) setSceneWorkflow(nextWf.workflow);
                                        setSceneResolution(nextRes);
                                      }}
                                      className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                                    >
                                      {modelsList.map((m) => (
                                        <option key={m.model} value={m.model}>{m.modelLabel}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Workflow</label>
                                    <select
                                      value={workflowsList.some((w) => w.workflow === sceneWorkflow) ? sceneWorkflow : (workflowsList[0]?.workflow || sceneWorkflow)}
                                      onChange={(e) => {
                                        setSceneRoutingMode('manual');
                                        setSceneWorkflow(e.target.value);
                                      }}
                                      className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                                    >
                                      {workflowsList.map((w) => (
                                        <option key={w.workflow} value={w.workflow}>{w.workflowLabel}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-stone-400 block mb-0.5">Resolution</label>
                                    <select
                                      value={resolutionsList.includes(sceneResolution) ? sceneResolution : resolutionsList[0]}
                                      onChange={(e) => {
                                        setSceneRoutingMode('manual');
                                        setSceneResolution(e.target.value as '480p' | '720p' | '1080p');
                                      }}
                                      className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                                    >
                                      {resolutionsList.map((r) => (
                                        <option key={r} value={r}>{r}</option>
                                      ))}
                                    </select>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Toggles: Active, Featured, Aspect Ratio */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                        <label className="flex items-center gap-2 p-2 rounded-xl bg-stone-900/60 border border-white/10 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sceneIsActive}
                            onChange={(e) => setSceneIsActive(e.target.checked)}
                            className="rounded accent-amber-500 w-4 h-4 cursor-pointer"
                          />
                          <span className="text-xs font-bold text-stone-300">Active ON</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-xl bg-stone-900/60 border border-white/10 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sceneIsFeatured}
                            onChange={(e) => setSceneIsFeatured(e.target.checked)}
                            className="rounded accent-amber-500 w-4 h-4 cursor-pointer"
                          />
                          <span className="text-xs font-bold text-stone-300">Featured</span>
                        </label>

                        <div>
                          <label className="text-[10px] font-bold text-stone-400 block mb-0.5">
                            Aspect Ratio
                          </label>
                          <select
                            value={sceneAspectRatio}
                            onChange={(e) => setSceneAspectRatio(e.target.value as any)}
                            className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                          >
                            <option value="9:16">9:16 (Vertical Reel)</option>
                            <option value="16:9">16:9 (Landscape)</option>
                            <option value="1:1">1:1 (Square)</option>
                            <option value="4:5">4:5 (Portrait Feed)</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold text-stone-400 block mb-0.5">
                            Gallery Cover Preview
                          </label>
                          <select
                            value={sceneCoverSource}
                            onChange={(e) => setSceneCoverSource(e.target.value as any)}
                            className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                          >
                            <option value="auto">Auto (After if present, else Original)</option>
                            <option value="original">Original Driving Video</option>
                            <option value="after">After Swapped Demo Video</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold text-stone-400 block mb-0.5">
                            Display Order
                          </label>
                          <input
                            type="number"
                            value={sceneOrder}
                            onChange={(e) => setSceneOrder(Number(e.target.value) || 0)}
                            className="w-full px-2 py-1.5 rounded-xl bg-stone-900 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons: Save Draft vs Publish Live */}
                    <div className="flex flex-col sm:flex-row items-center gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => handleSaveFaceSwapScene('draft')}
                        disabled={isSubmitting}
                        className="w-full sm:flex-1 py-3 rounded-2xl bg-stone-800 hover:bg-stone-700 text-stone-200 font-bold text-xs flex items-center justify-center gap-2 border border-white/10 active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
                      >
                        <span>Save as Draft</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSaveFaceSwapScene('published')}
                        disabled={isSubmitting}
                        className="w-full sm:flex-1 py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg hover:brightness-110 active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
                      >
                        {isSubmitting ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <Check className="w-4 h-4 stroke-[3]" />
                        )}
                        <span>{editingScene ? 'Update & Publish Scene' : 'Publish Scene Live'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SECTION B: GLOBAL FEATURED DEMO VIDEO */}
            {faceSwapSection === 'demo' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                      Home Featured Demo Video
                    </h4>
                    <p className="text-[11px] text-stone-400 mt-0.5">
                      This is the marketing demo video played by default on the Home screen card.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300">
                    Home Card Hero
                  </span>
                </div>

                {/* Current Active Demo Player */}
                <div className="relative rounded-2xl overflow-hidden aspect-[21/9] sm:aspect-[24/9] w-full bg-black border border-white/15 shadow-xl">
                  <video
                    src={demoVideoPreview || currentDemoVideoUrl}
                    autoPlay
                    playsInline
                    loop
                    muted
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-[10px] font-bold text-emerald-400 border border-emerald-500/30">
                    LIVE DEMO PREVIEW
                  </div>
                </div>

                {/* Direct URL or Phone Gallery Upload */}
                <div className="space-y-3">
                  <div>
                    <label className="text-[11px] font-bold text-stone-300 block mb-1">
                      Or Paste Direct Video URL (MP4)
                    </label>
                    <input
                      type="text"
                      value={demoVideoPreview.startsWith('data:') ? '' : (demoVideoPreview || currentDemoVideoUrl)}
                      onChange={(e) => setDemoVideoPreview(e.target.value.trim())}
                      placeholder="https://.../video.mp4"
                      className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>

                  <input
                    ref={demoFileRef}
                    type="file"
                    accept="video/*"
                    onChange={handleDemoVideoSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => demoFileRef.current?.click()}
                    className="w-full py-3.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-emerald-400" />
                    <span>Choose New Demo Video from Phone</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveDemoVideo}
                    disabled={isSubmitting || (!demoVideoPreview && !currentDemoVideoUrl)}
                    className="w-full py-3.5 rounded-2xl bg-emerald-500 text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-110 active:scale-95 disabled:opacity-40 transition-all shadow-lg cursor-pointer"
                  >
                    {isSubmitting ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>Publish Demo Video Live</span>
                  </button>
                </div>
              </div>
            )}

            {/* SECTION C: MULTI-PLACEMENT HELP, TUTORIAL VIDEOS & BILINGUAL GUIDES */}
            {faceSwapSection === 'tutorial' && (() => {
              const PLACEMENTS: Array<{ id: TutorialPlacementId; label: string; hint: string }> = [
                { id: 'faceswap_studio', label: 'FaceSwap Studio & Card', hint: 'Main Face & Character Video Studio' },
                { id: 'faceswap_create_own', label: 'Create Own FaceSwap', hint: 'Own Source Video Upload + Trim' },
                { id: 'faceswap_reference_photos', label: 'Reference Photos & Upload', hint: 'Selfie & Person A/B Upload' },
                { id: 'photo_generation', label: 'Photo Generation / Edit', hint: 'Photo Template Flow' },
                { id: 'video_generation', label: 'Video Generation', hint: 'Video Template Flow' },
                { id: 'template_detail_help', label: 'Template Detail Help', hint: 'Template Info & Preview' },
                { id: 'profile_support', label: 'Profile → Support Desk', hint: 'Support & Help Center' },
                { id: 'ai_avatar_studio', label: 'AI Avatar Studio', hint: 'Main AI Avatar Hub & Profile Guide' },
                { id: 'ai_avatar_lipsync', label: 'Avatar: Sing / Lip-Sync', hint: 'Photo + My Audio Mode Guide' },
                { id: 'ai_avatar_speak_script', label: 'Avatar: Speak My Script', hint: 'Script + Preset/My Voice Guide' }
              ];
              const activeItems = [...(tutorialsMap?.[activeTutorialPlacement] || [])].sort(
                (a, b) => (a.order ?? 0) - (b.order ?? 0)
              );

              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                        Multi-Placement Tutorial Videos &amp; Bilingual Guides
                      </h4>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        Har section ke liye multiple R2 clips (≤25MB) aur Hindi/English guide text manage karein. (No help buttons on payment modals.)
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full border text-[10px] font-bold flex items-center gap-1 ${
                        tutorialR2Configured === false
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                      }`}
                    >
                      <Cloud className="w-3 h-3" />
                      <span>{tutorialR2Configured === false ? 'R2 Not Configured' : 'Cloudflare R2 Required (≤25MB)'}</span>
                    </span>
                  </div>

                  {/* 7 Placement Selector Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {PLACEMENTS.map((p) => {
                      const count = (tutorialsMap?.[p.id] || []).length;
                      const isSel = activeTutorialPlacement === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setActiveTutorialPlacement(p.id)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                            isSel
                              ? 'bg-amber-400/20 border-amber-400 text-amber-200 font-black shadow-sm'
                              : 'bg-black/40 border-white/10 text-stone-300 hover:border-white/25'
                          }`}
                        >
                          <span className="text-[11px]">{p.label}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9.5px] font-mono text-white">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {tutorialError && (
                    <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{tutorialError}</span>
                    </div>
                  )}

                  {/* Existing Clips List for Selected Placement */}
                  <div className="p-3.5 rounded-2xl bg-stone-900/70 border border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-bold text-white">
                        Saved Tutorial Clips ({activeItems.length})
                      </h5>
                      <span className="text-[10px] text-stone-400 font-mono">{activeTutorialPlacement}</span>
                    </div>

                    {isLoadingTutorial ? (
                      <div className="p-5 text-center text-xs text-stone-400">Loading tutorials...</div>
                    ) : activeItems.length === 0 ? (
                      <div className="p-5 rounded-xl border border-dashed border-white/15 bg-black/30 text-center space-y-1">
                        <VideoIcon className="w-6 h-6 text-stone-500 mx-auto" />
                        <p className="text-xs font-semibold text-stone-300">No video clips attached to this placement yet</p>
                        <p className="text-[10.5px] text-stone-500">
                          When 0 videos are attached, customer Help modal cleanly shows the Hindi/English written guide without any empty player box.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {activeItems.map((clip, idx) => (
                          <div
                            key={clip.id}
                            className="p-2.5 rounded-xl bg-black/50 border border-white/10 flex flex-col sm:flex-row sm:items-center gap-3"
                          >
                            <div className="w-full sm:w-40 aspect-video rounded-lg overflow-hidden bg-black border border-white/10 shrink-0">
                              <video
                                src={clip.videoUrl}
                                controls
                                playsInline
                                preload="metadata"
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-white truncate">{clip.title}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                                    clip.isPublished
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                      : 'bg-stone-800 border-white/10 text-stone-400'
                                  }`}
                                >
                                  {clip.isPublished ? 'Published' : 'Draft'}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                                    clip.optimizationStatus === 'ready'
                                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                                      : clip.optimizationStatus === 'failed'
                                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                        : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                  }`}
                                >
                                  {clip.optimizationStatus === 'ready'
                                    ? (clip.hlsManifestUrl ? 'Optimized · HLS' : 'Optimized')
                                    : clip.optimizationStatus === 'failed'
                                      ? 'Opt Failed'
                                      : clip.optimizationStatus === 'pending'
                                        ? 'Optimizing'
                                        : 'Legacy URL'}
                                </span>
                                {clip.sizeBytes ? (
                                  <span className="text-[9.5px] text-stone-400 font-mono">
                                    {(clip.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                                  </span>
                                ) : null}
                              </div>
                              {clip.description && (
                                <p className="text-[11px] text-stone-400 line-clamp-2">{clip.description}</p>
                              )}
                              {clip.optimizationStatus === 'failed' && clip.optimizationError && (
                                <p className="text-[10px] text-rose-300/90 line-clamp-2">
                                  Optimization issue: {clip.optimizationError}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <button
                                  type="button"
                                  disabled={isSavingTutorial}
                                  onClick={() => handleToggleTutorialPublish(clip)}
                                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[10.5px] font-bold text-white flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                >
                                  {clip.isPublished ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  <span>{clip.isPublished ? 'Unpublish' : 'Publish'}</span>
                                </button>
                                {clip.optimizationStatus !== 'ready' && (
                                  <button
                                    type="button"
                                    disabled={isSavingTutorial}
                                    onClick={() => handleOptimizeTutorialItem(clip)}
                                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    <span>{clip.optimizationStatus === 'failed' ? 'Retry Optimize' : 'Optimize'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isSavingTutorial || idx === 0}
                                  onClick={() => handleMoveTutorialOrder(clip, -1)}
                                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-stone-300 disabled:opacity-30 cursor-pointer"
                                  title="Move Up"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingTutorial || idx === activeItems.length - 1}
                                  onClick={() => handleMoveTutorialOrder(clip, 1)}
                                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-stone-300 disabled:opacity-30 cursor-pointer"
                                  title="Move Down"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingTutorial}
                                  onClick={() => handleDeleteTutorialItem(clip)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Upload & Attach New Tutorial Video Clip (R2 <= 25MB) */}
                  <div className="p-3.5 rounded-2xl bg-stone-900/70 border border-amber-500/25 space-y-3">
                    <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                      Add New Video Clip to Placement (Max 25MB · MP4/MOV/WEBM)
                    </h5>

                    {tutorialVideoUrl && (
                      <div className="relative rounded-xl overflow-hidden aspect-video max-h-56 w-full bg-black border border-emerald-500/30 flex items-center justify-center">
                        <video
                          src={tutorialVideoUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}

                    <input
                      ref={tutorialFileRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm"
                      onChange={handleTutorialVideoFileSelect}
                      className="hidden"
                    />

                    <button
                      type="button"
                      onClick={() => tutorialFileRef.current?.click()}
                      disabled={isUploadingTutorial || isSavingTutorial}
                      className="w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-40"
                    >
                      {isUploadingTutorial ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-amber-300" />
                      ) : (
                        <Upload className="w-4 h-4 text-amber-300" />
                      )}
                      <span>
                        {isUploadingTutorial
                          ? 'Uploading to Cloudflare R2...'
                          : tutorialVideoUrl
                          ? 'Replace Staged R2 Clip'
                          : 'Upload Tutorial Clip (≤25MB → Cloudflare R2)'}
                      </span>
                    </button>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">Clip Title *</label>
                        <input
                          type="text"
                          value={tutorialTitle}
                          onChange={(e) => setTutorialTitle(e.target.value.slice(0, 120))}
                          placeholder="e.g. How to Upload Selfie & Trim Video"
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-stone-300 block mb-1">Short Description (Optional)</label>
                        <input
                          type="text"
                          value={tutorialDescription}
                          onChange={(e) => setTutorialDescription(e.target.value.slice(0, 240))}
                          placeholder="Brief explanation for customer"
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-bold text-stone-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tutorialIsPublished}
                          onChange={(e) => setTutorialIsPublished(e.target.checked)}
                          className="rounded accent-emerald-500 w-4 h-4"
                        />
                        <span>Publish immediately</span>
                      </label>

                      <button
                        type="button"
                        onClick={handleAddTutorialVideo}
                        disabled={isSavingTutorial || isUploadingTutorial || !tutorialVideoUrl}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 font-black text-xs flex items-center gap-1.5 hover:brightness-110 disabled:opacity-40 transition-all cursor-pointer"
                      >
                        <Plus className="w-4 h-4 stroke-[3]" />
                        <span>Add Video Clip</span>
                      </button>
                    </div>
                  </div>

                  {/* Bilingual Written Guide Editor (Hindi + English) */}
                  <div className="p-3.5 rounded-2xl bg-stone-900/70 border border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-bold text-white uppercase tracking-wider">
                        Bilingual Step-by-Step Guide (हिंदी + English)
                      </h5>
                      <span className="text-[10px] text-stone-400">Shown in How It Works Modal</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-bold text-amber-200 block mb-1">Title (हिंदी)</label>
                        <input
                          type="text"
                          value={guideTitleHi}
                          onChange={(e) => setGuideTitleHi(e.target.value)}
                          placeholder="उदा. यह फीचर कैसे काम करता है"
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-sky-200 block mb-1">Title (English)</label>
                        <input
                          type="text"
                          value={guideTitleEn}
                          onChange={(e) => setGuideTitleEn(e.target.value)}
                          placeholder="e.g. How This Feature Works"
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-bold text-amber-200 block mb-1">Guide Steps (हिंदी में)</label>
                        <textarea
                          rows={4}
                          value={guideTextHi}
                          onChange={(e) => setGuideTextHi(e.target.value)}
                          placeholder="हर स्टेप नई लाइन में लिखें..."
                          className="w-full p-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 resize-none leading-relaxed"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-sky-200 block mb-1">Guide Steps (English)</label>
                        <textarea
                          rows={4}
                          value={guideTextEn}
                          onChange={(e) => setGuideTextEn(e.target.value)}
                          placeholder="Write each step on a new line..."
                          className="w-full p-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 resize-none leading-relaxed"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveTutorialGuide}
                      disabled={isSavingGuide}
                      className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs flex items-center justify-center gap-2 disabled:opacity-40 transition-all cursor-pointer"
                    >
                      {isSavingGuide ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 stroke-[3]" />}
                      <span>Save Hindi &amp; English Guide</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* TAB 4: PROVIDER CATALOG (Higgsfield API + Google Veo + Gemini) */}
        {activeTab === 'catalog' && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            {/* Catalog Header & Refresh Button */}
            <div className="p-3.5 rounded-2xl bg-stone-900/90 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-cyan-400" />
                    <span>Official Provider Model Catalog</span>
                  </h4>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>{catalogSource || 'official_higgsfield_api'}</span>
                  </span>
                </div>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Live official models from Higgsfield API, Google Veo 3.1 & Gemini 2.5.
                </p>
              </div>

              <button
                type="button"
                onClick={fetchProviderCatalog}
                disabled={catalogLoading}
                className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
                <span>{catalogLoading ? 'Refreshing...' : 'Refresh Current Catalog'}</span>
              </button>
            </div>

            {/* Provider Filter Tabs & Search Bar */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar shrink-0">
                {(['all', 'higgsfield', 'google_veo', 'gemini'] as const).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setCatalogFilter(filter)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                      catalogFilter === filter
                        ? 'bg-white/15 text-white border border-white/20 shadow-sm'
                        : 'bg-black/30 text-stone-400 hover:text-white border border-white/5'
                    }`}
                  >
                    {filter === 'all'
                      ? `All (${catalogItems.length})`
                      : filter === 'higgsfield'
                      ? 'Higgsfield API'
                      : filter === 'google_veo'
                      ? 'Google Veo'
                      : 'Gemini'}
                  </button>
                ))}
              </div>

              <div className="relative flex-1">
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Search provider models or workflows..."
                  className="w-full px-3 py-1.5 rounded-xl bg-black/50 border border-white/10 text-white text-xs placeholder-stone-500 focus:border-cyan-400 focus:outline-none"
                />
                {catalogSearch && (
                  <button
                    onClick={() => setCatalogSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-white text-xs"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {/* Catalog Items List */}
            {catalogItems.length === 0 && !catalogLoading ? (
              <div className="p-8 text-center rounded-2xl bg-stone-900/40 border border-white/5 space-y-2">
                <Sparkles className="w-8 h-8 text-cyan-400 mx-auto opacity-70" />
                <p className="text-xs text-stone-300">Click &ldquo;Refresh Current Catalog&rdquo; to fetch official models.</p>
                <button
                  type="button"
                  onClick={fetchProviderCatalog}
                  className="px-4 py-2 rounded-xl bg-cyan-500 text-black text-xs font-bold"
                >
                  Fetch Models Now
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {catalogItems
                  .filter((item) => {
                    if (catalogFilter !== 'all' && item.provider !== catalogFilter) return false;
                    if (catalogSearch.trim()) {
                      const q = catalogSearch.toLowerCase();
                      return (
                        item.name?.toLowerCase().includes(q) ||
                        item.model?.toLowerCase().includes(q) ||
                        item.description?.toLowerCase().includes(q)
                      );
                    }
                    return true;
                  })
                  .map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-2xl bg-stone-900/60 border border-white/10 hover:border-cyan-500/40 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                    >
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-white/10 text-stone-200">
                            {item.provider}
                          </span>
                          <h5 className="text-xs font-bold text-white truncate">{item.name}</h5>
                          {item.manualRecipeRequired ? (
                            <span className="text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              ⚠️ Manual Recipe Required
                            </span>
                          ) : (
                            <span className="text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              ✨ Executable Recipe Ready
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] text-stone-400 line-clamp-2">
                          {item.description}
                        </p>

                        <div className="flex items-center gap-3 text-[10px] text-stone-500 font-mono pt-0.5">
                          <span className="text-stone-400">{item.model}</span>
                          <span>•</span>
                          <span>{item.inputType.replace('_', ' ')}</span>
                          <span>•</span>
                          <span className="text-amber-400 font-semibold">${item.providerCostUsd?.toFixed(2)} USD</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleImportCatalogItem(item)}
                        className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-black flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all shrink-0 cursor-pointer"
                      >
                        <span>Import to AI Prime → Review</span>
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: ADAPTER & INFRASTRUCTURE AUDIT (Live Provider Capability Check) */}
        {activeTab === 'adapters' && (
          <div className="px-4 sm:px-6 lg:px-10 xl:px-12 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-4">
            <div className="p-4 rounded-2xl bg-stone-900/80 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>AI Adapter & Infrastructure Audit</span>
                </h4>
                <p className="text-xs text-stone-300 mt-1">
                  Honest audit of registered model adapters, environment secrets, and verified capabilities without executing automated paid calls.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchAdapterAudit}
                disabled={isLoadingAdapters}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAdapters ? 'animate-spin' : ''}`} />
                <span>Re-Audit</span>
              </button>
            </div>

            {/* Adapter Cards */}
            <div className="space-y-3">
              {(adapterAuditList.length > 0 ? adapterAuditList : [
                {
                  id: 'geminiAdapter',
                  name: 'Google Gemini Image Adapter',
                  model: 'gemini-3.1-flash-lite-image',
                  status: 'MISSING_SECRET',
                  secretName: 'GEMINI_API_KEY',
                  supportedResolutions: ['1080p'],
                  pricingStatus: 'PENDING_QUOTE'
                },
                {
                  id: 'faceSwapAdapter',
                  name: 'Higgsfield Video Motion & Object Swap',
                  models: ['hf_mult_motion_control_flash', 'hf_mult_replace_object_flash'],
                  status: 'MISSING_SECRET',
                  secretName: 'HIGGSFIELD_API_KEY',
                  supportedResolutions: {
                    motion_control: ['480p (UNKNOWN)', '720p (UNKNOWN)', '1080p (UNKNOWN)'],
                    object_swap: ['480p (UNSUPPORTED)', '720p (UNKNOWN)', '1080p (UNKNOWN)']
                  },
                  pricingStatus: 'PENDING_QUOTE'
                },
                {
                  id: 'videoProviderAdapter',
                  name: 'Google Gemini Omni 1.2 Adapter (Guarded)',
                  model: 'gemini-omni-1.2-flash',
                  status: 'EVALUATION_ONLY',
                  secretName: 'GEMINI_API_KEY',
                  supportedResolutions: ['720p', '1080p'],
                  pricingStatus: 'EVALUATION_ONLY'
                },
                {
                  id: 'videoTrimmer',
                  name: 'Video Trimmer / Smart FFmpeg',
                  model: 'smart_canvas_ffmpeg',
                  status: 'CONFIGURED',
                  note: 'In-memory / safe duration chunking',
                  supportedResolutions: ['Flexible (Model-Dependent)'],
                  pricingStatus: 'FREE_LOCAL'
                }
              ]).map((ad: any) => {
                const renderResolutions = (val: any) => {
                  if (!val) return 'Model Dependent';
                  if (Array.isArray(val)) return val.join(', ');
                  if (typeof val === 'object') {
                    return Object.entries(val)
                      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
                      .join(' | ');
                  }
                  return String(val);
                };

                return (
                  <div
                    key={ad.id}
                    className="p-3.5 rounded-2xl bg-stone-900/70 border border-white/10 space-y-2"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">{ad.name}</span>
                        <span className="text-[10px] text-stone-400 font-mono">({ad.id})</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {/* 1. Configuration Status */}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                            ad.status === 'CONFIGURED' || ad.status?.includes('CONFIGURED')
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                              : ad.status === 'MISSING_SECRET'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : ad.status === 'EVALUATION_ONLY'
                              ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                              : 'bg-stone-800 text-stone-300'
                          }`}
                        >
                          {ad.status}
                        </span>

                        {/* 2. Connection Status */}
                        {ad.connectionStatus && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                              ad.connectionStatus === 'CONNECTED'
                                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                : ad.connectionStatus === 'LOCAL'
                                ? 'bg-stone-700/50 text-stone-300 border border-stone-600'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            }`}
                          >
                            {ad.connectionStatus}
                          </span>
                        )}

                        {/* 3. Model Status */}
                        {ad.modelStatus && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                              ad.modelStatus === 'MODEL_AVAILABLE'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : ad.modelStatus === 'PENDING_QUOTE'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                            }`}
                          >
                            {ad.modelStatus}
                          </span>
                        )}

                        {/* 4. Quote Status */}
                        {ad.quoteStatus && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                              ad.quoteStatus === 'QUOTE_VERIFIED'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {ad.quoteStatus}
                          </span>
                        )}

                        {/* 5. Generation Test Status */}
                        {ad.generationTestStatus && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                              ad.generationTestStatus === 'GENERATION_TEST_PASSED' || ad.generationTestStatus === 'TEST_PASSED_LOCAL'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : 'bg-stone-800 text-stone-400 border border-stone-700'
                            }`}
                          >
                            {ad.generationTestStatus}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-stone-300 pt-1 border-t border-white/5">
                      <div>
                        <span className="text-stone-500 block text-[10px]">Model / Endpoints:</span>
                        <span className="font-mono text-amber-200">{ad.model || (ad.models && ad.models.join(', ')) || ad.note || 'Default'}</span>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px]">Secret Requirement:</span>
                        <span className="font-mono text-stone-300">{ad.secretName || 'None (Local)'}</span>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px]">Supported Resolutions:</span>
                        <span className="font-mono text-stone-300">{renderResolutions(ad.supportedResolutions)}</span>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px]">Pricing Status:</span>
                        <span className="font-mono text-stone-400">{ad.pricingStatus}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
            </div>

        {/* QUARANTINED TEMPLATES DETAILS MODAL (INSPECT OR EXPLICIT PERMANENT DELETE; R2 PROTECTED) */}
        {showQuarantineDetailsModal && (
          <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="w-full max-w-2xl max-h-[85dvh] rounded-3xl bg-[#121118] border border-rose-500/40 flex flex-col overflow-hidden shadow-2xl">
              <div className="shrink-0 p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-rose-500/20 border border-rose-500/35 flex items-center justify-center text-rose-300 shrink-0">
                    <AlertCircle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm sm:text-base font-bold text-white truncate">
                      Quarantined Templates Details
                    </h4>
                    <p className="text-[11px] text-stone-400 truncate">
                      Inspect or explicitly delete invalid records · R2 media stays protected
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={fetchQuarantinedTemplates}
                    disabled={loadingQuarantined}
                    aria-label="Refresh Quarantined List"
                    className="min-h-[36px] min-w-[36px] p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-stone-200 cursor-pointer flex items-center justify-center disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingQuarantined ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQuarantineDetailsModal(false)}
                    aria-label="Close Quarantined Details"
                    className="min-h-[36px] min-w-[36px] p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-stone-200 cursor-pointer flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
                {loadingQuarantined ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5">
                    <RefreshCw className="w-6 h-6 text-rose-300 animate-spin" />
                    <p className="text-xs font-semibold text-stone-200">Loading quarantined templates...</p>
                  </div>
                ) : quarantinedError ? (
                  <div className="p-4 rounded-2xl bg-rose-950/50 border border-rose-500/45 space-y-2.5 text-xs">
                    <div className="flex items-center gap-2 font-bold text-rose-200">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>Failed to Load Quarantine List</span>
                    </div>
                    <p className="text-rose-100/90 leading-relaxed">{quarantinedError}</p>
                    <button
                      type="button"
                      onClick={fetchQuarantinedTemplates}
                      className="px-3.5 py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/40 text-rose-100 font-bold cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                ) : quarantinedItems.length === 0 ? (
                  <div className="py-10 text-center space-y-1.5">
                    <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                    <p className="text-sm font-bold text-white">No Quarantined Templates Found</p>
                    <p className="text-xs text-stone-400">
                      Server currently reports zero quarantined template records.
                    </p>
                  </div>
                ) : (
                  quarantinedItems.map((entry, idx) => {
                    const tpl = entry?.template || {};
                    const tplId = tpl?.id || 'UNKNOWN_ID';
                    const tplName = tpl?.title || 'Untitled Template';
                    const tsText = entry?.quarantinedAt
                      ? new Date(entry.quarantinedAt).toLocaleString()
                      : 'Timestamp unavailable';
                    return (
                      <div
                        key={`${tplId}-${idx}`}
                        className="p-3.5 sm:p-4 rounded-2xl bg-black/50 border border-rose-500/25 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-bold text-white truncate">{tplName}</p>
                            <p className="text-[11px] font-mono text-stone-400 break-all">
                              ID: {tplId}
                            </p>
                          </div>
                          {tpl?.id && (
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowQuarantineDetailsModal(false);
                                  setActiveTab('templates');
                                  startEditTemplate(tpl as Template);
                                }}
                                className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Inspect in Editor</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setItemToDelete({
                                    type: 'template',
                                    id: tpl.id,
                                    title: tplName,
                                    isQuarantined: true
                                  })
                                }
                                className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/45 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete Permanently</span>
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/25 text-xs text-rose-100 leading-relaxed">
                          <span className="text-[10px] uppercase tracking-wider font-bold text-rose-300 block mb-0.5">
                            Validation Failure Reason
                          </span>
                          <span>{entry?.reason || 'No reason recorded by server.'}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-stone-400 tabular-nums">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>Quarantined At: {tsText}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="shrink-0 p-3.5 sm:px-5 border-t border-white/10 bg-stone-950/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
                <span>Templates are never auto-published or auto-deleted. Deleting a record adds a tombstone; R2 media files are never deleted automatically.</span>
                <button
                  type="button"
                  onClick={() => setShowQuarantineDetailsModal(false)}
                  className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* UNSAVED FORM CHANGES WARNING MODAL (NO window.confirm) */}
        {showUnsavedDiscardModal && (
          <div className="fixed inset-0 z-[72] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="w-full max-w-sm rounded-3xl bg-[#14131b] border border-amber-500/40 p-5 space-y-4 shadow-2xl">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/35 flex items-center justify-center text-amber-300 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white">Discard Unsaved Changes?</h4>
                  <p className="text-[11px] text-stone-400">
                    Your recent edits in this template form have not been saved.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowUnsavedDiscardModal(false);
                    setPendingExitAction(null);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-stone-200 bg-white/10 hover:bg-white/15 cursor-pointer"
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  onClick={() => executeExitAction(pendingExitAction || 'list')}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black cursor-pointer"
                >
                  Discard & Go Back
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PASTE RECIPE JSON MODAL OVERLAY */}
        {showPasteJsonModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <div className="w-full max-w-lg rounded-3xl bg-[#121118] border border-cyan-500/40 p-4 sm:p-5 space-y-3 shadow-2xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Edit2 className="w-4 h-4 text-cyan-400" />
                  <span>Paste Recipe JSON</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setShowPasteJsonModal(false)}
                  className="p-1 rounded-lg text-stone-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-[11px] text-stone-400">
                Paste an executable recipe JSON object. Valid keys: provider, model, workflow, prompt, inputType, aspectRatio, providerCostUsd.
              </p>

              <textarea
                value={pasteJsonText}
                onChange={(e) => {
                  setPasteJsonText(e.target.value);
                  setPasteJsonError(null);
                }}
                rows={8}
                placeholder={`{\n  "provider": "gemini",\n  "model": "gemini-omni-1.2-flash",\n  "workflow": "VIDEO_EDIT",\n  "prompt": "Cinematic slow-motion 60FPS video reel...",\n  "inputType": "IMAGE_OR_VIDEO"\n}`}
                className="w-full font-mono text-xs p-3 rounded-xl bg-black border border-white/15 text-stone-200 focus:border-cyan-400 focus:outline-none"
              />

              {pasteJsonError && (
                <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-800/60 text-xs text-rose-300">
                  {pasteJsonError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPasteJsonModal(false)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyPastedJson}
                  className="px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-black shadow cursor-pointer active:scale-95 transition-all"
                >
                  Validate & Apply Recipe
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STORAGE DIAGNOSTICS MODAL OVERLAY */}
        {showStorageDiagnostics && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="w-full max-w-lg rounded-3xl bg-[#121118] border border-amber-500/40 p-4 sm:p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white">Media Storage Engine Diagnostics</h4>
                    <span className="text-[10px] text-stone-400">Live authoritative check of R2 & Local fallback drivers</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStorageDiagnostics(false)}
                  className="p-1 rounded-lg text-stone-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Driver Status Card */}
              <div className="p-3.5 rounded-2xl bg-black/60 border border-white/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-stone-300">Active Storage Driver:</span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-black uppercase ${
                    storageStatus?.activeDriver === 'cloudflare_r2' && storageStatus?.r2LiveAuthenticated
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  }`}>
                    {storageStatus?.activeDriver === 'cloudflare_r2' && storageStatus?.r2LiveAuthenticated
                      ? 'Cloudflare R2 (Active & Verified)'
                      : 'Local Isolated Disk Storage (Fallback Active)'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-stone-400">R2 Authenticated Probe:</span>
                  <span className={`font-mono font-bold ${
                    storageStatus?.r2LiveAuthenticated ? 'text-emerald-400' : 'text-amber-400'
                  }`}>
                    {storageStatus?.r2LiveAuthenticated ? 'CONNECTED' : (storageStatus?.r2Configured ? 'AUTH PROBE FAILED' : 'NOT CONFIGURED (PENDING KEYS)')}
                  </span>
                </div>

                {storageStatus?.bucket && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-stone-400">R2 Bucket:</span>
                    <span className="font-mono text-stone-200">{storageStatus.bucket}</span>
                  </div>
                )}

                {storageStatus?.r2Error && (
                  <div className="p-2 rounded-xl bg-red-950/40 border border-red-500/30 text-[11px] text-red-300">
                    <span className="font-bold block">Probe Error:</span>
                    {storageStatus.r2Error}
                  </div>
                )}
              </div>

              {/* Missing Env Vars */}
              {storageStatus?.missingEnvVars && storageStatus.missingEnvVars.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Missing R2 Environment Variables for Cloudflare R2 Activation:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {storageStatus.missingEnvVars.map((v: string) => (
                      <span key={v} className="px-2 py-0.5 rounded-md bg-stone-900 border border-amber-500/40 text-[10px] font-mono font-bold text-amber-200">
                        {v}
                      </span>
                    ))}
                  </div>
                  <p className="text-[10.5px] text-stone-400 leading-relaxed">
                    Until these environment variables are provided in production Cloud Run, all uploaded media is safely stored and served from secure local disk storage (<code className="text-stone-300">.data/uploads</code>).
                  </p>
                </div>
              )}

              {/* Local Storage Stats */}
              {storageStatus?.localStats && (
                <div className="p-3 rounded-2xl bg-stone-900/60 border border-white/10 text-xs space-y-1">
                  <span className="font-bold text-stone-300 block">Local Disk Fallback Usage:</span>
                  <div className="flex items-center justify-between text-stone-400 text-[11px]">
                    <span>Directory:</span>
                    <span className="font-mono text-stone-300 truncate max-w-[240px]">{storageStatus.localStats.directory}</span>
                  </div>
                  <div className="flex items-center justify-between text-stone-400 text-[11px]">
                    <span>Files Stored:</span>
                    <span className="font-mono text-white font-bold">{storageStatus.localStats.fileCount} items</span>
                  </div>
                  <div className="flex items-center justify-between text-stone-400 text-[11px]">
                    <span>Total Size:</span>
                    <span className="font-mono text-emerald-400 font-bold">{storageStatus.localStats.totalSizeFormatted}</span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={fetchStorageStatus}
                  disabled={isTestingStorage}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTestingStorage ? 'animate-spin' : ''}`} />
                  <span>Run Live Storage Probe</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowStorageDiagnostics(false)}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 text-xs font-black cursor-pointer shadow active:scale-95"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* IN-APP CONFIRMATION MODAL FOR SECURE DELETION (NO IFRAME BLOCKING) */}
        {itemToDelete && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="w-full max-w-sm rounded-3xl bg-[#14131b] border border-rose-500/40 p-5 space-y-4 shadow-2xl">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white">Permanently Delete?</h4>
                  <p className="text-[11px] text-stone-400">
                    {itemToDelete.type === 'template' &&
                      (itemToDelete.isQuarantined
                        ? 'Quarantined template record (Firestore + tombstone)'
                        : 'Template from catalog and Firestore')}
                    {itemToDelete.type === 'scene' && 'Face Swap scene from catalog'}
                    {itemToDelete.type === 'banner' && 'Home hero banner'}
                    {itemToDelete.type === 'bannerPool' && 'Pricing banner from rotation pool'}
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-black/60 border border-white/10 text-xs text-stone-200">
                <span className="text-stone-400 block text-[10px] uppercase font-bold tracking-wider">Item:</span>
                <span className="font-semibold text-white truncate block mt-0.5">{itemToDelete.title}</span>
                <span className="font-mono text-[10px] text-stone-500 block truncate mt-0.5">ID: {itemToDelete.id}</span>
              </div>

              <p className="text-[11px] text-rose-300 leading-relaxed">
                {itemToDelete.isQuarantined
                  ? 'Only this quarantined template record will be removed from Firestore and added to config/deleted_template_ids so it cannot reappear. Shared R2 media files will NOT be deleted.'
                  : 'This action is permanent and cannot be undone. Are you sure you want to proceed?'}
              </p>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isDeletingItem}
                  onClick={() => setItemToDelete(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-stone-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeletingItem}
                  onClick={executeConfirmedDelete}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isDeletingItem ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Deleting...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Yes, Delete</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
          </>
        )}
      </motion.div>
    </div>
  );
};
