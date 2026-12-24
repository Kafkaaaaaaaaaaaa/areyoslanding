// Persistence layer: graph JSON in localStorage + uploaded floorplan images in IndexedDB
// Survives full browser reload without hitting localStorage's ~5 MB cap for large images.

import { SEED_DATA } from "./seed-data.js";

const STORAGE_KEY = "areyos_demo_state_v1";
const DB_NAME = "areyos_demo_images_v1";
const STORE_NAME = "floor_images";

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.venues) && parsed.venues.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn("Could not read saved state, falling back to seed data:", err);
  }
  return deepClone(SEED_DATA);
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    console.error("Failed to save state:", err);
    return { ok: false, error: err?.message || String(err) };
  }
}

export function resetState() {
  localStorage.removeItem(STORAGE_KEY);
  return clearAllFloorImages().then(() => deepClone(SEED_DATA));
}

export function resetVenue(state, venueId) {
  const seedVenue = SEED_DATA.venues.find((v) => v.id === venueId);
  if (!seedVenue) return state;
  const next = deepClone(state);
  const idx = next.venues.findIndex((v) => v.id === venueId);
  if (idx >= 0) next.venues[idx] = deepClone(seedVenue);
  saveState(next);
  return next;
}

// ---------- IndexedDB for uploaded floorplan images ----------
function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveFloorImage(floorId, dataUrl) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(dataUrl, floorId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getFloorImage(floorId) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(floorId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteFloorImage(floorId) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(floorId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export async function clearAllFloorImages() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export function exportVenueJson(venue) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), venue }, null, 2);
}

export function validateImportedVenue(raw) {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  const venue = parsed.venue || parsed;
  if (!venue || !venue.id || !Array.isArray(venue.floors) || !Array.isArray(venue.nodes) || !Array.isArray(venue.edges)) {
    throw new Error("Invalid venue JSON: requires id, floors, nodes, and edges.");
  }
  return venue;
}
