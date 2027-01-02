import { watch } from 'vue';
import { createRouter, createWebHashHistory, type RouteLocationNormalized } from 'vue-router';
import { locale, t, type MessageKey } from '../i18n';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/dashboard' },
    { path: '/dashboard', name: 'dashboard', component: () => import('../pages/DashboardView.vue'), meta: { titleKey: 'nav.dashboard' } },
    { path: '/history', name: 'history', component: () => import('../pages/HistoryView.vue'), meta: { titleKey: 'nav.history' } },
    { path: '/discover', name: 'discover', component: () => import('../pages/DiscoverView.vue'), meta: { titleKey: 'nav.discover' } },
    { path: '/search', name: 'search', component: () => import('../pages/SearchView.vue'), meta: { titleKey: 'nav.search' } },
    { path: '/backup', redirect: (to) => ({ path: '/settings', query: to.query }) },
    { path: '/settings', name: 'settings', component: () => import('../pages/SettingsView.vue'), meta: { titleKey: 'nav.settings' } },
    { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
  ],
});

function syncTitle(to: RouteLocationNormalized): void {
  const key = to.meta.titleKey as MessageKey | undefined;
  document.title = `${key ? t(key) : ''} - WebMemory`;
}

router.afterEach((to) => {
  syncTitle(to);
});

watch(locale, () => syncTitle(router.currentRoute.value));
