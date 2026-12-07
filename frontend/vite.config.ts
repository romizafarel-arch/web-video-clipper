import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const backendEnv = loadEnv(mode, path.resolve(import.meta.dirname, '../backend'), '')
  const backendPort = process.env.PORT || backendEnv.PORT || '5001'
  const backendTarget = process.env.VITE_BACKEND_URL || `http://127.0.0.1:${backendPort}`

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    build: {
      // Lazy-loaded @remotion/media (mediabunny) vendor chunk is ~877 kB minified
      chunkSizeWarningLimit: 950,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'remotion-media',
                test: /[\\/]node_modules[\\/]@remotion[\\/]media[\\/]/,
                priority: 30,
              },
              {
                name: 'remotion-player',
                test: /[\\/]node_modules[\\/]@remotion[\\/](player|google-fonts)[\\/]/,
                priority: 25,
              },
              {
                name: 'remotion-core',
                test: /[\\/]node_modules[\\/]remotion[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: backendTarget,
          changeOrigin: true,
        },
        '/output': {
          target: backendTarget,
          changeOrigin: true,
        },
      },
    },
  }
})
