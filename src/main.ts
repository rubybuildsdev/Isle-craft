import { TownEngine } from './town/townEngine';
import {
  clearTownLocal,
  exportTownJson,
  importTownJson,
  loadTownLocal,
  readTownFromHash,
  saveTownLocal,
  writeTownToHash,
} from './town/persistence';
import { PALETTE, type Town } from './town/types';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

const host = $('app');
const toastEl = $('toast');
const paletteEl = $('palette');
const sunEl = $<HTMLInputElement>('sun');
const fileEl = $<HTMLInputElement>('file-import');

let toastTimer = 0;
const toast = (msg: string): void => {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
};

const MAX_CELLS = 822;
const initial: Town | null = readTownFromHash(MAX_CELLS) ?? loadTownLocal(MAX_CELLS);
const engine = new TownEngine(host, initial ?? undefined);

// ---- palette -----------------------------------------------------------
const swatches: HTMLButtonElement[] = PALETTE.map((p, i) => {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.type = 'button';
  b.title = p.name;
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', p.name);
  b.style.setProperty('--c', p.wall);
  b.addEventListener('click', () => selectPalette(i));
  paletteEl.appendChild(b);
  return b;
});
function selectPalette(i: number): void {
  engine.setPalette(i);
  swatches.forEach((s, k) => s.setAttribute('aria-checked', String(k === i)));
}
selectPalette(0);

// ---- autosave ----------------------------------------------------------
let saveTimer = 0;
const refreshHistory = (): void => {
  $<HTMLButtonElement>('btn-undo').disabled = !engine.canUndo;
  $<HTMLButtonElement>('btn-redo').disabled = !engine.canRedo;
};
engine.onChange = (town) => {
  refreshHistory();
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveTownLocal(town), 400);
};
refreshHistory();

// ---- toolbar -----------------------------------------------------------
const doUndo = (): void => { engine.undo(); refreshHistory(); engine.onChange?.(engine.town); };
const doRedo = (): void => { engine.redo(); refreshHistory(); engine.onChange?.(engine.town); };
$('btn-undo').addEventListener('click', doUndo);
$('btn-redo').addEventListener('click', doRedo);

const toggle = (id: string, fn: (on: boolean) => void): void => {
  const b = $(id);
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    fn(on);
  });
};
toggle('btn-grid', (on) => engine.setGridVisible(on));
toggle('btn-sound', (on) => {
  engine.audio.unlock();
  engine.audio.setEnabled(on);
});

sunEl.addEventListener('input', () => engine.setSun(Number(sunEl.value)));
engine.setSun(Number(sunEl.value));

$('btn-share').addEventListener('click', () => {
  writeTownToHash(engine.town);
  navigator.clipboard
    .writeText(location.href)
    .then(() => toast('Share link copied'))
    .catch(() => toast('Link is in the address bar'));
});

$('btn-shot').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = engine.screenshot();
  a.download = 'islecraft.png';
  a.click();
  toast('Screenshot saved');
});

$('btn-export').addEventListener('click', () => {
  const blob = new Blob([exportTownJson(engine.town)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'islecraft-town.json';
  a.click();
  URL.revokeObjectURL(url);
});

$('btn-import').addEventListener('click', () => fileEl.click());
fileEl.addEventListener('change', () => {
  const file = fileEl.files?.[0];
  fileEl.value = '';
  if (!file) return;
  file
    .text()
    .then((text) => {
      const town = importTownJson(text, MAX_CELLS);
      if (!town) throw new Error('invalid');
      engine.setTown(town);
      saveTownLocal(engine.town);
      refreshHistory();
      toast('Town imported');
    })
    .catch(() => toast('Could not read that file'));
});

$('btn-clear').addEventListener('click', () => {
  engine.clear();
  clearTownLocal();
  history.replaceState(null, '', location.pathname + location.search);
  toast('New town');
});

// ---- keyboard / audio unlock ------------------------------------------
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) doRedo(); else doUndo();
  } else if (mod && k === 'y') {
    e.preventDefault();
    doRedo();
  } else if (!mod && k === 'g') $('btn-grid').click();
  else if (!mod && k === 'm') $('btn-sound').click();
});
host.addEventListener('pointerdown', () => engine.audio.unlock(), { once: true });

window.addEventListener('beforeunload', () => saveTownLocal(engine.town));
