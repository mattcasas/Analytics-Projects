import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import landUrl from '../data/land.geojson?url';
import type { Scenario } from '../sim/types';
import type { ShipFrame } from './frames';
import { stateLabel } from './labels';
import { theme } from './theme';

interface Props {
  scenario: Scenario;
  ships: ShipFrame[];
  track: [number, number][] | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

type FC = GeoJSON.FeatureCollection;
const empty: FC = { type: 'FeatureCollection', features: [] };

/** Keeps a longitude within 180 degrees of a reference so lines never wrap the long way round. */
function unwrap(lon: number, ref: number): number {
  while (lon - ref > 180) lon -= 360;
  while (lon - ref < -180) lon += 360;
  return lon;
}

function graticule(step = 10): FC {
  const features: GeoJSON.Feature[] = [];
  for (let lon = -180; lon <= 180; lon += step) {
    features.push({
      type: 'Feature',
      properties: { major: lon % 30 === 0 },
      geometry: { type: 'LineString', coordinates: [[lon, -80], [lon, 0], [lon, 80]] },
    });
  }
  for (let lat = -80; lat <= 80; lat += step) {
    const coords: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) coords.push([lon, lat]);
    features.push({ type: 'Feature', properties: { major: lat % 30 === 0 }, geometry: { type: 'LineString', coordinates: coords } });
  }
  return { type: 'FeatureCollection', features };
}

function scenarioLayers(s: Scenario): { zones: FC; depots: FC } {
  return {
    zones: {
      type: 'FeatureCollection',
      features: s.zones.map((z) => ({
        type: 'Feature',
        properties: { name: z.name, kind: z.kind },
        geometry: {
          type: 'Polygon',
          coordinates: [[...z.polygon, z.polygon[0]].map((p) => [p.lon, p.lat])],
        },
      })),
    },
    depots: {
      type: 'FeatureCollection',
      features: s.depots.map((d) => ({
        type: 'Feature',
        properties: { name: d.name, access: d.access, kind: 'depot' },
        geometry: { type: 'Point', coordinates: [d.position.lon, d.position.lat] },
      })),
    },
  };
}

function shipsLayer(ships: ShipFrame[], selectedId: string | null): { points: FC; legs: FC } {
  const points: GeoJSON.Feature[] = [];
  const legs: GeoJSON.Feature[] = [];
  for (const s of ships) {
    points.push({
      type: 'Feature',
      properties: {
        id: s.meta.id,
        kind: s.meta.kind,
        fuel: s.fuel,
        dead: s.dead ? 1 : 0,
        selected: s.meta.id === selectedId ? 1 : 0,
      },
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    });
    if (s.target) {
      legs.push({
        type: 'Feature',
        properties: { kind: s.meta.kind },
        geometry: { type: 'LineString', coordinates: [[s.lon, s.lat], [unwrap(s.target.lon, s.lon), s.target.lat]] },
      });
    }
  }
  return { points: { type: 'FeatureCollection', features: points }, legs: { type: 'FeatureCollection', features: legs } };
}

/** Chart symbols drawn on a canvas, so the map needs no sprite or font server. */
function addIcons(map: maplibregl.Map) {
  const make = (draw: (ctx: CanvasRenderingContext2D, size: number) => void, size = 32) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    draw(ctx, size);
    return ctx.getImageData(0, 0, size, size);
  };
  map.addImage(
    'clf',
    make((ctx, n) => {
      ctx.beginPath();
      ctx.moveTo(n / 2, 3);
      ctx.lineTo(n - 3, n / 2);
      ctx.lineTo(n / 2, n - 3);
      ctx.lineTo(3, n / 2);
      ctx.closePath();
      ctx.fillStyle = theme.magenta;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = theme.ink;
      ctx.stroke();
    }),
    { pixelRatio: 2 },
  );
  map.addImage(
    'depot',
    make((ctx, n) => {
      ctx.fillStyle = theme.abyss;
      ctx.fillRect(5, 5, n - 10, n - 10);
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.ink;
      ctx.strokeRect(5, 5, n - 10, n - 10);
      ctx.fillStyle = theme.ink;
      ctx.fillRect(12, 12, n - 24, n - 24);
    }),
    { pixelRatio: 2 },
  );
}

export function MapView({ scenario, ships, track, selectedId, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; text: string[] } | null>(null);
  const shipsRef = useRef(ships);
  shipsRef.current = ships;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Created once; later prop changes are pushed in by the effects below.
  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current!,
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'water', type: 'background', paint: { 'background-color': theme.abyss } }],
      },
      center: [scenario.view.center.lon, scenario.view.center.lat],
      zoom: scenario.view.zoom,
      minZoom: 1.2,
      maxZoom: 9,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-left');
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Coastline: Natural Earth' }));

    map.on('load', () => {
      addIcons(map);
      map.addSource('graticule', { type: 'geojson', data: graticule() });
      map.addSource('land', { type: 'geojson', data: landUrl });
      map.addSource('zones', { type: 'geojson', data: empty });
      map.addSource('depots', { type: 'geojson', data: empty });
      map.addSource('track', { type: 'geojson', data: empty });
      map.addSource('legs', { type: 'geojson', data: empty });
      map.addSource('ships', { type: 'geojson', data: empty });

      map.addLayer({
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': theme.graticule,
          'line-width': ['case', ['get', 'major'], 1, 0.5],
        },
      });
      map.addLayer({ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': theme.land } });
      map.addLayer({ id: 'coast', type: 'line', source: 'land', paint: { 'line-color': theme.coast, 'line-width': 0.8 } });
      map.addLayer({
        id: 'zone-fill',
        type: 'fill',
        source: 'zones',
        paint: {
          'fill-color': ['match', ['get', 'kind'], 'threat', theme.critical, theme.magenta],
          'fill-opacity': ['match', ['get', 'kind'], 'threat', 0.1, 0.08],
        },
      });
      map.addLayer({
        id: 'zone-line',
        type: 'line',
        source: 'zones',
        paint: {
          'line-color': ['match', ['get', 'kind'], 'threat', theme.critical, theme.magenta],
          'line-width': 1.5,
          'line-dasharray': [4, 3],
        },
      });
      map.addLayer({
        id: 'track',
        type: 'line',
        source: 'track',
        paint: { 'line-color': theme.ink, 'line-width': 1.2, 'line-opacity': 0.55, 'line-dasharray': [1, 2] },
      });
      map.addLayer({
        id: 'legs',
        type: 'line',
        source: 'legs',
        paint: {
          'line-color': ['match', ['get', 'kind'], 'clf', theme.magenta, theme.caution],
          'line-width': 1.4,
          'line-dasharray': [2, 2],
        },
      });
      map.addLayer({
        id: 'depots',
        type: 'symbol',
        source: 'depots',
        layout: { 'icon-image': 'depot', 'icon-allow-overlap': true, 'icon-size': 0.8 },
      });
      map.addLayer({
        id: 'receivers',
        type: 'circle',
        source: 'ships',
        filter: ['==', ['get', 'kind'], 'receiver'],
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 7, 5],
          'circle-color': [
            'case',
            ['==', ['get', 'dead'], 1], theme.abyss,
            ['<', ['get', 'fuel'], 0.3], theme.critical,
            ['<', ['get', 'fuel'], 0.6], theme.caution,
            theme.good,
          ],
          'circle-stroke-color': ['case', ['==', ['get', 'dead'], 1], theme.critical, theme.ink],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.5, ['==', ['get', 'dead'], 1], 2, 1],
        },
      });
      map.addLayer({
        id: 'clf',
        type: 'symbol',
        source: 'ships',
        filter: ['==', ['get', 'kind'], 'clf'],
        layout: {
          'icon-image': 'clf',
          'icon-allow-overlap': true,
          'icon-size': ['case', ['==', ['get', 'selected'], 1], 1.25, 0.95],
        },
      });

      const pick = ['receivers', 'clf', 'depots'];
      map.on('mousemove', (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: pick })[0];
        map.getCanvas().style.cursor = f ? 'pointer' : '';
        if (!f) return setHover(null);
        const p = f.properties as Record<string, string | number>;
        if (p.kind === 'depot') {
          const access = { all: 'All ships', 'clf-only': 'CLF ships only', 'navy-only': 'Navy ships only' }[p.access as string];
          setHover({ x: e.point.x, y: e.point.y, text: [String(p.name), `Fuel depot · ${access}`] });
          return;
        }
        const s = shipsRef.current.find((x) => x.meta.id === p.id);
        if (s) {
          setHover({
            x: e.point.x,
            y: e.point.y,
            text: [s.meta.name, `${stateLabel(s.meta, s.state)} · ${Math.round(s.fuel * 100)}% ${s.meta.kind === 'clf' ? 'cargo' : 'fuel'}`],
          });
        }
      });
      map.on('mouseout', () => setHover(null));
      map.on('click', (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: ['receivers', 'clf'] })[0];
        onSelectRef.current(f ? String(f.properties.id) : null);
      });
      setReady(true);
    });
    mapRef.current = map;
    return () => map.remove();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const { zones, depots } = scenarioLayers(scenario);
    (map.getSource('zones') as maplibregl.GeoJSONSource).setData(zones);
    (map.getSource('depots') as maplibregl.GeoJSONSource).setData(depots);
    map.jumpTo({ center: [scenario.view.center.lon, scenario.view.center.lat], zoom: scenario.view.zoom });
  }, [scenario.id, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const { points, legs } = shipsLayer(ships, selectedId);
    (map.getSource('ships') as maplibregl.GeoJSONSource).setData(points);
    (map.getSource('legs') as maplibregl.GeoJSONSource).setData(legs);
  }, [ships, selectedId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const data: FC = track && track.length > 1
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: track } }] }
      : empty;
    (map.getSource('track') as maplibregl.GeoJSONSource).setData(data);
  }, [track, ready]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" role="application" aria-label="Operations map" />
      {hover && (
        <div className="map-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.text[0]}</strong>
          <span>{hover.text[1]}</span>
        </div>
      )}
      <MapKey />
    </div>
  );
}

function MapKey() {
  return (
    <div className="map-key" aria-label="Map key">
      <span><i className="k-dot good" />Fuel 60% or more</span>
      <span><i className="k-dot caution" />30–60%</span>
      <span><i className="k-dot critical" />Below 30%</span>
      <span><i className="k-diamond" />CLF ship</span>
      <span><i className="k-square" />Fuel depot</span>
      <span><i className="k-zone" />CLF zone</span>
      <span><i className="k-zone threat" />Threat area</span>
    </div>
  );
}
