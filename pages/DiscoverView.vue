<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Compass } from 'lucide-vue-next';
import { discoveryService } from '../services/discoveryService';
import { followingService } from '../services/followingService';
import { requestCrawlPermissions } from '../services/permissionService';
import { pushToast, refreshTick } from '../app/state';
import { t } from '../i18n';
import DiscoverySection from '../components/DiscoverySection.vue';
import FollowingSection from '../components/FollowingSection.vue';
import DiscoverInterests from '../components/DiscoverInterests.vue';
import TopBar from '../components/TopBar.vue';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';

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
  <div class="discover-shell">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <h1 class="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#1D1D1F]">{{ t('disc.title') }}</h1>
      <TopBar />
    </div>

    <Card v-if="!hasPermission" tone="sky" class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
      <div class="flex min-w-0 flex-1 items-start gap-2.5">
        <Compass class="mt-0.5 h-4 w-4 shrink-0 text-[#2E5FE0]" :stroke-width="1.8" />
        <p class="min-w-0 text-[12.5px] leading-[1.7] text-[#6E6E73]">
          <span class="font-semibold text-[#1D1D1F]">{{ t('disc.permTitle') }}</span>
          <span class="mx-1.5 text-[#C7C7CC]">·</span>{{ t('disc.permDesc') }}
        </p>
      </div>
      <Button variant="default" size="sm" class="shrink-0" :disabled="enablingPermission" data-action="enable-discovery" @click="enablePermissionAndDiscover">
        {{ enablingPermission ? t('disc.permBusy') : t('disc.permAction') }}
      </Button>
    </Card>

    <div class="discover-topbar" :class="{ 'is-following': activeTab === 'following' }">
      <div class="discover-tabs inline-flex max-w-full items-center gap-0.5 rounded-[10px] bg-black/[0.05] p-0.5" role="tablist" :aria-label="t('disc.tabsAria')">
        <button
          role="tab"
          :aria-selected="activeTab === 'discover'"
          class="h-7 shrink-0 rounded-[8px] px-3 text-[12.5px] whitespace-nowrap transition-colors"
          :class="activeTab === 'discover'
            ? 'bg-white font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
            : 'text-[#6E6E73] hover:text-[#1D1D1F]'"
          @click="switchTab('discover')"
        >
          {{ t('disc.tabRecommend') }}
        </button>
        <button
          role="tab"
          :aria-selected="activeTab === 'following'"
          class="h-7 shrink-0 rounded-[8px] px-3 text-[12.5px] whitespace-nowrap transition-colors"
          :class="activeTab === 'following'
            ? 'bg-white font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
            : 'text-[#6E6E73] hover:text-[#1D1D1F]'"
          @click="switchTab('following')"
        >
          {{ t('disc.tabFollowing') }}
          <span
            v-if="unreadCount > 0"
            class="ml-1 inline-block rounded-full bg-black/[0.06] px-1.5 py-0.5 align-middle text-[10.5px] font-medium leading-none text-[#1D1D1F]"
          >{{ unreadCount }}</span>
        </button>
      </div>
      <DiscoverInterests
        v-if="activeTab === 'discover'"
        class="discover-interest-slot"
        @changed="handlePreferencesChanged"
      />
    </div>

    <div v-if="activeTab === 'discover'" class="discover-content">
      <DiscoverySection
        :has-permission="hasPermission"
        :refresh-key="discoveryRefreshKey"
        @changed="handleDiscoveryChanged"
        @tracked="handleDiscoveryChanged"
        @open-following="switchTab('following')"
      />

    </div>

    <FollowingSection
      v-else
      :default-interval="followingDefaultInterval"
      @changed="loadSummary"
      @tracked-changed="loadSummary"
    />
  </div>
</template>
