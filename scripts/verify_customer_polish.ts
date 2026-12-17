import fs from 'fs';
import path from 'path';
import {
  polishCatalogText,
  polishFaceSwapScenes,
  polishTemplates
} from '../src/utils/catalogDisplayPolish';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}
const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');

console.log('\n=== Customer-test polish verification ===\n');

// --- Spelling fixes (display only) ---
assert(polishCatalogText('Face Swap & Viral Music Video Cinematic Tamplates') === 'Face Swap & Viral Music Video Cinematic Templates', 'Tamplates -> Templates');
assert(polishCatalogText('Tranding Dance & Charector Swap') === 'Trending Dance & Character Swap', 'Tranding/Charector fixed');
assert(polishCatalogText('TRANDING') === 'TRENDING', 'Upper-case style kept');
assert(polishCatalogText('Fighting here Scene') === 'Fighting Hero Scene', 'Fighting here Scene fixed');
assert(polishCatalogText('Love couple Entry') === 'Love Couple Entry', 'Love couple Entry fixed');
assert(polishCatalogText(polishCatalogText('Tranding Tamplates')) === polishCatalogText('Tranding Tamplates'), 'Polish is idempotent');
assert(polishCatalogText('Trending Templates') === 'Trending Templates', 'Correct text untouched');

// --- Scenes: generation fields and ids must not change ---
const scenes = [
  { id: 'fsv_1796393514018_3a8b70', title: 'Fighting scene protecting girl', category: 'Action & Supercar', creditCost: 45, masterRecipePrompt: 'Tranding recipe stays as is', tags: ['Face Swap'] },
  { id: 'fsv_1796391543422_2de84d', title: 'Fighting here Scene', category: 'Travel & Lifestyle', creditCost: 45, tags: ['Face Swap', 'face swap'] },
  { id: 'fsv_1792932286760_587caf', title: 'Village Surprise Dance', category: 'Tranding Dance & Charector Swap', creditCost: 45, tags: [] }
];
const polishedScenes = polishFaceSwapScenes(scenes);
assert(polishedScenes[1].title === 'Fighting Hero Scene', 'Scene title polished');
assert(polishedScenes[1].category === 'Action & Supercar', 'Fight scene moved next to its sibling category');
assert(polishedScenes[1].tags.length === 1, 'Duplicate tags removed');
assert(polishedScenes[2].category === 'Trending Dance & Character Swap', 'Scene category spelling fixed');
assert(polishedScenes[0].masterRecipePrompt === 'Tranding recipe stays as is', 'Server recipe prompt is never edited');
assert(polishedScenes.every((s, i) => s.id === scenes[i].id && s.creditCost === scenes[i].creditCost), 'Ids and credit costs unchanged');
assert(scenes[1].category === 'Travel & Lifestyle', 'Input objects are not mutated');

const fixedAlready = polishFaceSwapScenes([{ id: 'fsv_1796391543422_2de84d', title: 'X', category: 'Action', tags: [] }]);
assert(fixedAlready[0].category === 'Action', 'Admin-fixed category is never overridden');

// --- Templates ---
const tpls = [
  { id: 'tpl_1796397277697_7c5cca', title: 'A beautiful cinematic Diwali night portrait on a rooftop with warm diyas and soft bokeh lights', category: 'Festival', tags: [] },
  { id: 'tpl_bali_resort_morning', title: 'Neon Attitude Portrait', description: 'Morning at a Bali jungle resort', tags: ['Bali', 'Tropical', 'Resort', 'Neon'] },
  { id: 'tpl_full_swag_1', title: 'Full Swag', description: 'Stay stylish', tags: ['Swag'] }
];
const pt = polishTemplates(tpls);
assert(pt[0].title === 'Diwali Rooftop Glow Portrait', 'Long prompt title replaced by short name');
assert(!/bali|resort|jungle/i.test(`${pt[1].description} ${((pt[1].tags || []) as string[]).join(' ')}`), 'Old Bali description/tags removed from neon template');
const neonTags = (pt[1].tags || []) as string[];
assert(neonTags.includes('Neon') && neonTags.includes('Portrait'), 'Neon template tags are correct');
assert(pt[2].title === 'Full Swag' && pt[2].description === 'Stay stylish', 'Other templates untouched');
const adminFixed = polishTemplates([{ id: 'tpl_1796397277697_7c5cca', title: 'Diwali Glow', tags: [] }]);
assert(adminFixed[0].title === 'Diwali Glow', 'Admin-fixed title is not overridden');

// --- Source-level regression guards for the owner-approved fixes ---
const card = read('src/components/TemplateCard.tsx');
assert(/openFaceSwapModal\('preset', scene\)/.test(card), 'Face Swap scene card opens that scene (preset mode)');
assert(!/\buses\b/.test(card.replace(/\/\/.*$/gm, '')) || !/k uses/.test(card), 'Fake "N k uses" numbers removed from cards');
const templatesView = read('src/views/TemplatesView.tsx');
assert(/openFaceSwapModal\('upload', null\)/.test(templatesView) || /openFaceSwapModal\('upload'/.test(read('src/context/AppContext.tsx')), 'Create Own keeps opening upload mode');
const creations = read('src/views/CreationsView.tsx');
assert(!/Failed \(Refunded\)/.test(creations), 'Creations no longer shows "Failed (Refunded)" for every failure');
const profile = read('src/views/ProfileView.tsx');
assert(/Sign out/.test(profile) && /logout\(\)/.test(profile), 'Profile has a working Sign out');
assert(!/confirm\(/.test(profile.replace(/confirmAction|onConfirm/g, '')), 'No native browser confirm() in Profile');
assert(!/v2\.4/.test(profile), 'Hard-coded "v2.4" removed');
const sub = read('src/config/subscriptionConfig.ts');
assert(!/Trail Offer/.test(sub) && /Trial Offer/.test(sub), 'Trail -> Trial spelling fixed');
const app = read('src/context/AppContext.tsx');
assert(!/SEED_FACE_SWAP_SCENES/.test(app), 'Customer app no longer starts with demo Face Swap scenes');
const featured = read('src/components/FaceSwapFeaturedCard.tsx');
assert(!/images\.unsplash\.com/.test(featured.slice(0, featured.indexOf('export const isDeadExternalVideo'))), 'Featured card fallback has no demo imagery');

console.log(`\nPassed: ${passed}  Failed: ${failed}`);
if (failed > 0) process.exit(1);
