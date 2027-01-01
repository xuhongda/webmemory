import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'WebMemory',
    description: '本地优先的个人网页记忆与注意力分析工具：主题聚类、意图推荐、全文搜索与备份恢复。',
    version: '1.0.0',
    permissions: ['history', 'tabs', 'idle', 'storage', 'alarms', 'downloads'],
    action: {
      default_title: '打开 WebMemory',
      default_icon: {
        16: 'icon-16.png',
        32: 'icon-32.png',
        48: 'icon-48.png',
        128: 'icon-128.png',
      },
    },
    icons: {
      16: 'icon-16.png',
      32: 'icon-32.png',
      48: 'icon-48.png',
      128: 'icon-128.png',
    },
  },
});
