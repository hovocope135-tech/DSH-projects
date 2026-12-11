/**
 * 2026-12-11: the assistant's character art. Each look the art covers (the six templates and the owner's own
 * orange block with headphones) was drawn once with an image model (Gemini 3 Pro Image, through this machine's
 * Vertex bridge), in six states: neutral, idle, working, done, waiting, error, cut out and saved as webp at
 * 32/64/128/256 px in ./look-art/. Looks the art does not cover keep the pixel figure.
 *
 * Code only checks the name: a known look, a known state, a known size. Nothing else is ever read from disk.
 */
import { readFileSync } from 'node:fs'

export const LOOK_ART_PATH = '/api/mira-projects/look-art'
export const LOOK_ART_KEYS = ['sprout', 'owl', 'spark', 'tidy', 'calm', 'bow', 'orange-block-headphones']
export const LOOK_ART_STATES = ['neutral', 'idle', 'working', 'done', 'waiting', 'error']
export const LOOK_ART_SIZES = [32, 64, 128, 256]

const cache = new Map()
/** The webp bytes for `<key>-<state>-<size>`, or null when the name is not one of ours. */
export function lookArt(name) {
  const match = /^([a-z-]+)-([a-z]+)-(\d+)$/.exec(String(name ?? ''))
  if (!match || !LOOK_ART_KEYS.includes(match[1]) || !LOOK_ART_STATES.includes(match[2]) || !LOOK_ART_SIZES.includes(Number(match[3]))) return null
  if (!cache.has(name)) cache.set(name, readFileSync(new URL(`./look-art/${name}.webp`, import.meta.url)))
  return cache.get(name)
}
