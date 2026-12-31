import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: { enabled: true, type: 'module' },
      includeAssets: ['**/*'],
      manifest: {
        name: 'القرآن الكريم',
        short_name: 'القرآن',
        description: 'تطبيق القرآن الكريم الشامل — قراءة وتجويد وأذكار ومواقيت',
        theme_color: '#0c84e4',
        background_color: '#0f1117',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'ar',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        categories: ['religion', 'education'],
        icons: [
          { src: '/Images/faviconLogo.jpg', sizes: '192x192', type: 'image/jpeg', purpose: 'any maskable' },
          { src: '/Images/faviconLogo.jpg', sizes: '512x512', type: 'image/jpeg', purpose: 'any maskable' }
        ],
        shortcuts: [
          { name: 'قراءة القرآن', url: '/' },
          { name: 'مواقيت الصلاة', url: '/?tab=12' }
        ]
      },
      // Custom service worker (prayer notifications + caching) lives in src/sw.js
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff,woff2,ttf,json}'],
        maximumFileSizeToCacheInBytes: 8388608
      }
    })
  ],
})
