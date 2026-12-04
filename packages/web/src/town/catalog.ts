// The district shops' items, loaded a pack at a time and only when needed:
// a shop you walk into, a home or yard you visit that places something from
// a pack, your own collection when you design. Each pack is a manifest (its
// items and where they sit on its sheet) and a sheet or two, all under
// hashed names in the paid art (assets/paid/catalog/), so the browser keeps
// them for good once fetched. Without the paid art there's simply nothing to
// collect, and anything placed doesn't show.

import { Rectangle, Texture } from 'pixi.js';
import {
  isTownItemId,
  registerTownPack,
  townItemPack,
  type TownItemEntry,
  type TownPackManifest,
} from '@protoimsg/shared';
import { previewImage } from './sckr';

const ROOT = '/assets/paid/catalog/';

interface LoadedPack {
  manifest: TownPackManifest;
  pages: { image: HTMLImageElement; base: Texture }[];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error(`failed to load ${src}`));
    };
    img.src = src;
  });
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${String(res.status)}`);
  return res.json() as Promise<unknown>;
}

function isManifest(raw: unknown, pack: string): raw is TownPackManifest {
  const m = raw as Partial<TownPackManifest> | null;
  return (
    !!m &&
    m.pack === pack &&
    Array.isArray(m.pages) &&
    m.pages.every((p) => typeof p === 'string' && /^[\w.-]+\.webp$/.test(p)) &&
    !!m.items &&
    typeof m.items === 'object'
  );
}

class TownCatalog {
  private index: Promise<Record<string, string>> | null = null;
  private loading = new Map<string, Promise<LoadedPack | null>>();
  private loaded = new Map<string, LoadedPack>();
  private cut = new Map<string, Texture>();
  private previews = new Map<string, string>();

  /** pack → its manifest's file name (the packs there are to collect). */
  private packIndex(): Promise<Record<string, string>> {
    this.index ??= fetchJson(`${ROOT}index.json`)
      .then((raw) => {
        const out: Record<string, string> = {};
        if (raw && typeof raw === 'object') {
          for (const [pack, file] of Object.entries(raw)) {
            if (typeof file === 'string' && /^[\w-]+\.[0-9a-f]+\.json$/.test(file))
              out[pack] = file;
          }
        }
        return out;
      })
      .catch(() => {
        // No paid art here: nothing to collect. Ask again next time.
        this.index = null;
        return {};
      });
    return this.index;
  }

  /** The packs that have items to collect. */
  async packs(): Promise<string[]> {
    return Object.keys(await this.packIndex());
  }

  /** Load a pack: its items become known to the rules, its art drawable. Null: it isn't there. */
  load(pack: string): Promise<LoadedPack | null> {
    const known = this.loading.get(pack);
    if (known) return known;
    const p = (async () => {
      const file = (await this.packIndex())[pack];
      if (!file) return null;
      const raw = await fetchJson(`${ROOT}${file}`);
      if (!isManifest(raw, pack)) return null;
      const pages = await Promise.all(
        raw.pages.map(async (page) => {
          const image = await loadImage(`${ROOT}${page}`);
          const base = Texture.from(image);
          base.source.scaleMode = 'nearest';
          return { image, base };
        }),
      );
      registerTownPack(raw);
      const loaded = { manifest: raw, pages };
      this.loaded.set(pack, loaded);
      return loaded;
    })().catch(() => {
      // Try again next time it's asked for (a flaky connection).
      this.loading.delete(pack);
      return null;
    });
    this.loading.set(pack, p);
    return p;
  }

  /** Load every pack these placements or ids need. Resolves once all have loaded (or failed). */
  async ensure(ids: Iterable<string | undefined>): Promise<void> {
    const packs = new Set<string>();
    for (const id of ids) {
      const pack = townItemPack(id);
      if (pack && !this.loaded.has(pack)) packs.add(pack);
    }
    await Promise.all([...packs].map((p) => this.load(p)));
  }

  /** Whether an item's pack is loaded (its art can be drawn now). */
  ready(id: string | undefined): boolean {
    const pack = townItemPack(id);
    return !!pack && this.loaded.has(pack);
  }

  /** A loaded pack's items: id (`<pack>/<item>`) and entry. */
  items(pack: string): [string, TownItemEntry][] {
    const loaded = this.loaded.get(pack);
    if (!loaded) return [];
    return Object.entries(loaded.manifest.items).map(([item, e]) => [`${pack}/${item}`, e]);
  }

  private entry(id: string): { pack: LoadedPack; e: TownItemEntry } | null {
    if (!isTownItemId(id)) return null;
    const pack = this.loaded.get(townItemPack(id) ?? '');
    const e = pack?.manifest.items[id.slice(id.indexOf('/') + 1)];
    return pack && e ? { pack, e } : null;
  }

  /** An item's art (its pack loaded), else null. */
  texture(id: string): Texture | null {
    const hit = this.cut.get(id);
    if (hit) return hit;
    const found = this.entry(id);
    const page = found?.pack.pages[found.e[0]];
    if (!found || !page) return null;
    const [, x, y, w, h] = found.e;
    const t = new Texture({ source: page.base.source, frame: new Rectangle(x, y, w, h) });
    this.cut.set(id, t);
    return t;
  }

  /** Where an item's art is: its sheet's URL and its place on it (the shop draws it with CSS). */
  art(id: string): {
    url: string;
    x: number;
    y: number;
    w: number;
    h: number;
    /** The whole sheet's size (to scale it as a background). */
    sheetW: number;
    sheetH: number;
  } | null {
    const found = this.entry(id);
    const page = found?.pack.manifest.pages[found.e[0]];
    const image = found?.pack.pages[found.e[0]]?.image;
    if (!found || !page || !image) return null;
    const [, x, y, w, h] = found.e;
    return {
      url: `${ROOT}${page}`,
      x,
      y,
      w,
      h,
      sheetW: image.naturalWidth,
      sheetH: image.naturalHeight,
    };
  }

  /** A small picture of an item for the shop and the builder (`size` px square), or ''. */
  preview(id: string, size: number): string {
    const key = `${id}@${String(size)}`;
    const known = this.previews.get(key);
    if (known) return known;
    const found = this.entry(id);
    const page = found?.pack.pages[found.e[0]];
    if (!found || !page) return '';
    const [, x, y, w, h] = found.e;
    const url = previewImage(page.image, x, y, w, h, size);
    this.previews.set(key, url);
    return url;
  }
}

/** One catalog for the page: packs load once, whoever asks first. */
export const townCatalog = new TownCatalog();
