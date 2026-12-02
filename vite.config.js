import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/PDFMint/' : '/',
  plugins: [react()],
  optimizeDeps: {
    include: ['pdf-lib', 'pdfjs-dist', 'jszip'],
  },
}));
