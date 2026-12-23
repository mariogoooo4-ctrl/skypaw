export type EffectType = 'snow' | 'rain' | 'sakura' | 'fireflies' | 'starfall' | 'autumnLeaves' | 'pollen';

export interface Effect {
  id: EffectType;
  name: string;
  description: string;
  accentColor: string;
  particleColor: string;
}

export const effects: Effect[] = [
  {
    id: 'snow',
    name: 'Snow',
    description:
      'Soft snowflakes drift gently across the screen, creating a peaceful winter atmosphere with varying fall speeds and sizes.',
    accentColor: '#93c5fd',
    particleColor: 'rgba(200, 220, 255, 0.85)',
  },
  {
    id: 'rain',
    name: 'Rain',
    description:
      'Realistic rainfall traces fine silver lines across the display. Pairs perfectly with dark, moody wallpapers.',
    accentColor: '#60a5fa',
    particleColor: 'rgba(140, 180, 240, 0.6)',
  },
  {
    id: 'sakura',
    name: 'Blossom Petals',
    description:
      'Cherry blossom petals sway, spin and flip on a spring breeze as they drift down.',
    accentColor: '#f9a8d4',
    particleColor: 'rgba(249, 168, 212, 0.9)',
  },
  {
    id: 'fireflies',
    name: 'Fireflies',
    description:
      'Soft golden lights drift and pulse through warm summer evenings, fading in and out like tiny lanterns.',
    accentColor: '#d4972a',
    particleColor: 'rgba(240, 190, 60, 0.9)',
  },
  {
    id: 'starfall',
    name: 'Starfall',
    description:
      'Shooting stars trace silver arcs across a deep midnight sky, each one a brief brilliant streak of light.',
    accentColor: '#e2e8f4',
    particleColor: 'rgba(226, 232, 244, 0.95)',
  },
  {
    id: 'autumnLeaves',
    name: 'Autumn Leaves',
    description:
      'Crimson and golden leaves drift lazily from above, settling on window edges and the floor in a gentle autumn breeze.',
    accentColor: '#d97706',
    particleColor: 'rgba(217, 119, 6, 0.9)',
  },
  {
    id: 'pollen',
    name: 'Spring Pollen',
    description:
      'Tiny warm motes hang and drift in soft sunlight, catching the light now and then.',
    accentColor: '#facc15',
    particleColor: 'rgba(255, 236, 170, 0.9)',
  },
];
