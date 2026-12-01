import { cpSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const frontendDir = path.resolve(import.meta.dirname)
const outDir = path.resolve(frontendDir, 'dist-landing')

// Only what the landing page actually references — not the whole public/ folder (fonts, other previews).
const PUBLIC_FILES: string[] = [
  'favicon.svg',
  'apple-touch-icon.png',
  'og-image.jpg',
  'videos/preview-9-16-podcast.mp4',
  'videos/preview-9-16-dual.mp4',
  'videos/preview-9-16-gaming.mp4',
  'videos/preview-9-16-single.mp4',
  'videos/preview-16-9.mp4',
]

const copyPublicFiles = (): Plugin => ({
  name: 'copy-landing-public-files',
  apply: 'build',
  closeBundle() {
    for (const file of PUBLIC_FILES) {
      const dest = path.join(outDir, file)
      mkdirSync(path.dirname(dest), { recursive: true })
      cpSync(path.join(frontendDir, 'public', file), dest)
    }
  },
})

// Standalone landing build: `npm run build:landing` -> frontend/dist-landing (deploy this folder as-is).
export default defineConfig({
  base: './',
  root: path.resolve(frontendDir, 'landing'),
  envDir: frontendDir,
  publicDir: false,
  plugins: [react(), copyPublicFiles()],
  build: {
    outDir,
    emptyOutDir: true,
  },
})
