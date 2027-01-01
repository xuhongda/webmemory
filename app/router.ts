import { watch } from 'vue';
import { createRouter, createWebHashHistory, type RouteLocationNormalized } from 'vue-router';
import DashboardView from '../pages/DashboardView.vue';
import HistoryView from '../pages/HistoryView.vue';
import DiscoverView from '../pages/DiscoverView.vue';
import SearchView from '../pages/SearchView.vue';
import SettingsView from '../pages/SettingsView.vue';
import { locale, t, type MessageKey } from '../i18n';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/dashboard' },
    { path: '/dashboard', name: 'dashboard', component: DashboardView, meta: { titleKey: 'nav.dashboard' } },
    { path: '/history', name: 'history', component: HistoryView, meta: { titleKey: 'nav.history' } },
    { path: '/discover', name: 'discover', component: DiscoverView, meta: { titleKey: 'nav.discover' } },
    { path: '/search', name: 'search', component: SearchView, meta: { titleKey: 'nav.search' } },
    { path: '/backup', redirect: (to) => ({ path: '/settings', query: to.query }) },
    { path: '/settings', name: 'settings', component: SettingsView, meta: { titleKey: 'nav.settings' } },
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
