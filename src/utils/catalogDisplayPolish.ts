/**
 * Customer-facing text polish for the public template / Face Swap scene catalogue.
 *
 * WHY THIS EXISTS
 * Several live catalogue records contain typing mistakes (for example "Tranding", "Charector", "Tamplates"),
 * one template title is a whole AI prompt sentence, and one template still carries the description/tags of an
 * older design. Admin can fix those records, but until that happens customers must not see them.
 *
 * SAFETY RULES
 *  - DISPLAY ONLY. Applied on the client after the public catalogue is fetched. Nothing is written back to
 *    Firestore, nothing is migrated, no ids change.
 *  - Never touches generation fields (masterRecipePrompt, recipe, provider, model, credit cost, URLs, ids).
 *  - Every per-record override only fires while the record still has the known wrong "signature". As soon as
 *    Admin fixes the record, the override simply stops matching and the Admin value is shown unchanged.
 *  - Pure and idempotent: polishing already-polished data returns the same data.
 */

type Replacement = { pattern: RegExp; fix: (match: string) => string };

/** Keep the original capitalisation style of the mistyped word (TRANDING -> TRENDING, Tranding -> Trending). */
const keepCase = (match: string, correct: string): string => {
  if (match === match.toUpperCase() && match.length > 1) return correct.toUpperCase();
  if (match[0] === match[0].toUpperCase()) return correct[0].toUpperCase() + correct.slice(1);
  return correct.toLowerCase();
};

const WORD_FIXES: Replacement[] = [
  { pattern: /\btamplates?\b/gi, fix: (m) => keepCase(m, m.toLowerCase().endsWith('s') ? 'templates' : 'template') },
  { pattern: /\btranding\b/gi, fix: (m) => keepCase(m, 'trending') },
  { pattern: /\bcharectors?\b/gi, fix: (m) => keepCase(m, m.toLowerCase().endsWith('s') ? 'characters' : 'character') },
  { pattern: /\bfighting here scene\b/gi, fix: () => 'Fighting Hero Scene' },
  { pattern: /\blove couple entry\b/gi, fix: () => 'Love Couple Entry' }
];

export function polishCatalogText(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) return typeof value === 'string' ? value : '';
  let out = value;
  for (const { pattern, fix } of WORD_FIXES) {
    out = out.replace(pattern, (m) => fix(m));
  }
  return out;
}

const polishList = (list: unknown): string[] | undefined => {
  if (!Array.isArray(list)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const fixed = polishCatalogText(item).trim();
    if (!fixed) continue;
    const key = fixed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(fixed);
  }
  return result;
};

// ---------------------------------------------------------------------------------------------------------
// Face Swap scenes
// ---------------------------------------------------------------------------------------------------------

const FIGHT_SCENE_SIBLING_ID = 'fsv_1796393514018_3a8b70'; // "Fighting scene protecting girl"
const FIGHT_SCENE_WRONG_CATEGORY_ID = 'fsv_1796391543422_2de84d'; // fight scene wrongly filed as "Travel & Lifestyle"

export function polishFaceSwapScenes<T extends Record<string, any>>(scenes: T[]): T[] {
  if (!Array.isArray(scenes)) return scenes;
  const byId = new Map<string, T>();
  for (const s of scenes) if (s && typeof s.id === 'string') byId.set(s.id, s);

  return scenes.map((scene) => {
    if (!scene || typeof scene !== 'object') return scene;
    const next: Record<string, any> = { ...scene };

    if (typeof next.title === 'string') next.title = polishCatalogText(next.title);
    if (typeof next.description === 'string') next.description = polishCatalogText(next.description);
    if (typeof next.category === 'string') next.category = polishCatalogText(next.category);
    const categories = polishList(next.categories);
    if (categories) next.categories = categories;
    const tags = polishList(next.tags);
    if (tags) next.tags = tags;

    // A fight scene that was filed under "Travel & Lifestyle": show it next to its sibling fight scene.
    if (next.id === FIGHT_SCENE_WRONG_CATEGORY_ID && /travel\s*&\s*lifestyle/i.test(String(next.category || ''))) {
      const sibling = byId.get(FIGHT_SCENE_SIBLING_ID);
      const siblingCategory = sibling && typeof sibling.category === 'string' ? polishCatalogText(sibling.category) : '';
      if (siblingCategory && !/travel\s*&\s*lifestyle/i.test(siblingCategory)) {
        next.category = siblingCategory;
        if (Array.isArray(next.categories)) {
          next.categories = next.categories.map((c: string) =>
            /travel\s*&\s*lifestyle/i.test(c) ? siblingCategory : c
          );
        }
      }
    }
    return next as T;
  });
}

export function polishFaceSwapCategories(categories: string[]): string[] {
  const list = polishList(categories);
  return list || [];
}

// ---------------------------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------------------------

const LONG_PROMPT_TITLE_LIMIT = 64;

const DIWALI_PROMPT_TEMPLATE_ID = 'tpl_1796397277697_7c5cca';
const BALI_NEON_TEMPLATE_ID = 'tpl_bali_resort_morning';

export function polishTemplates<T extends Record<string, any>>(templates: T[]): T[] {
  if (!Array.isArray(templates)) return templates;

  return templates.map((tpl) => {
    if (!tpl || typeof tpl !== 'object') return tpl;
    const next: Record<string, any> = { ...tpl };

    if (typeof next.title === 'string') next.title = polishCatalogText(next.title);
    if (typeof next.description === 'string') next.description = polishCatalogText(next.description);
    if (typeof next.category === 'string') next.category = polishCatalogText(next.category);
    const tags = polishList(next.tags);
    if (tags) next.tags = tags;

    // A whole AI prompt sentence was saved as the card title -> show a short customer-friendly name.
    if (
      next.id === DIWALI_PROMPT_TEMPLATE_ID &&
      typeof next.title === 'string' &&
      next.title.length > LONG_PROMPT_TITLE_LIMIT &&
      /diwali/i.test(next.title)
    ) {
      next.title = 'Diwali Rooftop Glow Portrait';
    }

    // "Neon Attitude Portrait" still carried the description/tags of the older Bali resort design.
    if (
      next.id === BALI_NEON_TEMPLATE_ID &&
      /neon/i.test(String(next.title || '')) &&
      /(bali|jungle|resort)/i.test(`${next.description || ''} ${(next.tags || []).join(' ')}`)
    ) {
      next.description =
        'A bold seated neon portrait with a confident attitude caption. Upload your photo and get a stylish, share-ready look.';
      const oldTags: string[] = Array.isArray(next.tags) ? next.tags : [];
      const kept = oldTags.filter((t) => !/(bali|tropical|resort|jungle|travel|vacation|beach)/i.test(t));
      const wanted = ['Neon', 'Portrait', 'Attitude'];
      const merged = [...kept];
      for (const w of wanted) if (!merged.some((t) => t.toLowerCase() === w.toLowerCase())) merged.push(w);
      next.tags = merged;
    }

    return next as T;
  });
}
