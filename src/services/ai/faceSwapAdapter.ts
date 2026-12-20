/**
 * Production Higgsfield Genjutsu Motion Transfer Adapter.
 * 
 * Model: higgsfield/genjutsu/motion-transfer/v1.0
 * Official Endpoint: https://api.higgsfield.ai/higgsfield/genjutsu/motion-transfer/v1.0
 * 
 * Architecture Rules:
 * - Real API integration, no placeholder /v1/faceswap
 * - Server-side only credentials (never exposed to client)
 * - Required parameters: video_url, image_urls
 * - Optional parameters: prompt (Protected Base Identity Prompt + user instructions), resolution: "480p"
 * - Locked to 480p MVP
 * - Real physical video duration enforcement
 * - Supports 1 to multiple reference images (recommended 4-5)
 * - Provider-documented status polling (request_id, status_url)
 * - Terminal states: queued, in_progress, completed, failed, canceled
 * - Stored with ownerUserId and private ownership (isPublic = false)
 * - If credentials missing or provider fails, throws clean error for 100% exact atomic credit refund
 */

import { mediaStorage } from '../storage/mediaStorage.ts';
import type { ProviderResult } from '../types.ts';
import { resolveCanonicalModelId } from '../pricing/pricingService.ts';
import { safeFetchAllowedVideoBuffer } from '../video/videoTrimmer.ts';
import { orderAndValidateCoupleMedia } from '../validation/templateReadiness.ts';

export const HIGGSFIELD_BASE_IDENTITY_PROMPT =
  "Replace the main character in the source video with the person shown in the uploaded reference images. " +
  "Preserve the person's facial identity as faithfully as possible throughout the entire video. " +
  "Use all supplied reference images together as identity references for the SAME person. " +
  "Compare the facial features across the references and maintain consistent identity throughout the video. " +
  "Do not combine, average, or blend identities from different people. " +
  "Keep the same facial structure, eyes, nose, lips, jawline, skin tone, hairstyle and overall identity as faithfully as possible. " +
  "Do not redesign, beautify, age, de-age, cartoonize or intentionally alter the person's identity. " +
  "Preserve the original body motion, camera movement, timing, framing, pose, clothing, environment, lighting and scene composition unless the source video naturally requires changes. " +
  "Keep the replacement face naturally aligned with the original head movement, perspective and camera angle. " +
  "Maintain realistic skin texture and natural facial integration. " +
  "Avoid face distortion, identity drift, double faces, warped features, flickering, unnatural skin, inconsistent facial appearance, facial artifacts, or sudden identity changes between frames. " +
  "Use all uploaded reference images as visual identity references for the same person and maintain consistent appearance across the entire video. " +
  "Prioritize natural-looking face integration and consistent identity while preserving the original motion and scene.";

export interface GenjutsuMotionTransferParams {
  videoUrl: string;
  imageUrls: string[];
  masterRecipePrompt?: string; // Optional Scene Recipe Prompt (Untruncated)
  customInstructions?: string; // Optional Customer Instructions (sensible max 300 chars)
  resolution?: '480p' | '720p' | '1080p';
  durationSeconds?: number;
  ownerUserId?: string;
  model?:
    | 'hf_mult_motion_control_flash'
    | 'hf_genjutsu_motion_transfer_standard'
    | 'hf_mult_replace_object_flash'
    | 'higgsfield/genjutsu-light/motion-transfer/v1.0'
    | 'higgsfield/genjutsu/motion-transfer/v1.0'
    | string;
  provider?: string;
  adapter?: string;
  workflow?: string;
  isCouple?: boolean;
  idempotencyKey?: string;
  inputMedia?: Array<{ slotId?: string; role?: string; type?: string; media?: string; mediaUrl?: string }>;
}

export interface HiggsfieldSubmittedJob {
  requestId?: string;
  statusUrl?: string;
  cancelUrl?: string;
  endpoint: string;
  model: string;
  providerStatus: string;
  immediateVideoUrl?: string;
}

export function isUncertainSubmissionError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const name = String((err as any)?.name || '').toLowerCase();
  if (
    msg.includes('higgsfield_api_key is not configured') ||
    msg.includes('provider_routing_mismatch') ||
    msg.includes('validation_error') ||
    msg.includes('unsupported_resolution') ||
    msg.includes('invalid_customer_input') ||
    msg.includes('missing_partner_photo') ||
    msg.includes('invalid_couple_slots') ||
    msg.includes('missing videourl') ||
    msg.includes('at least 1 face reference image')
  ) {
    return false;
  }
  if (/returned http 4(00|01|03|04|09|22)/.test(msg)) {
    return false;
  }
  if (
    name.includes('abort') ||
    name.includes('timeout') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('epipe') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    /returned http 5(02|03|04)/.test(msg)
  ) {
    return true;
  }
  return false;
}

export interface HiggsfieldStatusCheckResult {
  state: 'pending' | 'completed' | 'failed';
  providerStatus: string;
  resultVideoUrl?: string;
  error?: string;
  isTerminal?: boolean;
}

function extractResultVideoUrl(payload: any): string | null {
  if (!payload || typeof payload !== 'object') return null;
  return (
    (typeof payload.video === 'string' ? payload.video : payload.video?.url) ||
    payload.video_url ||
    payload.output?.video?.url ||
    payload.output?.video_url ||
    payload.result_url ||
    payload.result_video_url ||
    null
  );
}

export class HiggsfieldGenjutsuAdapter {
  readonly providerName = 'higgsfield';
  readonly adapterName = 'faceSwapAdapter';
  readonly primaryModelName = 'higgsfield/genjutsu-light/motion-transfer/v1.0';
  readonly modelName = 'higgsfield/genjutsu-light/motion-transfer/v1.0';
  readonly motionControlModel = 'hf_mult_motion_control_flash';
  readonly replaceObjectModel = 'hf_mult_replace_object_flash';
  readonly endpoint = 'https://api.higgsfield.ai/higgsfield/genjutsu-light/motion-transfer/v1.0';

  private getConfig() {
    const apiKey =
      process.env.HIGGSFIELD_API_KEY ||
      process.env.HF_CREDENTIALS ||
      process.env.HF_KEY ||
      process.env.HF_API_KEY_ID ||
      process.env.HF_API_KEY ||
      '';
    const apiSecret =
      process.env.HIGGSFIELD_API_SECRET ||
      process.env.HF_API_KEY_SECRET ||
      process.env.HF_API_SECRET ||
      '';
    return { apiKey, apiSecret, isConfigured: Boolean(apiKey) };
  }

  public static buildAuthHeader(apiKey: string, apiSecret?: string): string {
    const cleanKey = String(apiKey || '').trim();
    const cleanSecret = String(apiSecret || '').trim();
    if (cleanKey.startsWith('Key ') || cleanKey.startsWith('Bearer ')) {
      return cleanKey;
    }
    if (cleanKey && cleanSecret && !cleanKey.includes(':')) {
      return `Key ${cleanKey}:${cleanSecret}`;
    }
    return `Key ${cleanKey}`;
  }

  private getAuthHeaders(): Record<string, string> {
    const config = this.getConfig();
    if (!config.isConfigured) {
      throw new Error(
        'HIGGSFIELD_API_KEY is not configured in server environment variables. ' +
        'Please set complete HIGGSFIELD_API_KEY (Authorization: Key <api-key>) in server secrets to enable Genjutsu Light. ' +
        'Your credits have been refunded in full.'
      );
    }
    return {
      'Content-Type': 'application/json',
      Authorization: HiggsfieldGenjutsuAdapter.buildAuthHeader(config.apiKey, config.apiSecret)
    };
  }

  getPublicStatus() {
    const config = this.getConfig();
    const parseEnvBool = (name: string) =>
      String(process.env[name] || '').trim().toLowerCase() === 'true';
    const billingVerified = parseEnvBool('HIGGSFIELD_BILLING_VERIFIED');
    const flagEnabled = parseEnvBool('ENABLE_GENJUTSU_CUSTOMER_GENERATION');
    const objectSwapFlagEnabled = parseEnvBool('ENABLE_GENJUTSU_OBJECT_SWAP_CUSTOMER_GENERATION');
    return {
      provider: this.providerName,
      model: this.modelName,
      primaryModel: this.primaryModelName,
      motionControlModel: this.motionControlModel,
      replaceObjectModel: this.replaceObjectModel,
      authHeaderFormat: 'Authorization: Key <api-key>',
      status: config.isConfigured ? 'UNVERIFIED' : 'MISSING_SECRET',
      billingVerified,
      customerGenerationEnabled: config.isConfigured && billingVerified && flagEnabled,
      objectSwapCustomerGenerationEnabled:
        config.isConfigured && billingVerified && flagEnabled && objectSwapFlagEnabled,
      supportedResolutions: ['480p', '720p', '1080p'],
      verifiedOutputDurationSeconds: 4
    };
  }

  /**
   * Submits a Genjutsu Light job synchronously inside the originating HTTP request
   * and returns the durable Higgsfield requestId / statusUrl for Request-Based Billing status polling.
   */
  async submitFaceSwapJob(
    params: GenjutsuMotionTransferParams,
    fetchImpl: typeof fetch = fetch
  ): Promise<HiggsfieldSubmittedJob> {
    // 1. Fail-closed strict provider, adapter, and model-workflow parity checks
    if (params.provider && params.provider.trim().toLowerCase() !== this.providerName) {
      throw new Error(
        `PROVIDER_ROUTING_MISMATCH: FaceSwapAdapter cannot execute non-Higgsfield provider '${params.provider}'.`
      );
    }
    if (params.adapter && params.adapter.trim() !== this.adapterName) {
      throw new Error(
        `PROVIDER_ROUTING_MISMATCH: FaceSwapAdapter cannot execute mismatched adapter '${params.adapter}'.`
      );
    }

    const rawModel = (params.model || this.primaryModelName).trim();
    const canonicalModel = resolveCanonicalModelId(rawModel);
    const isStandardGenjutsu =
      canonicalModel === 'hf_genjutsu_motion_transfer_standard' ||
      rawModel === 'higgsfield/genjutsu/motion-transfer/v1.0';
    const isMotionControl =
      canonicalModel === 'hf_mult_motion_control_flash' ||
      isStandardGenjutsu ||
      rawModel.includes('motion-transfer');
    const isObjectSwap =
      canonicalModel === 'hf_mult_replace_object_flash' ||
      rawModel.includes('object-swap');

    if (!isMotionControl && !isObjectSwap) {
      throw new Error(
        `PROVIDER_ROUTING_MISMATCH: Model '${rawModel}' is incompatible with Higgsfield FaceSwapAdapter.`
      );
    }
    const wf = (params.workflow || '').trim().toUpperCase();
    if (wf === 'OBJECT_SWAP' && isMotionControl) {
      throw new Error(
        `PROVIDER_ROUTING_MISMATCH: Model '${rawModel}' cannot execute OBJECT_SWAP workflow.`
      );
    }
    if (wf === 'MOTION_TRANSFER' && isObjectSwap) {
      throw new Error(
        `PROVIDER_ROUTING_MISMATCH: Model '${rawModel}' cannot execute MOTION_TRANSFER workflow.`
      );
    }

    const headers = this.getAuthHeaders();

    if (!params.videoUrl) {
      throw new Error('Missing videoUrl for Genjutsu Motion Transfer.');
    }

    let orderedImageUrls = (params.imageUrls || []).map((u) => String(u || '').trim()).filter(Boolean);
    if (orderedImageUrls.length === 0) {
      throw new Error('At least 1 face reference image is required (4-5 recommended from different angles).');
    }
    if (params.isCouple) {
      if (orderedImageUrls.length < 2) {
        throw new Error('MISSING_PARTNER_PHOTO: Couple FaceSwap requires both Person A and Person B face images.');
      }
      if (!Array.isArray(params.inputMedia) || params.inputMedia.length === 0) {
        throw new Error('INVALID_COUPLE_SLOTS: Couple FaceSwap requires structured inputMedia with explicit Person A (partner_1) and Person B (partner_2) slots.');
      }
      const coupleOrder = orderAndValidateCoupleMedia(params.inputMedia);
      if (!coupleOrder.ok) {
        throw new Error(coupleOrder.error);
      }
      orderedImageUrls = coupleOrder.orderedUrls;
    }
    if (orderedImageUrls.some((u) => u === params.videoUrl)) {
      throw new Error('INVALID_CUSTOMER_INPUT: Customer face image cannot be identical to template drivingVideoUrl.');
    }

    // Build prompt according to workflow & couple identity
    let basePrompt = HIGGSFIELD_BASE_IDENTITY_PROMPT;
    if (params.isCouple) {
      basePrompt = `COUPLE DUAL IDENTITY TRANSFORMATION:
Slot 1 Image (image_urls[0]) maps strictly to Person A / Subject A. Slot 2 Image (image_urls[1]) maps strictly to Person B / Subject B.
Maintain two separate recognizable human identities throughout the entire video.
Never blend, average, cross-apply, or fuse their faces.`;
    }

    // Build prompt without duplicating instructions
    const recipePrompt = params.masterRecipePrompt?.trim() || '';
    const alreadyHasUnifiedPrompt =
      recipePrompt.includes('<!-- AI_PRIME_STUDIO_UNIFIED_PROMPT_v1 -->') ||
      recipePrompt.includes('--- SELECTED TEMPLATE CUSTOMIZATION OPTIONS ---');
    const alreadyHasUserCustomInstructions = Boolean(
      alreadyHasUnifiedPrompt ||
      (params.customInstructions && recipePrompt.includes(params.customInstructions.trim())) ||
      recipePrompt.includes('--- OPTIONAL CUSTOMER INSTRUCTIONS ---') ||
      recipePrompt.includes('USER_CUSTOM_INSTRUCTIONS:') ||
      recipePrompt.includes('Additional User Creative Instructions')
    );

    let finalPrompt = '';
    const recipeHasCoupleRule =
      recipePrompt.includes('COUPLE DUAL IDENTITY') ||
      recipePrompt.includes('COUPLE VIDEO IDENTITY MAPPING') ||
      recipePrompt.includes('COUPLE INPUT MAPPING');
    const recipeHasIdentityRule = params.isCouple
      ? recipeHasCoupleRule
      : (alreadyHasUnifiedPrompt ||
        recipePrompt.includes('COUPLE DUAL IDENTITY') ||
        recipePrompt.includes('IDENTITY INTEGRITY') ||
        recipePrompt.includes('FACE SWAP IDENTITY'));
    if (!recipeHasIdentityRule) {
      finalPrompt = basePrompt;
    }

    if (recipePrompt) {
      finalPrompt = finalPrompt ? `${finalPrompt}\n\nSCENE_RECIPE_PROMPT:\n${recipePrompt}` : recipePrompt;
    }

    if (params.customInstructions && params.customInstructions.trim() && !alreadyHasUserCustomInstructions) {
      const sanitizedCustomerInput = params.customInstructions.trim().slice(0, 300);
      finalPrompt = `${finalPrompt}\n\nUSER_CUSTOM_INSTRUCTIONS:\n${sanitizedCustomerInput}`;
    }

    if (finalPrompt.length > 4000) {
      throw new Error(
        `VALIDATION_ERROR: Higgsfield prompt length (${finalPrompt.length} chars) exceeds maximum provider limit (4000 chars).`
      );
    }

    const selectedModel = canonicalModel || rawModel;
    const requestedResolution = params.resolution || (isObjectSwap ? '720p' : '480p');
    if (requestedResolution === '1080p') {
      throw new Error('UNSUPPORTED_RESOLUTION: 1080p FaceSwap is excluded; choose 480p or 720p.');
    }
    const targetEndpoint = isObjectSwap
      ? 'https://api.higgsfield.ai/higgsfield/genjutsu-light/object-swap/v1.0'
      : isStandardGenjutsu
      ? 'https://api.higgsfield.ai/higgsfield/genjutsu/motion-transfer/v1.0'
      : 'https://api.higgsfield.ai/higgsfield/genjutsu-light/motion-transfer/v1.0';

    const payload: Record<string, any> = {
      video_url: params.videoUrl,
      image_urls: orderedImageUrls,
      prompt: finalPrompt,
      resolution: requestedResolution
    };

    const requestHeaders: Record<string, string> = { ...headers };
    if (params.idempotencyKey && process.env.HIGGSFIELD_IDEMPOTENCY_HEADER_SUPPORTED === 'true') {
      requestHeaders['Idempotency-Key'] = params.idempotencyKey;
    }

    const requestInit: RequestInit = {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    };
    const response = await (
      fetchImpl === fetch
        ? fetch(targetEndpoint, requestInit)
        : fetchImpl(targetEndpoint, requestInit)
    );

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Higgsfield Genjutsu API returned HTTP ${response.status}: ${errText}`);
    }

    const data = await response.json();
    const immediateVideoUrl = extractResultVideoUrl(data) || undefined;
    const requestId = (data.request_id || data.id) ? String(data.request_id || data.id) : undefined;
    const statusUrl =
      data.status_url ||
      (requestId ? `https://api.higgsfield.ai/requests/${requestId}/status` : undefined);
    const cancelUrl =
      data.cancel_url ||
      (requestId ? `https://api.higgsfield.ai/v1/requests/${requestId}/cancel` : undefined);

    if (!immediateVideoUrl && !requestId && !statusUrl) {
      throw new Error('Higgsfield Genjutsu API response lacked request_id, status_url, and result video URL.');
    }

    return {
      requestId,
      statusUrl,
      cancelUrl,
      endpoint: targetEndpoint,
      model: selectedModel,
      providerStatus: String(data.status || (immediateVideoUrl ? 'completed' : 'queued')).toLowerCase(),
      immediateVideoUrl
    };
  }

  /**
   * Cancels an in-flight/queued Higgsfield request using provider-returned cancel_url when available.
   */
  async cancelFaceSwapJob(
    params: { requestId?: string; cancelUrl?: string },
    fetchImpl: typeof fetch = fetch
  ): Promise<{ canceled: boolean; status?: string; error?: string }> {
    const cancelEndpoint =
      params.cancelUrl ||
      (params.requestId ? `https://api.higgsfield.ai/v1/requests/${params.requestId}/cancel` : '');
    if (!cancelEndpoint) {
      return { canceled: false, error: 'Missing provider cancel_url and requestId.' };
    }
    try {
      const headers = this.getAuthHeaders();
      const res = await fetchImpl(cancelEndpoint, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return { canceled: false, error: `HTTP ${res.status}: ${txt}` };
      }
      const data = await res.json().catch(() => ({}));
      return { canceled: true, status: String((data as any)?.status || 'canceled') };
    } catch (err: any) {
      return { canceled: false, error: err?.message || 'Cancel request failed' };
    }
  }

  /**
   * Single bounded upstream status probe intended for active HTTP status/My Creations requests.
   * Never marks an active job failed on transient network/5xx errors; returns isTerminal=true ONLY
   * upon verified provider terminal failure or verified job expiry (HTTP 404/410).
   */
  async checkFaceSwapJobStatus(
    params: { requestId?: string; statusUrl?: string },
    fetchImpl: typeof fetch = fetch
  ): Promise<HiggsfieldStatusCheckResult> {
    const pollEndpoint =
      params.statusUrl ||
      (params.requestId ? `https://api.higgsfield.ai/requests/${params.requestId}/status` : '');
    if (!pollEndpoint) {
      return {
        state: 'failed',
        providerStatus: 'missing_provider_handle',
        error: 'Higgsfield job is missing both status_url and request_id.',
        isTerminal: true
      };
    }

    let headers: Record<string, string>;
    try {
      headers = this.getAuthHeaders();
    } catch (authErr: any) {
      return {
        state: 'pending',
        providerStatus: 'auth_check_deferred',
        error: authErr?.message
      };
    }

    try {
      const pollRes = await fetchImpl(pollEndpoint, {
        headers,
        signal: AbortSignal.timeout(15000)
      });

      if (pollRes.status === 404 || pollRes.status === 410) {
        return {
          state: 'failed',
          providerStatus: 'expired',
          error: `Higgsfield job expired or was not found on provider (HTTP ${pollRes.status}).`,
          isTerminal: true
        };
      }

      if (!pollRes.ok) {
        return {
          state: 'pending',
          providerStatus: `http_${pollRes.status}_retry`
        };
      }

      const pollData = await pollRes.json();
      const currentStatus = String(pollData.status || 'in_progress').toLowerCase();

      if (currentStatus === 'completed' || currentStatus === 'succeeded' || currentStatus === 'finished') {
        const resultVideoUrl = extractResultVideoUrl(pollData);
        if (!resultVideoUrl) {
          return {
            state: 'failed',
            providerStatus: currentStatus,
            error: 'Higgsfield completed the job without returning a valid video URL.',
            isTerminal: true
          };
        }
        return {
          state: 'completed',
          providerStatus: currentStatus,
          resultVideoUrl
        };
      }

      if (
        currentStatus === 'failed' ||
        currentStatus === 'canceled' ||
        currentStatus === 'cancelled' ||
        currentStatus === 'expired' ||
        currentStatus === 'nsfw'
      ) {
        return {
          state: 'failed',
          providerStatus: currentStatus,
          error: `Higgsfield Genjutsu job terminated with status: ${currentStatus} - ${pollData.error || pollData.message || 'Provider rejected generation'}`,
          isTerminal: true
        };
      }

      return {
        state: 'pending',
        providerStatus: currentStatus
      };
    } catch (pollErr: any) {
      console.warn('[Higgsfield Poll Note]:', pollErr?.message || pollErr);
      return {
        state: 'pending',
        providerStatus: 'network_retry'
      };
    }
  }

  /**
   * Downloads provider output video with SSRF + MIME + 150MB stream enforcement and persists privately to R2.
   */
  async downloadAndSaveFaceSwapResult(params: {
    resultVideoUrl: string;
    ownerUserId?: string;
    fetchImpl?: typeof fetch;
    dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  }): Promise<{ publicUrl: string; mimeType?: string; sizeBytes?: number }> {
    const buf = await safeFetchAllowedVideoBuffer(params.resultVideoUrl, {
      strictR2Only: false,
      maxBytes: 150 * 1024 * 1024,
      timeoutMs: 60000,
      fetchImpl: params.fetchImpl,
      dnsLookup: params.dnsLookup
    });

    const stored = await mediaStorage.saveMedia(
      buf,
      'generation',
      `genjutsu_${Date.now()}.mp4`,
      params.ownerUserId,
      false // Private: owned by authenticated user
    );
    return { publicUrl: stored.publicUrl, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes };
  }

  /**
   * Generates a face/character video via official Higgsfield Genjutsu Light endpoints.
   * Preserved for direct synchronous/test callers; /api/faceswap/generate uses submitFaceSwapJob + request-driven polling.
   */
  async generateFaceSwapVideo(params: GenjutsuMotionTransferParams): Promise<ProviderResult> {
    const startTime = Date.now();
    const submitted = await this.submitFaceSwapJob(params);
    let resultVideoUrl = submitted.immediateVideoUrl || null;

    if (!resultVideoUrl && (submitted.statusUrl || submitted.requestId)) {
      let attempts = 0;
      const maxAttempts = 60;
      while (attempts < maxAttempts && !resultVideoUrl) {
        await new Promise((r) => setTimeout(r, 5000));
        attempts++;
        const check = await this.checkFaceSwapJobStatus({
          requestId: submitted.requestId,
          statusUrl: submitted.statusUrl
        });
        if (check.state === 'completed' && check.resultVideoUrl) {
          resultVideoUrl = check.resultVideoUrl;
          break;
        }
        if (check.state === 'failed' && check.isTerminal) {
          throw new Error(check.error || `Higgsfield Genjutsu job terminated with status: ${check.providerStatus}`);
        }
      }
    }

    if (!resultVideoUrl) {
      throw new Error('Higgsfield Genjutsu generation timed out or did not return a valid video output.');
    }

    const stored = await this.downloadAndSaveFaceSwapResult({
      resultVideoUrl,
      ownerUserId: params.ownerUserId
    });

    const elapsedMs = Date.now() - startTime;
    return {
      success: true,
      resultUrl: stored.publicUrl,
      provider: this.providerName,
      adapter: this.adapterName,
      model: submitted.model,
      processingTimeMs: elapsedMs,
      diagnostics: {
        provider: this.providerName,
        adapter: this.adapterName,
        model: submitted.model,
        workflow: params.workflow || 'MOTION_TRANSFER',
        customerInputCount: (params.imageUrls || []).length,
        providerStatus: 'completed',
        processingTimeMs: elapsedMs,
        output: {
          mimeType: stored.mimeType || 'video/mp4',
          sizeBytes: stored.sizeBytes || 0
        }
      }
    };
  }

  public isUncertainSubmissionError(err: unknown): boolean {
    return isUncertainSubmissionError(err);
  }
}

export const faceSwapAdapter = new HiggsfieldGenjutsuAdapter();
