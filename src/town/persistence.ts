import {
    GRID_SEED, MAX_LEVEL, PALETTE, keyCell, keyLevel, voxelKey,
    type Town,
} from './types';

const STORAGE_KEY = 'islecraft:v1';
const HASH_PREFIX = '#t=';
const CODEC_VERSION = 1;

interface TownJson {
    version: number;
    seed: number;
    voxels: [number, number, number][];
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array | null {
    try {
        const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
        const binary = atob(padded);
        const out = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
        return out;
    } catch {
        return null;
    }
}

/** Binary share codec: [version(1B), ...(cellLo, cellHi, (level<<4)|palette) x N]. */
export function encodeTown(town: Town): string {
    const bytes = new Uint8Array(1 + town.size * 3);
    bytes[0] = CODEC_VERSION;
    let o = 1;
    for (const [key, palette] of town) {
        const cell = keyCell(key);
        const level = keyLevel(key);
        bytes[o++] = cell & 0xff;
        bytes[o++] = (cell >> 8) & 0xff;
        bytes[o++] = ((level & 0x0f) << 4) | (palette & 0x0f);
    }
    return toBase64Url(bytes);
}

export function decodeTown(encoded: string, maxCells: number): Town | null {
    if (!encoded) return null;
    const bytes = fromBase64Url(encoded.trim());
    if (!bytes || bytes.length < 1 || bytes[0] !== CODEC_VERSION) return null;
    if ((bytes.length - 1) % 3 !== 0) return null;

    const town: Town = new Map();
    for (let i = 1; i < bytes.length; i += 3) {
        const cell = bytes[i] | (bytes[i + 1] << 8);
        const packed = bytes[i + 2];
        const level = (packed >> 4) & 0x0f;
        const palette = packed & 0x0f;
        if (cell >= maxCells || level > MAX_LEVEL || palette >= PALETTE.length) continue;
        town.set(voxelKey(cell, level), palette);
    }
    return town;
}

export function readTownFromHash(maxCells: number): Town | null {
    const hash = window.location.hash;
    if (!hash.startsWith(HASH_PREFIX)) return null;
    return decodeTown(hash.slice(HASH_PREFIX.length), maxCells);
}

export function writeTownToHash(town: Town): string {
    const encoded = encodeTown(town);
    const hash = town.size > 0 ? `${HASH_PREFIX}${encoded}` : '';
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
    window.history.replaceState(null, '', url);
    return url;
}

export function saveTownLocal(town: Town): void {
    try {
        if (town.size === 0) localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, encodeTown(town));
    } catch {
        // Ignore storage quota / private-browsing errors.
    }
}

export function loadTownLocal(maxCells: number): Town | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? decodeTown(raw, maxCells) : null;
    } catch {
        return null;
    }
}

export function clearTownLocal(): void {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        // Ignore storage errors.
    }
}

export function exportTownJson(town: Town): string {
    const voxels: [number, number, number][] = [];
    for (const [key, palette] of town) {
        voxels.push([keyCell(key), keyLevel(key), palette]);
    }
    const payload: TownJson = { version: CODEC_VERSION, seed: GRID_SEED, voxels };
    return JSON.stringify(payload, null, 2);
}

export function importTownJson(raw: string, maxCells: number): Town | null {
    try {
        const parsed = JSON.parse(raw) as Partial<TownJson>;
        if (!parsed || !Array.isArray(parsed.voxels)) return null;
        const town: Town = new Map();
        for (const entry of parsed.voxels) {
            if (!Array.isArray(entry) || entry.length < 3) continue;
            const cell = Number(entry[0]);
            const level = Number(entry[1]);
            const palette = Number(entry[2]);
            if (
                !Number.isInteger(cell) || cell < 0 || cell >= maxCells ||
                !Number.isInteger(level) || level < 0 || level > MAX_LEVEL ||
                !Number.isInteger(palette) || palette < 0 || palette >= PALETTE.length
            ) continue;
            town.set(voxelKey(cell, level), palette);
        }
        return town;
    } catch {
        return null;
    }
}