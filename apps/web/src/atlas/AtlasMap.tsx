import { useId, useLayoutEffect, useRef, useState } from 'react';
import { LocateFixed, Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { Region } from '@wuyu/shared';
import { regionName } from '../ui/index.ts';
import type { MapRegion } from './catalog.ts';

// Hit areas follow the painting; they aren't canonical borders or travel routes.
const regions = [
  { id: 'beihai', x: 50, y: 17, area: 'M0 0H1000L672 193 500 217 328 193Z' },
  { id: 'xihuang', x: 21, y: 43, area: 'M0 0L328 193 372 312 328 432 0 625Z' },
  { id: 'zhongtian', x: 51, y: 47, area: 'M328 193L500 217 672 193 628 312 672 432 500 408 328 432 372 312Z' },
  { id: 'dongcang', x: 82, y: 45, area: 'M1000 0L672 193 628 312 672 432 1000 625Z' },
  { id: 'nanman', x: 50, y: 74, area: 'M0 625H1000L672 432 500 408 328 432Z' },
] as const;

interface MapProps {
  selected: MapRegion;
  here: Region | undefined;
  location: string | undefined;
  painting: boolean;
  toggle: () => void;
  onRegion: (region: MapRegion) => void;
  onLocate: () => void;
}

export function AtlasMap({ selected, here, location, painting, toggle, onRegion, onLocate }: MapProps) {
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [hover, setHover] = useState<MapRegion>();
  const view = useRef<HTMLDivElement>(null);
  const glow = useId();
  const selectedPin = regions.find(({ id }) => id === selected)!;
  const pin = regions.find(({ id }) => id === hover) ?? selectedPin;
  useLayoutEffect(() => {
    if (!zoomed || !view.current) return;
    const paper = view.current;
    paper.scrollLeft = paper.scrollWidth * selectedPin.x / 100 - paper.clientWidth / 2;
    paper.scrollTop = paper.scrollHeight * selectedPin.y / 100 - paper.clientHeight / 2;
    paper.focus({ preventScroll: true });
  }, [zoomed, selectedPin]);
  return (
    <div className="wy-atlas-map" role="group" aria-label="五域方位">
      {!failed && <div ref={view} className="wy-atlas-canvas" data-zoomed={zoomed || undefined}
        tabIndex={zoomed ? 0 : undefined}
        onPointerDown={event => {
          if (zoomed && event.pointerType === 'mouse' && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (event.pointerType === 'mouse' && event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.scrollBy(-event.movementX, -event.movementY);
          }
        }}>
        <img draggable="false" src="/art/atlas.webp" alt="五域山河图"
          onError={() => { setFailed(true); if (painting) toggle(); }} />
      </div>}
      {!painting && <>
        <svg aria-hidden="true" viewBox="0 0 1000 625" preserveAspectRatio="none" className="wy-atlas-zones"
          onPointerLeave={() => setHover(undefined)}>
          <defs>
            <radialGradient id={glow}>
              <stop stopColor="#ffe495" stopOpacity=".62" />
              <stop offset="1" stopColor="#ffe495" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse cx={pin.x * 10} cy={pin.y * 6.25} rx="147" ry="126" fill={'url(#' + glow + ')'} />
          {regions.map(({ id, area }) => <path key={id} d={area} fill="transparent"
            onPointerEnter={() => setHover(id)} onClick={() => onRegion(id)} />)}
        </svg>
        {regions.map(({ id, x, y }) => (
          <button key={id} type="button" className="wy-atlas-pin" aria-pressed={selected === id}
            aria-current={here === id ? 'location' : undefined} aria-label={regionName(id)}
            data-highlighted={hover === id || undefined}
            style={{ left: x + '%', top: y + '%' }} onClick={() => onRegion(id)}
            onPointerEnter={() => setHover(id)} onPointerLeave={() => setHover(undefined)}>
            <svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
              <path stroke="var(--edge)" fill="var(--silk)" d="M9 1H91Q92 8 99 9V35Q92 36 91 43H9Q8 36 1 35V9Q8 8 9 1Z" />
              <path stroke="var(--edge)" fill="none" d="M12 4H88Q89 11 96 12V32Q89 33 88 40H12Q11 33 4 32V12Q11 11 12 4Z" />
              <path fill="var(--edge)" d="M11 18L15 22 11 26 7 22ZM89 18L93 22 89 26 85 22Z" />
            </svg>
            <span>{regionName(id)}</span>
            {here === id && <i aria-hidden="true" />}
          </button>
        ))}
        {here && <button type="button" className="wy-atlas-control wy-atlas-current" onClick={onLocate}
          aria-label={'查看所在位置，' + (location ?? regionName(here))}>
          <LocateFixed size={16} aria-hidden="true" /><span>{location ?? regionName(here)}</span>
        </button>}
      </>}
      {painting && <button type="button" className="wy-atlas-control wy-atlas-zoom" onClick={() => setZoomed(x => !x)}>
        {zoomed ? <ZoomOut size={17} aria-hidden="true" /> : <ZoomIn size={17} aria-hidden="true" />}
        {zoomed ? '全图' : '放大'}
      </button>}
      {!failed && <button type="button" className="wy-atlas-control wy-atlas-enlarge"
        onClick={() => { setZoomed(false); setHover(undefined); toggle(); }}
        aria-label={painting ? '返回舆图' : '放大赏画'}>
        {painting ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
        {painting ? '返回舆图' : '赏画'}
      </button>}
    </div>
  );
}
