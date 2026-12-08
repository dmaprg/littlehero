import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const release = join(root, 'release')
const unpacked = join(release, 'win-unpacked')
const destination = join(root, 'Run')
const marker = '.littlehero-windows-build'
const markerText = 'Generated Little Hero Windows runtime. Replaced on rebuild.\n'
const isSharingError = (error) => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code)

async function move(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { return await rename(from, to) }
    catch (error) {
      if (attempt === 4 || !isSharingError(error)) throw error
      await delay(100 * 2 ** attempt)
    }
  }
}

async function bundleFiles(staging, destination, backup, createdDirectories, subdir = '') {
  const files = []
  for (const entry of await readdir(join(staging, subdir), { withFileTypes: true })) {
    const name = join(subdir, entry.name)
    if (entry.isFile()) files.push(name)
    else if (entry.isDirectory()) {
      const directory = join(destination, name)
      try {
        await mkdir(directory)
        createdDirectories.push(directory)
      } catch (error) {
        if (error.code !== 'EEXIST' || !(await lstat(directory)).isDirectory()) throw error
      }
      await mkdir(join(backup, name))
      files.push(...await bundleFiles(staging, destination, backup, createdDirectories, name))
    } else throw new Error(`Unexpected bundle entry: ${name}`)
  }
  return files
}

async function retiredFiles(destination, backup, directories, subdir) {
  const directory = join(destination, subdir)
  const info = await lstat(directory).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!info) return []
  if (!info.isDirectory()) return [subdir]
  const entries = await readdir(directory, { withFileTypes: true })
  await mkdir(join(backup, subdir), { recursive: true })
  directories.push(directory)
  const files = []
  for (const entry of entries) {
    const name = join(subdir, entry.name)
    if (entry.isDirectory()) files.push(...await retiredFiles(destination, backup, directories, name))
    else files.push(name)
  }
  return files
}

for (const file of ['LittleHero.exe', 'resources/app.asar', 'icudtl.dat']) {
  if (!(await stat(join(unpacked, file))).isFile()) throw new Error(`Missing Windows build file: ${file}`)
}

const current = await lstat(destination).catch((error) => {
  if (error.code !== 'ENOENT') throw error
  return null
})
if (current && (!current.isDirectory() || await readFile(join(destination, marker), 'utf8').catch(() => '') !== markerText)) {
  throw new Error(`Refusing to overwrite an unrelated Run folder: ${destination}`)
}

const transaction = await mkdtemp(join(release, '.run-update-'))
const prepared = join(transaction, 'next')
const previous = join(transaction, 'previous')
const backedUp = []
const published = []
const overwrite = new Set()
const overwritten = []
const createdDirectories = []
const retiredDirectories = []
let keepBackup = false
try {
  await cp(unpacked, prepared, { recursive: true })
  await writeFile(join(prepared, marker), markerText)
  await mkdir(previous)
  if (!current) {
    await mkdir(destination)
    createdDirectories.push(destination)
  }
  try {
    const entries = (await bundleFiles(prepared, destination, previous, createdDirectories)).filter((name) => name !== 'LittleHero.exe')
    const unpackedResources = join('resources', 'app.asar.unpacked')
    // Retire the previous build's unpacked modules if this build no longer uses any.
    const hasUnpackedResources = await lstat(join(prepared, unpackedResources)).then(() => true, (error) => {
      if (error.code !== 'ENOENT') throw error
      return false
    })
    const retired = new Set(hasUnpackedResources || !current ? [] :
      await retiredFiles(destination, previous, retiredDirectories, unpackedResources))
    // Keep directories in place: Explorer or the IDE can hold open handles to them.
    // Remove the old launcher first and publish the new launcher last.
    for (const name of ['LittleHero.exe', ...entries, ...retired]) {
      try { await move(join(destination, name), join(previous, name)) }
      catch (error) {
        if (error.code === 'ENOENT') continue
        const installed = join(destination, name)
        if (name === 'LittleHero.exe' || retired.has(name) || !isSharingError(error) || !(await lstat(installed)).isFile()) throw error
        // A reader may allow in-place writes but deny rename/delete (notably for app.asar).
        await copyFile(installed, join(previous, name))
        overwrite.add(name)
        continue
      }
      backedUp.push(name)
    }
    for (const name of [...entries, 'LittleHero.exe']) {
      if (overwrite.has(name)) {
        overwritten.push(name)
        await copyFile(join(prepared, name), join(destination, name))
      } else {
        await move(join(prepared, name), join(destination, name))
        published.push(name)
      }
    }
  } catch (cause) {
    try {
      for (const name of published.reverse()) await move(join(destination, name), join(prepared, name))
      for (const name of overwritten.reverse()) await copyFile(join(previous, name), join(destination, name))
      for (const name of backedUp.reverse()) await move(join(previous, name), join(destination, name))
    } catch (rollbackError) {
      keepBackup = true
      throw new Error(`Could not restore Run. Recovery files remain at ${transaction}.`, { cause: rollbackError })
    }
    for (const directory of createdDirectories.reverse()) await rmdir(directory).catch(() => undefined)
    throw new Error('Could not update Run. If Little Hero is open, close it before rebuilding.', { cause })
  }
  for (const directory of retiredDirectories.reverse()) await rmdir(directory).catch(() => undefined)
  console.log(join(destination, 'LittleHero.exe'))
} finally {
  if (!keepBackup) await rm(transaction, { recursive: true, force: true, maxRetries: 4 })
    .catch(() => console.warn(`Could not clean up ${transaction}.`))
}
