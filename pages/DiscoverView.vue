<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ArrowLeft, ChevronDown, Compass } from 'lucide-vue-next';
import { discoveryService } from '../services/discoveryService';
import { followingService } from '../services/followingService';
import { requestCrawlPermissions } from '../services/permissionService';
import { pushToast, refreshTick } from '../app/state';
import { t } from '../i18n';
import DiscoverySection from '../components/DiscoverySection.vue';
import FollowingSection from '../components/FollowingSection.vue';
import DiscoverInterests from '../components/DiscoverInterests.vue';
import DiscoverPreferences from '../components/DiscoverPreferences.vue';

/**
 * 只保留两个一级入口：推荐内容、关注与订阅。
 * 原来的「订阅来源」是「关注更新」的严格子集（同一个 feeds 集合、同样的开关与删除），
 * 添加动作还要跳回另一个 tab，属于纯重复入口，已合并进「关注与订阅」的输入框下方。
 */
type DiscoverTab = 'discover' | 'following';

const route = useRoute();
const router = useRouter();

function normalizeTab(value: unknown): DiscoverTab {
  if (value === 'following' || value === 'tracking') return 'following';
  // 旧链接兼容：订阅来源 / 偏好设置 / 订阅三个历史入口统一落到「关注与订阅」，不留死路由。
  if (value === 'sources' || value === 'preferences' || value === 'feeds') return 'following';
  return 'discover';
}

const activeTab = ref<DiscoverTab>(normalizeTab(route.query.tab));
const hasPermission = ref(false);
const enabledSetting = ref(false);
const unreadCount = ref(0);
const followingDefaultInterval = ref(360);
const discoveryRefreshKey = ref(0);
const enablingPermission = ref(false);
const showPreferences = ref(false);

async function loadSummary() {
  try {
    const [overview, following] = await Promise.all([
      discoveryService.getOverview(),
      followingService.getOverview(1),
    ]);
    hasPermission.value = overview.hasPermission;
    enabledSetting.value = overview.enabled;
    unreadCount.value = following.unreadCount || overview.stats.unreadUpdates;
    followingDefaultInterval.value = overview.followingDefaultInterval;
  } catch (err) {
    pushToast('error', t('disc.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

function switchTab(tab: DiscoverTab) {
  activeTab.value = tab;
  void router.replace({ query: tab === 'discover' ? {} : { tab } });
}

async function enablePermissionAndDiscover() {
  if (enablingPermission.value) return;
  enablingPermission.value = true;
  try {
    const granted = await requestCrawlPermissions();
    if (!granted) {
      pushToast('error', t('disc.permDenied'));
      await loadSummary();
      return;
    }
    hasPermission.value = true;
    if (!enabledSetting.value) await discoveryService.setEnabled(true);
    // 抓取与首轮内容由推荐区自己接管（带进度提示），这里不再让用户等一个静默的请求。
    pushToast('info', t('disc.permSuccess'), 4500);
    await loadSummary();
  } finally {
    enablingPermission.value = false;
  }
}

function handleDiscoveryChanged() {
  void loadSummary();
}

function handlePreferencesChanged() {
  void loadSummary();
  discoveryRefreshKey.value += 1;
}

watch(
  () => route.query.tab,
  (val) => {
    const next = normalizeTab(val);
    if (next !== activeTab.value) activeTab.value = next;
  },
);

watch(refreshTick, () => void loadSummary());

onMounted(loadSummary);
</script>

<template>
  <div class="discover-shell space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="page-title !text-[24px]">{{ t('disc.title') }}</h1>
        <p class="mt-1.5 text-[13px] leading-[1.7] text-[#5B6573]">{{ t('disc.subtitle') }}</p>
      </div>
      <RouterLink to="/dashboard" class="btn-secondary">
        <ArrowLeft class="h-3.5 w-3.5" :stroke-width="1.75" />
        {{ t('disc.backToDash') }}
      </RouterLink>
    </header>

    <div v-if="!hasPermission" class="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#F7F8FA] px-4 py-3">
      <div class="flex min-w-0 flex-1 items-start gap-2.5">
        <Compass class="mt-0.5 h-4 w-4 shrink-0 text-[#5B6573]" :stroke-width="1.8" />
        <p class="min-w-0 text-[12.5px] leading-[1.7] text-[#5B6573]">
          <span class="font-medium text-[#202733]">{{ t('disc.permTitle') }}</span>
          <span class="mx-1.5 text-[#D5DCE7]">·</span>{{ t('disc.permDesc') }}
        </p>
      </div>
      <button class="inline-flex h-8 shrink-0 items-center rounded-full bg-[#3568D4] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2856B8] disabled:opacity-60" :disabled="enablingPermission" data-action="enable-discovery" @click="enablePermissionAndDiscover">
        {{ enablingPermission ? t('disc.permBusy') : t('disc.permAction') }}
      </button>
    </div>

    <div class="flex max-w-full items-center gap-1 overflow-x-auto border-b border-[#E6EAF1]" role="tablist" :aria-label="t('disc.tabsAria')">
      <button
        role="tab"
        :aria-selected="activeTab === 'discover'"
        class="relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors"
        :class="activeTab === 'discover' ? 'border-[#3568D4] text-[#202733]' : 'border-transparent text-[#5B6573] hover:text-[#202733]'"
        @click="switchTab('discover')"
      >
        {{ t('disc.tabRecommend') }}
      </button>
      <button
        role="tab"
        :aria-selected="activeTab === 'following'"
        class="relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors"
        :class="activeTab === 'following' ? 'border-[#3568D4] text-[#202733]' : 'border-transparent text-[#5B6573] hover:text-[#202733]'"
        @click="switchTab('following')"
      >
        {{ t('disc.tabFollowing') }}
        <span
          v-if="unreadCount > 0"
          class="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
          :class="activeTab === 'following' ? 'bg-[#F2F4F7] text-[#2856B8]' : 'bg-[#E4EAF3] text-[#2856B8]'"
        >{{ unreadCount }}</span>
      </button>
    </div>

    <div v-if="activeTab === 'discover'" class="space-y-5">
      <DiscoverInterests @changed="handlePreferencesChanged" />
      <DiscoverySection
        :has-permission="hasPermission"
        :refresh-key="discoveryRefreshKey"
        @changed="handleDiscoveryChanged"
        @tracked="handleDiscoveryChanged"
        @open-following="switchTab('following')"
      />

      <section class="rounded-[12px] border border-[#E6EAF1] bg-white">
        <button
          type="button"
          class="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
          :aria-expanded="showPreferences"
          aria-controls="discover-preferences-panel"
          data-action="toggle-discover-preferences"
          @click="showPreferences = !showPreferences"
        >
          <span class="min-w-0">
            <span class="block text-[13px] font-medium text-[#202733]">{{ t('disc.preferencesToggle') }}</span>
            <span class="mt-0.5 block text-[12px] text-[#5B6573]">{{ t('disc.preferencesDesc') }}</span>
          </span>
          <ChevronDown class="h-4 w-4 shrink-0 text-[#8A94A6] transition-transform" :class="{ 'rotate-180': showPreferences }" />
        </button>
        <div v-if="showPreferences" id="discover-preferences-panel" class="border-t border-[#E6EAF1] px-5 pb-5 pt-4">
          <DiscoverPreferences @changed="handlePreferencesChanged" />
        </div>
      </section>
    </div>

    <FollowingSection
      v-else
      :default-interval="followingDefaultInterval"
      @changed="loadSummary"
      @tracked-changed="loadSummary"
    />
  </div>
</template>
