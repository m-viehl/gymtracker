// The folder the data lives in (SPEC.md "Storage"). store.ts only talks to Folder.
// Android: NativeFolder, backed by the SafFolder plugin (android/app/src/main/java/dev/gymtracker/SafFolderPlugin.java).
// Browser preview and tests: MemoryFolder.

import { registerPlugin } from '@capacitor/core'

/** Plain file operations. Paths are relative to the folder, '/'-separated, at most one directory deep ("sessions/2026-11.json"). */
export interface Folder {
  /** Shown in Settings. */
  readonly name: string
  /** File names (not directories) in [dir] ('' = the folder itself); [] if [dir] doesn't exist. */
  list(dir: string): Promise<string[]>
  /** The file's text, or null if it doesn't exist. */
  read(path: string): Promise<string | null>
  /** Creates or overwrites the file (and its directory). */
  write(path: string, text: string): Promise<void>
  /** Renames a file within its directory. The target must not exist. Returns false if the storage can't rename (nothing changed). */
  rename(path: string, newName: string): Promise<boolean>
  /** Deletes the file; does nothing if it doesn't exist. */
  delete(path: string): Promise<void>
}

const split = (path: string) => {
  const i = path.lastIndexOf('/')
  return i < 0 ? { dir: '', base: path } : { dir: path.slice(0, i), base: path.slice(i + 1) }
}

/** Failures that tests (and the browser preview) can switch on. */
export interface Faults {
  noRename?: boolean
  /** Throw on writes to paths matching this. */
  failWrite?: RegExp
  /** Throw on every operation (folder deleted / permission revoked). */
  gone?: boolean
}

/** An in-memory folder. With [storageKey] it is kept in localStorage (browser preview). */
export class MemoryFolder implements Folder {
  files = new Map<string, string>()
  faults: Faults = {}

  constructor(readonly name: string, private storageKey?: string) {
    if (storageKey) {
      try {
        const saved = localStorage.getItem(storageKey)
        if (saved) this.files = new Map(Object.entries(JSON.parse(saved) as Record<string, string>))
      } catch {
        // start empty
      }
    }
  }

  private check() {
    if (this.faults.gone) throw new Error(`Folder "${this.name}" is not accessible`)
  }

  private persist() {
    if (!this.storageKey) return
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(Object.fromEntries(this.files)))
    } catch {
      // preview only
    }
  }

  async list(dir: string) {
    this.check()
    return [...this.files.keys()].filter((p) => split(p).dir === dir).map((p) => split(p).base).sort()
  }

  async read(path: string) {
    this.check()
    return this.files.get(path) ?? null
  }

  async write(path: string, text: string) {
    this.check()
    if (this.faults.failWrite?.test(path)) throw new Error(`Couldn't write ${path}`)
    this.files.set(path, text)
    this.persist()
  }

  async rename(path: string, newName: string) {
    this.check()
    if (this.faults.noRename) return false
    const text = this.files.get(path)
    if (text === undefined) throw new Error(`${path} doesn't exist`)
    const { dir } = split(path)
    const target = dir ? `${dir}/${newName}` : newName
    if (this.files.has(target)) throw new Error(`${target} already exists`)
    this.files.delete(path)
    this.files.set(target, text)
    this.persist()
    return true
  }

  async delete(path: string) {
    this.check()
    this.files.delete(path)
    this.persist()
  }
}

// --- Native (Android) ---

interface SafFolderPlugin {
  /** Opens the system folder picker and takes a persistable permission. Doesn't make it the current folder. */
  pick(): Promise<{ uri?: string; name?: string }>
  /** The saved folder, if any (and still accessible). */
  current(): Promise<{ uri?: string; name?: string }>
  /** Saves [uri] as the current folder (releases the previous one's permission). */
  setCurrent(o: { uri: string }): Promise<void>
  list(o: { uri: string; dir: string }): Promise<{ names: string[] }>
  read(o: { uri: string; path: string }): Promise<{ text?: string }>
  write(o: { uri: string; path: string; text: string }): Promise<void>
  rename(o: { uri: string; path: string; newName: string }): Promise<{ ok: boolean }>
  delete(o: { uri: string; path: string }): Promise<void>
  /** "Save as" picker (export). Resolves false if cancelled. */
  saveFile(o: { name: string; text: string }): Promise<{ saved: boolean }>
  /** "Open" picker (import). */
  openFile(): Promise<{ text?: string }>
}

const SafFolder = registerPlugin<SafFolderPlugin>('SafFolder')

export class NativeFolder implements Folder {
  constructor(readonly uri: string, readonly name: string) {}
  async list(dir: string) {
    return (await SafFolder.list({ uri: this.uri, dir })).names
  }
  async read(path: string) {
    return (await SafFolder.read({ uri: this.uri, path })).text ?? null
  }
  async write(path: string, text: string) {
    await SafFolder.write({ uri: this.uri, path, text })
  }
  async rename(path: string, newName: string) {
    return (await SafFolder.rename({ uri: this.uri, path, newName })).ok
  }
  async delete(path: string) {
    await SafFolder.delete({ uri: this.uri, path })
  }
}

// --- Picking folders and files ---

/** Where folders and files come from: the SAF plugin on Android, fakes in the browser. */
export interface Platform {
  current(): Promise<Folder | null>
  /** Lets the user pick a folder. Null if cancelled. */
  pick(): Promise<Folder | null>
  setCurrent(f: Folder): Promise<void>
  saveFile(name: string, text: string): Promise<boolean>
  openFile(): Promise<string | null>
}

export const nativePlatform: Platform = {
  async current() {
    const r = await SafFolder.current()
    return r.uri ? new NativeFolder(r.uri, r.name ?? 'Folder') : null
  },
  async pick() {
    const r = await SafFolder.pick()
    return r.uri ? new NativeFolder(r.uri, r.name ?? 'Folder') : null
  },
  async setCurrent(f) {
    await SafFolder.setCurrent({ uri: (f as NativeFolder).uri })
  },
  async saveFile(name, text) {
    return (await SafFolder.saveFile({ name, text })).saved
  },
  async openFile() {
    return (await SafFolder.openFile()).text ?? null
  },
}

/**
 * Browser preview: named fake folders in localStorage. [askName] stands in for the system picker.
 * Files are saved as downloads and opened with a file input.
 */
export function browserPlatform(askName: () => Promise<string | null>): Platform {
  const folders = new Map<string, MemoryFolder>()
  const folder = (name: string) => {
    let f = folders.get(name)
    if (!f) folders.set(name, (f = new MemoryFolder(name, `gym-folder:${name}`)))
    return f
  }
  const get = (k: string) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  }
  return {
    async current() {
      const name = get('gym-current-folder')
      return name ? folder(name) : null
    },
    async pick() {
      const name = await askName()
      return name ? folder(name) : null
    },
    async setCurrent(f) {
      try {
        localStorage.setItem('gym-current-folder', f.name)
      } catch {
        // preview only
      }
    },
    async saveFile(name, text) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      return true
    },
    openFile() {
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.json,application/json'
        input.onchange = async () => resolve(input.files?.[0] ? await input.files[0].text() : null)
        input.oncancel = () => resolve(null)
        input.click()
      })
    },
  }
}
