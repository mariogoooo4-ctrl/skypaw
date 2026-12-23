import { useMemo, memo, CSSProperties } from 'react';
import { EffectType } from '../data/effects';

interface Props {
  type: EffectType;
  count?: number;
}

function getParticles(type: EffectType, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    left: `${(i / count) * 100 + Math.sin(i * 1.3) * 8}%`,
    delay: `${(i / count) * 2.5}s`,
    size: type === 'rain' ? 1 : type === 'sakura' ? 5 : type === 'starfall' ? 2 : 3,
    duration: type === 'rain' ? '0.9s' : type === 'starfall' ? '1.4s' : '2.4s',
  }));
}

function EffectParticles({ type, count = 20 }: Props) {
  const particles = useMemo(() => getParticles(type, count), [type, count]);

  const getStyle = (p: ReturnType<typeof getParticles>[0], i: number): CSSProperties => {
    const base: CSSProperties = {
      left: p.left,
      top: type === 'starfall' ? `${10 + (i % 4) * 10}%` : '-5%',
      animationDuration: p.duration,
      animationDelay: p.delay,
      animationIterationCount: 'infinite',
      animationTimingFunction: 'linear',
    };

    switch (type) {
      case 'snow':
        return {
          ...base,
          width: `${p.size}px`, height: `${p.size}px`,
          background: 'rgba(200,220,255,0.85)',
          borderRadius: '50%',
          animationName: 'snow-fall',
        };
      case 'rain':
        return {
          ...base,
          width: '1px', height: '10px',
          background: 'rgba(140,180,240,0.65)',
          borderRadius: '1px',
          animationName: 'rain-line',
        };
      case 'sakura':
        return {
          ...base,
          width: `${p.size}px`, height: `${p.size - 1}px`,
          background: 'rgba(249,168,212,0.9)',
          borderRadius: '50%',
          animationName: 'sakura-fall',
        };
      case 'fireflies':
        return {
          ...base,
          width: `${p.size - 1}px`, height: `${p.size - 1}px`,
          background: 'rgba(240,190,60,0.9)',
          borderRadius: '50%',
          boxShadow: '0 0 4px rgba(240,190,60,0.7)',
          animationName: 'firefly-pulse',
        };
      case 'starfall':
        return {
          ...base,
          width: '1px', height: '8px',
          background: 'rgba(226,232,244,0.95)',
          borderRadius: '1px',
          animationName: 'star-streak',
        };
      case 'autumnLeaves': {
        const leafColors = ['rgba(217,119,6,0.9)','rgba(185,65,20,0.9)','rgba(234,170,30,0.9)','rgba(160,80,20,0.85)'];
        return {
          ...base,
          width: `${p.size + 1}px`, height: `${p.size - 1}px`,
          background: leafColors[i % leafColors.length],
          borderRadius: '60% 40% 60% 40% / 50% 50% 50% 50%',
          animationName: 'leaf-fall',
          animationDuration: '3.2s',
        };
      }
      default:
        return base;
    }
  };

  return (
    <>
      {particles.map((p, i) => (
        <div key={i} className="particle" style={getStyle(p, i)} />
      ))}
    </>
  );
}

export default memo(EffectParticles);
