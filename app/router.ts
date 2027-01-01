import { createRouter, createWebHashHistory } from 'vue-router';
import DashboardView from '../pages/DashboardView.vue';
import HistoryView from '../pages/HistoryView.vue';
import SearchView from '../pages/SearchView.vue';
import BackupView from '../pages/BackupView.vue';
import SettingsView from '../pages/SettingsView.vue';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/dashboard' },
    { path: '/dashboard', name: 'dashboard', component: DashboardView, meta: { title: '今日简报' } },
    { path: '/history', name: 'history', component: HistoryView, meta: { title: '历史记录' } },
    { path: '/search', name: 'search', component: SearchView, meta: { title: '搜索' } },
    { path: '/backup', name: 'backup', component: BackupView, meta: { title: '备份与恢复' } },
    { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '系统设置' } },
    { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
  ],
});

router.afterEach((to) => {
  document.title = `${String(to.meta.title ?? '')} - WebMemory`;
});
