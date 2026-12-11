// 作品集演示版 API：在浏览器里拦截原本发往 Node 后端的请求，
// 用公开数据和打包进来的数据返回与后端相同结构的 JSON。
//
// 数据来源：
// - 天气、体感温度、紫外线：Open-Meteo（实时公开预报）
// - 树荫：墨尔本市政府开放数据 tree-canopies-2021-urban-forest（实时查询）
// - 饮水点：仓库 data/drinking_fountains_prepared.csv（墨尔本市政府开放数据）
// - 服务范围：仓库 data/municipal_boundary.geojson
// - 步行路线：OpenStreetMap（routing.openstreetmap.de），失败时用直线估算
// - 热感预测：ai/thermal_model 的随机森林模型（导出到浏览器运行）
// - 活动推荐：server/ 中的同一套规则与确定性文字（演示版不调用 Gemini、不做 RAG 检索）
import polyline from "@mapbox/polyline";

import fountains from "./drinkingFountains.json";
import boundary from "./municipalBoundary.json";
import { predictThermalSensation } from "./thermalModel";

const {
  findAlternativeTime,
  getActivityLocalDayBounds,
  summarizeForecastHours,
  getThermalWindowSummary,
} = require("../../server/utils/activityForecast");
const {
  buildRagLlmInput,
  getRagDeterministicFallback,
} = require("../../server/services/activityRecommendationLlm");

export const DEMO_API_BASE_URL = "https://soladapt-demo.local";

// 演示用的固定位置：墨尔本 CBD（Bourke Street Mall 附近）
export const DEMO_LOCATION = { latitude: -37.8136, longitude: 144.9631 };

const MELBOURNE_TZ = "Australia/Melbourne";

/* ---------------------------------------------------------
   通用工具
--------------------------------------------------------- */

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

// 两点间的球面距离（米）
function distanceMeters(lat1, lng1, lat2, lng2) {
  const earthRadius = 6371008.8;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(a));
}

function readCoordinates(params, latKey = "lat", lngKey = "lng") {
  const lat = Number(params.get(latKey));
  const lng = Number(params.get(lngKey));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function addDays(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function melbourneDateOf(timestamp) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MELBOURNE_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}

// 公开数据接口偶尔超时：每次最多等 8 秒，失败后再试两次
async function fetchJsonWithRetry(url, attempts = 3, timeoutMs = 8000) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchOriginal(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

/* ---------------------------------------------------------
   服务范围：点是否在墨尔本市边界内（射线法）
--------------------------------------------------------- */

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function isInsideCityOfMelbourne(lat, lng) {
  const polygons =
    boundary.type === "MultiPolygon" ? boundary.coordinates : [boundary.coordinates];
  return polygons.some((polygon) => {
    const [outer, ...holes] = polygon;
    return pointInRing(lng, lat, outer) && !holes.some((hole) => pointInRing(lng, lat, hole));
  });
}

/* ---------------------------------------------------------
   Open-Meteo 天气数据（按日期缓存）
--------------------------------------------------------- */

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
const HOURLY_FIELDS =
  "temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation,apparent_temperature,uv_index";

const forecastCache = new Map();

// 返回与后端 hourly_forecast 表相同字段的行
async function getForecastRows(startDate, endDate, lat = DEMO_LOCATION.latitude, lng = DEMO_LOCATION.longitude) {
  const key = `${startDate}|${endDate}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
  if (!forecastCache.has(key)) {
    const url =
      `${OPEN_METEO}?latitude=${lat}&longitude=${lng}` +
      `&hourly=${HOURLY_FIELDS}` +
      `&start_date=${startDate}&end_date=${endDate}` +
      "&timezone=Australia%2FMelbourne&timeformat=unixtime&wind_speed_unit=ms";
    forecastCache.set(
      key,
      fetchOriginal(url)
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          const hourly = data?.hourly;
          if (!hourly?.time) return [];
          return hourly.time.map((time, index) => ({
            forecast_time: new Date(time * 1000).toISOString(),
            latitude: lat,
            longitude: lng,
            temperature_c: hourly.temperature_2m?.[index] ?? null,
            relative_humidity: hourly.relative_humidity_2m?.[index] ?? null,
            wind_speed_10m_ms: hourly.wind_speed_10m?.[index] ?? null,
            shortwave_radiation_wm2: hourly.shortwave_radiation?.[index] ?? null,
            apparent_temperature_c: hourly.apparent_temperature?.[index] ?? null,
            uv_index: hourly.uv_index?.[index] ?? null,
            source: "open-meteo (portfolio demo)",
          }));
        })
        .catch(() => {
          forecastCache.delete(key);
          return [];
        })
    );
  }
  return forecastCache.get(key);
}

async function getCurrentConditions(lat, lng) {
  const url =
    `${OPEN_METEO}?latitude=${lat}&longitude=${lng}` +
    "&current=temperature_2m,uv_index&timezone=Australia%2FMelbourne";
  const response = await fetchOriginal(url);
  if (!response.ok) return null;
  const data = await response.json();
  return data?.current ?? null;
}

/* ---------------------------------------------------------
   热感预测（替代 Python Flask 服务）
--------------------------------------------------------- */

async function getThermalPrediction(row) {
  return predictThermalSensation({
    temperature_c: Number(row.temperature_c),
    relative_humidity: Number(row.relative_humidity),
    wind_speed_10m_ms: Number(row.wind_speed_10m_ms),
    shortwave_radiation_wm2: Number(row.shortwave_radiation_wm2),
  });
}

/* ---------------------------------------------------------
   地点搜索：演示版提供墨尔本市内的常用地点
--------------------------------------------------------- */

const DEMO_PLACES = [
  { placeId: "demo-state-library", mainText: "State Library Victoria", secondaryText: "Swanston Street, Melbourne VIC", suburb: "Melbourne", latitude: -37.8098, longitude: 144.9652 },
  { placeId: "demo-flagstaff", mainText: "Flagstaff Gardens", secondaryText: "William Street, West Melbourne VIC", suburb: "West Melbourne", latitude: -37.8107, longitude: 144.9545 },
  { placeId: "demo-carlton-gardens", mainText: "Carlton Gardens", secondaryText: "Nicholson Street, Carlton VIC", suburb: "Carlton", latitude: -37.806, longitude: 144.9713 },
  { placeId: "demo-melbourne-museum", mainText: "Melbourne Museum", secondaryText: "Nicholson Street, Carlton VIC", suburb: "Carlton", latitude: -37.8033, longitude: 144.9717 },
  { placeId: "demo-fitzroy-gardens", mainText: "Fitzroy Gardens", secondaryText: "Wellington Parade, East Melbourne VIC", suburb: "East Melbourne", latitude: -37.8136, longitude: 144.9799 },
  { placeId: "demo-treasury-gardens", mainText: "Treasury Gardens", secondaryText: "Spring Street, East Melbourne VIC", suburb: "East Melbourne", latitude: -37.8146, longitude: 144.976 },
  { placeId: "demo-qvm", mainText: "Queen Victoria Market", secondaryText: "Queen Street, Melbourne VIC", suburb: "Melbourne", latitude: -37.8076, longitude: 144.9568 },
  { placeId: "demo-fed-square", mainText: "Federation Square", secondaryText: "Swanston Street, Melbourne VIC", suburb: "Melbourne", latitude: -37.818, longitude: 144.9691 },
  { placeId: "demo-botanic-gardens", mainText: "Royal Botanic Gardens Victoria", secondaryText: "Birdwood Avenue, Melbourne VIC", suburb: "Melbourne", latitude: -37.8304, longitude: 144.9796 },
  { placeId: "demo-southbank", mainText: "Southbank Promenade", secondaryText: "Southbank VIC", suburb: "Southbank", latitude: -37.821, longitude: 144.964 },
  { placeId: "demo-docklands-library", mainText: "Library at The Dock", secondaryText: "Victoria Harbour Promenade, Docklands VIC", suburb: "Docklands", latitude: -37.8189, longitude: 144.9399 },
  { placeId: "demo-uni-melbourne", mainText: "University of Melbourne", secondaryText: "Grattan Street, Parkville VIC", suburb: "Parkville", latitude: -37.7983, longitude: 144.961 },
  { placeId: "demo-royal-park", mainText: "Royal Park", secondaryText: "Parkville VIC", suburb: "Parkville", latitude: -37.7862, longitude: 144.951 },
];

function toSuggestion(place) {
  return {
    placeId: place.placeId,
    label: `${place.mainText}, ${place.secondaryText}`,
    mainText: place.mainText,
    secondaryText: place.secondaryText,
  };
}

/* ---------------------------------------------------------
   各个接口
--------------------------------------------------------- */

const handlers = {
  "/api/service-area/check": async (params) => {
    const point = readCoordinates(params);
    if (!point) return jsonResponse({ error: "Valid lat and lng query parameters are required." }, 400);
    return jsonResponse({
      serviceArea: "City of Melbourne",
      insideCityOfMelbourne: isInsideCityOfMelbourne(point.lat, point.lng),
      latitude: point.lat,
      longitude: point.lng,
    });
  },

  "/api/microclimate/nearby": async (params) => {
    const point = readCoordinates(params);
    if (!point) return jsonResponse({ error: "Valid lat and lng are required" }, 400);
    const current = await getCurrentConditions(point.lat, point.lng).catch(() => null);
    if (!Number.isFinite(current?.temperature_2m)) {
      return jsonResponse({ error: "No observation available" }, 404);
    }
    return jsonResponse({
      observation: {
        air_temperature: current.temperature_2m,
        sensor_location: "Melbourne CBD · Open-Meteo (demo data)",
        observed_at: current.time,
        distance_m: 0,
      },
    });
  },

  "/api/uv/latest": async () => {
    const current = await getCurrentConditions(
      DEMO_LOCATION.latitude,
      DEMO_LOCATION.longitude
    ).catch(() => null);
    if (!Number.isFinite(current?.uv_index)) {
      return jsonResponse({ error: "No UV observation available" }, 404);
    }
    return jsonResponse({
      observation: { uv_index: Math.max(0, current.uv_index), observed_at: current.time },
    });
  },

  "/api/forecast/hourly": async (params) => {
    const date = params.get("date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
      return jsonResponse({ error: "A valid date is required" }, 400);
    }
    const rows = await getForecastRows(date, addDays(date, 1));
    // 与后端一致：当天 00:00 到次日 00:00（含）的 25 个小时
    const forecast = rows.filter((row) => {
      const day = melbourneDateOf(row.forecast_time);
      const hour = new Intl.DateTimeFormat("en-GB", {
        timeZone: MELBOURNE_TZ,
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date(row.forecast_time));
      return day === date || (day === addDays(date, 1) && hour === "00");
    });
    return jsonResponse({ date, forecast });
  },

  "/api/fountains/nearby": async (params) => {
    const point = readCoordinates(params);
    if (!point) return jsonResponse({ error: "Valid lat and lng are required" }, 400);
    const nearest = fountains
      .map((item) => ({
        ...item,
        distance_m: Math.round(distanceMeters(point.lat, point.lng, item.latitude, item.longitude)),
      }))
      .sort((a, b) => a.distance_m - b.distance_m)
      .slice(0, 5);
    return jsonResponse({
      userLocation: { latitude: point.lat, longitude: point.lng },
      fountains: nearest,
    });
  },

  "/api/shade/nearby": async (params) => {
    const point = readCoordinates(params);
    if (!point) return jsonResponse({ error: "Valid lat and lng are required" }, 400);
    const geomPoint = `geom'POINT(${point.lng} ${point.lat})'`;
    const url =
      "https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/tree-canopies-2021-urban-forest/records" +
      "?select=geo_point_2d&limit=20" +
      `&where=${encodeURIComponent(`within_distance(geo_point_2d, ${geomPoint}, 500m)`)}` +
      `&order_by=${encodeURIComponent(`distance(geo_point_2d, ${geomPoint})`)}`;
    try {
      const data = await fetchJsonWithRetry(url);
      const shadeAreas = (data.results ?? [])
        .map((row, index) => {
          const lat = row.geo_point_2d?.lat;
          const lng = row.geo_point_2d?.lon;
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          return {
            canopy_id: index + 1,
            distance_m: Math.round(distanceMeters(point.lat, point.lng, lat, lng)),
            latitude: lat,
            longitude: lng,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.distance_m - b.distance_m)
        .slice(0, 5);
      return jsonResponse({
        userLocation: { latitude: point.lat, longitude: point.lng },
        shadeAreas,
      });
    } catch {
      return jsonResponse({ error: "Failed to retrieve nearby shade areas" }, 500);
    }
  },

  "/api/route": async (params) => {
    const origin = readCoordinates(params, "originLat", "originLng");
    const dest = readCoordinates(params, "destLat", "destLng");
    if (!origin || !dest) {
      return jsonResponse({ error: "Valid origin and destination coordinates are required" }, 400);
    }
    try {
      const url =
        "https://routing.openstreetmap.de/routed-foot/route/v1/foot/" +
        `${origin.lng},${origin.lat};${dest.lng},${dest.lat}` +
        "?overview=full&geometries=polyline";
      const data = await fetchJsonWithRetry(url, 2, 8000);
      const route = data?.routes?.[0];
      if (!route?.geometry) throw new Error("no route");
      // 按约 1.25 m/s 的老年人步行速度估算时长
      const durationSeconds = Math.round(route.distance / 1.25);
      return jsonResponse({
        distanceMeters: Math.round(route.distance),
        durationSeconds,
        durationMinutes: Math.ceil(durationSeconds / 60),
        encodedPolyline: route.geometry,
      });
    } catch {
      // 路线服务不可用时，用直线距离估算
      const straight = distanceMeters(origin.lat, origin.lng, dest.lat, dest.lng) * 1.3;
      const durationSeconds = Math.round(straight / 1.25);
      return jsonResponse({
        distanceMeters: Math.round(straight),
        durationSeconds,
        durationMinutes: Math.ceil(durationSeconds / 60),
        encodedPolyline: polyline.encode([
          [origin.lat, origin.lng],
          [dest.lat, dest.lng],
        ]),
      });
    }
  },

  "/api/places/autocomplete": async (params) => {
    const input = (params.get("input") ?? "").trim().toLowerCase();
    const matches = DEMO_PLACES.filter((place) =>
      `${place.mainText} ${place.secondaryText}`.toLowerCase().includes(input)
    );
    // 没有匹配时给出全部演示地点，方便体验搜索流程
    return jsonResponse({ suggestions: (matches.length ? matches : DEMO_PLACES).map(toSuggestion) });
  },

  "/api/places/details": async (params) => {
    const place = DEMO_PLACES.find((item) => item.placeId === params.get("placeId"));
    if (!place) return jsonResponse({ error: "Place not found" }, 404);
    return jsonResponse({ latitude: place.latitude, longitude: place.longitude });
  },

  "/api/places/reverse-geocode": async (params) => {
    const point = readCoordinates(params);
    if (!point) return jsonResponse({ error: "Valid lat and lng are required" }, 400);
    let nearest = null;
    for (const place of DEMO_PLACES) {
      const distance = distanceMeters(point.lat, point.lng, place.latitude, place.longitude);
      if (!nearest || distance < nearest.distance) nearest = { place, distance };
    }
    const suburb = nearest && nearest.distance < 3000 ? nearest.place.suburb : "Melbourne";
    return jsonResponse({ suburb });
  },
};

/* ---------------------------------------------------------
   活动推荐（与 server/index.js 的同名接口逻辑一致）
--------------------------------------------------------- */

async function handleActivityRecommendation(init) {
  let body = {};
  try {
    body = JSON.parse(init?.body ?? "{}");
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  for (const field of ["activityTitle", "location", "startTime", "endTime"]) {
    if (typeof body[field] !== "string" || !body[field].trim()) {
      return jsonResponse({ error: `${field} is required` }, 400);
    }
  }

  const startTimestamp = Date.parse(body.startTime);
  const endTimestamp = Date.parse(body.endTime);
  if (!Number.isFinite(startTimestamp) || !Number.isFinite(endTimestamp) || endTimestamp <= startTimestamp) {
    return jsonResponse({ error: "endTime must be later than startTime" }, 400);
  }

  const personalThermalBias = Number.isFinite(body.personalThermalBias) ? body.personalThermalBias : 0;
  const personalFeedbackCount = Number.isFinite(body.personalFeedbackCount) ? body.personalFeedbackCount : 0;

  const startDate = melbourneDateOf(startTimestamp);
  const endDate = melbourneDateOf(endTimestamp);
  const rows = await getForecastRows(startDate, endDate >= addDays(startDate, 1) ? endDate : addDays(startDate, 1));

  const activityRows = rows.filter((row) => {
    const time = Date.parse(row.forecast_time);
    return time < endTimestamp && time + 3600 * 1000 > startTimestamp;
  });
  if (activityRows.length === 0) {
    return jsonResponse(
      { error: "No hourly forecast records found for the requested activity interval" },
      404
    );
  }

  const dayBounds = getActivityLocalDayBounds(body.startTime);
  const dayRows = dayBounds
    ? rows.filter((row) => {
        const time = Date.parse(row.forecast_time);
        return time >= dayBounds.start && time < dayBounds.end;
      })
    : [];

  const firstRow = activityRows[0];
  const thermalPrediction = await getThermalPrediction(firstRow);
  const originalActivityThermal = await getThermalWindowSummary(activityRows, getThermalPrediction);
  const environmentSummary = summarizeForecastHours(activityRows);
  const alternativeTime = await findAlternativeTime(
    { startTime: body.startTime, endTime: body.endTime },
    dayRows,
    getThermalPrediction,
    personalThermalBias,
    personalFeedbackCount
  );

  const alternative = {
    recommended: alternativeTime.alternativeTimeRecommended,
    startTime: alternativeTime.suggestedAlternativeTime?.startTime ?? null,
    endTime: alternativeTime.suggestedAlternativeTime?.endTime ?? null,
    peakApparentTemperatureC: alternativeTime.comparison?.suggested?.peakApparentTemperatureC ?? null,
    peakUvIndex: alternativeTime.comparison?.suggested?.peakUvIndex ?? null,
  };

  const structuredFacts = {
    activity: {
      title: body.activityTitle,
      location: body.location,
      description: typeof body.description === "string" ? body.description : null,
      startTime: body.startTime,
      endTime: body.endTime,
    },
    environment: environmentSummary,
    alternative,
  };

  // 演示版没有 RAG 文档库和 Gemini，使用服务器同一套确定性兜底文字
  const language = getRagDeterministicFallback(
    buildRagLlmInput({ structuredFacts, evidence: [] })
  );

  return jsonResponse({
    forecast: {
      source: firstRow.source,
      location: { latitude: Number(firstRow.latitude), longitude: Number(firstRow.longitude) },
      hours: activityRows.map((row) => ({
        forecastTime: new Date(row.forecast_time).toISOString(),
        temperatureC: row.temperature_c,
        relativeHumidity: row.relative_humidity,
        windSpeed10mMs: row.wind_speed_10m_ms,
        shortwaveRadiationWm2: row.shortwave_radiation_wm2,
        apparentTemperatureC: row.apparent_temperature_c,
        uvIndex: row.uv_index,
      })),
    },
    environmentSummary,
    thermalPrediction,
    originalActivityThermal,
    shortRecommendation: language.recommendation,
    practicalAdvice: language.practicalActions,
    recommendation: {
      summary: language.summary,
      recommendation: language.recommendation,
      practicalActions: language.practicalActions,
      alternativeTime: alternativeTime.suggestedAlternativeTime,
      evidence: [],
      limitations: language.limitations,
    },
    evidence: [],
    rag: { status: "unavailable", retrievedCount: 0 },
    recommendationStatus: "evidence_unavailable",
    ...alternativeTime,
  });
}

/* ---------------------------------------------------------
   安装：替换 fetch 与浏览器定位
--------------------------------------------------------- */

let fetchOriginal = (...args) => fetch(...args);

export function installDemoApi() {
  if (typeof window === "undefined" || window.__soladaptDemoInstalled) return;
  window.__soladaptDemoInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  fetchOriginal = nativeFetch;

  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url;
    if (typeof url === "string" && url.startsWith(DEMO_API_BASE_URL)) {
      const parsed = new URL(url);
      try {
        if (parsed.pathname === "/api/ai/activity-recommendation") {
          return await handleActivityRecommendation(init);
        }
        const handler = handlers[parsed.pathname];
        if (handler) return await handler(parsed.searchParams);
        return jsonResponse({ error: "Not available in the demo" }, 404);
      } catch (error) {
        console.error("[SolAdapt demo]", error);
        return jsonResponse({ error: "Demo request failed" }, 500);
      }
    }
    return nativeFetch(input, init);
  };

  // 访客不一定在墨尔本：演示版把“当前位置”固定为墨尔本 CBD
  const demoPosition = {
    coords: {
      latitude: DEMO_LOCATION.latitude,
      longitude: DEMO_LOCATION.longitude,
      accuracy: 20,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  };
  const geolocation = {
    getCurrentPosition(success) {
      setTimeout(() => success({ ...demoPosition, timestamp: Date.now() }), 150);
    },
    watchPosition(success) {
      setTimeout(() => success({ ...demoPosition, timestamp: Date.now() }), 150);
      return 1;
    },
    clearWatch() {},
  };
  try {
    Object.defineProperty(navigator, "geolocation", { value: geolocation, configurable: true });
  } catch {
    // 某些浏览器不允许覆盖时，保留原生定位
  }
}
