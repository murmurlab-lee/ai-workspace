import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
import { connectionCheckPlugin } from './server/connection-check'
import { skillSourcePlugin } from './server/skill-source'
import { jobQueuePlugin } from './server/job-queue'
import { loadDotEnv } from './server/config'
import { authPlugin } from './server/auth/plugin'
import { workspacePlugin } from './server/workspace/plugin'
import { storagePlugin } from './server/storage/plugin'
import { integrationsPlugin } from './server/integrations/plugin'
import { registryPlugin } from './server/registry/plugin'
import { teamActivationPlugin } from './server/team-activation'

loadDotEnv()

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [authPlugin(), teamActivationPlugin(), workspacePlugin(), integrationsPlugin(), registryPlugin(), storagePlugin(), connectionCheckPlugin(), skillSourcePlugin(), jobQueuePlugin(), inspectAttr(), react()],
  server: {
    port: 3000,
    watch: {
      // 运行数据与测试产物不应触发 HMR，也避免 Windows 文件监听占用待删除目录。
      ignored: ['**/.data/**', '**/.data-*/**', '**/test-inputs/**', '**/test-outputs/**'],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
