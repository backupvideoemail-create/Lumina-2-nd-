import type { FaceSwapScene } from '../types/index.ts';

export const LIP_SYNC_MASTER_RECIPE_PROMPT =
  "Lip-sync and natural dialogue delivery scene recipe: Match natural mouth movement, phoneme-level lip synchronization, expressive facial articulation, and realistic jaw motion with the underlying dialogue and expressions of the driving sequence while strictly preserving the person's facial identity, skin tone, natural eye-gaze, and head orientation.";

export const SEED_FACE_SWAP_SCENES: FaceSwapScene[] = [
  {
    id: 'fsv_trending_dance_stage',
    title: 'Viral Instagram Reels Sequence',
    description: 'Electrifying neon stage choreography with fluid hip-hop footwork, viral bass drops, and dynamic spotlight sweeps. Your face seamlessly mapped onto the dancer.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1547153760-18fc86324498?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 9,
    aspectRatio: '9:16',
    category: 'Dance & Viral',
    tags: ['Face Swap', 'Dance', 'Instagram Reels', 'TikTok Dance', 'Viral Trend'],
    masterRecipePrompt: LIP_SYNC_MASTER_RECIPE_PROMPT,
    coverSource: 'auto',
    demoVideoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-girl-dancing-happy-in-a-party-with-lights-40915-large.mp4'
  },
  {
    id: 'fsv_monaco_racer',
    title: 'Monaco GP Supercar Driver',
    description: 'High-speed cockpit track sequence with carbon fiber helmet visor flip seamlessly revealing your face.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 8,
    aspectRatio: '9:16',
    category: 'Action & Supercar',
    tags: ['Face Swap', 'Reels', 'Monaco', 'Racing', 'Cinematic']
  },
  {
    id: 'fsv_cannes_gala',
    title: 'Cannes Red Carpet Premiere',
    description: 'Walk the Palais des Festivals red carpet under flashing paparazzi strobes and evening gala glamour.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 10,
    aspectRatio: '9:16',
    category: 'Red Carpet & Luxury',
    tags: ['Face Swap', 'Red Carpet', 'Cannes', 'Glamour', 'Viral']
  },
  {
    id: 'fsv_cyber_blade',
    title: 'Neo-Tokyo Cyber Samurai',
    description: 'Blade runner neon night street with holographic rain droplets, anamorphic lens flares, and intense eye-lock.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1542051841857-5f90071e7989?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 9,
    aspectRatio: '9:16',
    category: 'Sci-Fi & Cyberpunk',
    tags: ['Face Swap', 'Cyberpunk', 'Tokyo', 'Sci-Fi', 'Anamorphic']
  },
  {
    id: 'fsv_royal_maharaja',
    title: 'Maharaja Palace Coronation',
    description: 'Gold-embroidered royal sherwani, emerald necklace, and candlelit palace marble courtyard coronation.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1610030469983-98e550d6193c?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=300&q=80',
    creditCost: 40,
    durationSeconds: 8,
    aspectRatio: '9:16',
    category: 'Royal & Festive',
    tags: ['Face Swap', 'Royal', 'Festival', 'Maharaja', 'Gold']
  },
  {
    id: 'fsv_sunset_yacht',
    title: 'Amalfi Coast Luxury Yacht',
    description: 'Sun-drenched Mediterranean yacht cruise with golden hour sea spray and champagne toast.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1469854523086-cc02fe5d8800?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=300&q=80',
    creditCost: 40,
    durationSeconds: 8,
    aspectRatio: '9:16',
    category: 'Travel & Lifestyle',
    tags: ['Face Swap', 'Yacht', 'Amalfi', 'Summer', 'Old Money']
  },
  {
    id: 'fsv_runway_vogue',
    title: 'Paris Fashion Week Finale',
    description: 'Lead the runway finale in haute couture tailoring with synchronized spotlight track and crowd reaction.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 10,
    aspectRatio: '9:16',
    category: 'High Fashion',
    tags: ['Face Swap', 'Runway', 'Vogue', 'Paris', 'Editorial']
  }
];
