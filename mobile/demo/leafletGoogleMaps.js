// 演示版地图：用 Leaflet + OpenStreetMap 实现与 @react-google-maps/api 相同的接口
// （GoogleMap / MarkerF / PolylineF / useJsApiLoader），
// 这样静态网页不需要 Google Maps API Key，页面代码也不用改。
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import L from "leaflet";
// 把 Leaflet 样式打包进网页，避免依赖外部 CDN
import "leaflet/dist/leaflet.css";

function ensureLeafletCss() {
  // 样式已通过 import 打包
}

/* ---------------------------------------------------------
   最小化的 window.google.maps，供页面里的图标、边界计算使用
--------------------------------------------------------- */

class LatLngBounds {
  constructor() {
    this.points = [];
  }

  extend(point) {
    const lat = typeof point.lat === "function" ? point.lat() : point.lat;
    const lng = typeof point.lng === "function" ? point.lng() : point.lng;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      this.points.push([lat, lng]);
    }
    return this;
  }
}

class Size {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }
}

class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}

if (typeof window !== "undefined") {
  window.google = window.google || {};
  window.google.maps = {
    ...(window.google.maps || {}),
    LatLngBounds,
    Size,
    Point,
    RenderingType: { VECTOR: "VECTOR", RASTER: "RASTER" },
    SymbolPath: { CIRCLE: "CIRCLE" },
  };
}

export function useJsApiLoader() {
  ensureLeafletCss();
  return { isLoaded: true, loadError: undefined };
}

/* ---------------------------------------------------------
   图标转换：Google 的 icon 描述 -> Leaflet 图标
--------------------------------------------------------- */

function toLeafletIcon(icon) {
  // Google 风格的图片图标：{ url, scaledSize, anchor }
  if (icon && icon.url) {
    const width = icon.scaledSize?.width ?? 40;
    const height = icon.scaledSize?.height ?? 40;
    return L.icon({
      iconUrl: icon.url,
      iconSize: [width, height],
      iconAnchor: [icon.anchor?.x ?? width / 2, icon.anchor?.y ?? height / 2],
    });
  }

  // Google 的圆形符号：{ path: CIRCLE, scale, fillColor, strokeColor, strokeWeight }
  if (icon && icon.path === "CIRCLE") {
    const radius = (icon.scale ?? 7) + (icon.strokeWeight ?? 2);
    const size = radius * 2;
    return L.divIcon({
      className: "",
      iconSize: [size, size],
      iconAnchor: [radius, radius],
      html:
        `<div style="width:${size}px;height:${size}px;border-radius:50%;` +
        `background:${icon.fillColor ?? "#287BE0"};` +
        `border:${icon.strokeWeight ?? 2}px solid ${icon.strokeColor ?? "#fff"};` +
        `box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.3)"></div>`,
    });
  }

  // 默认的地点图钉
  return L.divIcon({
    className: "",
    iconSize: [30, 40],
    iconAnchor: [15, 38],
    html:
      '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40" viewBox="0 0 30 40">' +
      '<path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 39 15 39s14-13.7 14-24.1C29 7.2 22.7 1 15 1z" fill="#D93025" stroke="#fff" stroke-width="2"/>' +
      '<circle cx="15" cy="15" r="5" fill="#fff"/></svg>',
  });
}

/* ---------------------------------------------------------
   GoogleMap
--------------------------------------------------------- */

const MapContext = createContext(null);

function createMapFacade(map) {
  return {
    leafletMap: map,
    fitBounds(bounds, padding = 40) {
      const points = bounds?.points ?? [];
      if (points.length === 0) return;
      if (points.length === 1) {
        map.setView(points[0], Math.max(map.getZoom(), 16));
        return;
      }
      const pad = typeof padding === "number" ? padding : 40;
      map.fitBounds(points, { padding: [pad, pad] });
    },
    panTo(position) {
      map.panTo([position.lat, position.lng]);
    },
    setZoom(zoom) {
      map.setZoom(zoom);
    },
    getZoom() {
      return map.getZoom();
    },
    setCenter(position) {
      map.setView([position.lat, position.lng], map.getZoom());
    },
    setRenderingType() {},
    setOptions() {},
  };
}

export function GoogleMap({
  mapContainerStyle,
  center,
  zoom = 15,
  onLoad,
  onUnmount,
  children,
}) {
  const containerRef = useRef(null);
  const [map, setMap] = useState(null);
  const onLoadRef = useRef(onLoad);
  const onUnmountRef = useRef(onUnmount);
  onLoadRef.current = onLoad;
  onUnmountRef.current = onUnmount;

  useEffect(() => {
    ensureLeafletCss();
    if (!containerRef.current) return undefined;

    const leafletMap = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: true,
    }).setView([center?.lat ?? -37.8136, center?.lng ?? 144.9631], zoom);

    L.tileLayer(
      "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 20,
        subdomains: "abcd",
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      }
    ).addTo(leafletMap);

    // 容器尺寸在 React Native Web 布局完成后才确定，稍后重新计算
    const resizeTimer = setTimeout(() => leafletMap.invalidateSize(), 250);
    let observer;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => leafletMap.invalidateSize());
      observer.observe(containerRef.current);
    }

    const facade = createMapFacade(leafletMap);
    setMap(leafletMap);
    onLoadRef.current?.(facade);

    return () => {
      clearTimeout(resizeTimer);
      observer?.disconnect();
      onUnmountRef.current?.(facade);
      leafletMap.remove();
      setMap(null);
    };
    // 地图只创建一次；中心点变化在下面单独处理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // center 属性变化时移动地图（与 Google 组件的受控行为一致）
  const centerLat = center?.lat;
  const centerLng = center?.lng;
  useEffect(() => {
    if (!map || !Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return;
    map.setView([centerLat, centerLng], map.getZoom());
  }, [map, centerLat, centerLng]);

  return (
    <div
      ref={containerRef}
      style={{ width: "100%", height: "100%", ...(mapContainerStyle || {}) }}
    >
      {map ? (
        <MapContext.Provider value={map}>{children}</MapContext.Provider>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------
   MarkerF
--------------------------------------------------------- */

export function MarkerF({ position, icon, title, onClick, zIndex }) {
  const map = useContext(MapContext);
  const markerRef = useRef(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

  useEffect(() => {
    if (!map || !position) return undefined;
    const marker = L.marker([position.lat, position.lng], {
      icon: toLeafletIcon(icon),
      title: title || "",
      zIndexOffset: Number.isFinite(zIndex) ? zIndex : 0,
      keyboard: true,
    }).addTo(map);
    marker.on("click", () => onClickRef.current?.());
    markerRef.current = marker;
    return () => {
      marker.remove();
      markerRef.current = null;
    };
    // 图标或标题变化时重新创建标记
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, icon?.url, icon?.path, icon?.fillColor, title, zIndex]);

  useEffect(() => {
    if (markerRef.current && position) {
      markerRef.current.setLatLng([position.lat, position.lng]);
    }
  }, [position?.lat, position?.lng]);

  return null;
}

/* ---------------------------------------------------------
   PolylineF
--------------------------------------------------------- */

export function PolylineF({ path, options }) {
  const map = useContext(MapContext);
  const key = JSON.stringify(path ?? []);

  useEffect(() => {
    if (!map || !Array.isArray(path) || path.length < 2) return undefined;
    const line = L.polyline(
      path.map((point) => [point.lat, point.lng]),
      {
        color: options?.strokeColor ?? "#087751",
        opacity: options?.strokeOpacity ?? 1,
        weight: options?.strokeWeight ?? 5,
      }
    ).addTo(map);
    return () => line.remove();
    // 路径内容变化时重新绘制
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, options?.strokeColor, options?.strokeWeight]);

  return null;
}

export default { GoogleMap, MarkerF, PolylineF, useJsApiLoader };
