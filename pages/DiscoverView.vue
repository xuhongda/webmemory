<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Compass, Plus, Trash2 } from 'lucide-vue-next';
import type { FeedRecord } from '../types';
import { discoveryService } from '../services/discoveryService';
import { followingService } from '../services/followingService';
import { requestCrawlPermissions } from '../services/permissionService';
import { pushToast, refreshTick } from '../app/state';
import { formatInterval } from '../utils/trackPage';
import { t } from '../i18n';
import DiscoverySection from '../components/DiscoverySection.vue';
import FollowingSection from '../components/FollowingSection.vue';
import DiscoverPreferences from '../components/DiscoverPreferences.vue';

type DiscoverTab = 'discover' | 'following' | 'sources';

const route = useRoute();
const router = useRouter();

function normalizeTab(value: unknown): DiscoverTab {
  if (value === 'following' || value === 'tracking') return 'following';
  if (value === 'sources' || value === 'preferences' || value === 'feeds') return 'sources';
  return 'discover';
}

const activeTab = ref<DiscoverTab>(normalizeTab(route.query.tab));
const hasPermission = ref(false);
const enabledSetting = ref(false);
const recCount = ref(0);
const unreadCount = ref(0);
const followingDefaultInterval = ref(360);
const discoveryRefreshKey = ref(0);
const enablingPermission = ref(false);
const feedsList = ref<FeedRecord[]>([]);
const feedsBusy = ref(false);

async function loadSummary() {
  try {
    const [overview, following] = await Promise.all([
      discoveryService.getOverview(),
      followingService.getOverview(1),
    ]);
    hasPermission.value = overview.hasPermission;
    enabledSetting.value = overview.enabled;
    recCount.value = overview.recommendations.length;
    feedsList.value = overview.feeds;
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
    pushToast('info', t('disc.permSuccess'), 4500);
    await discoveryService.refreshFeedsAndScore(12, { discoverSources: true }).catch(() => undefined);
    await loadSummary();
    discoveryRefreshKey.value += 1;
  } finally {
    enablingPermission.value = false;
  }
}

async function toggleFeedSource(feed: FeedRecord) {
  if (feedsBusy.value || feed.id === undefined) return;
  feedsBusy.value = true;
  try {
    await discoveryService.toggleFeed(feed.id, !feed.enabled);
    await loadSummary();
    discoveryRefreshKey.value += 1;
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    feedsBusy.value = false;
  }
}

async function removeFeedSource(feed: FeedRecord) {
  if (feedsBusy.value || feed.id === undefined) return;
  feedsBusy.value = true;
  try {
    await discoveryService.deleteFeed(feed.id);
    await loadSummary();
    pushToast('success', t('disc.feedRemoved', { title: feed.title || feed.url }));
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    feedsBusy.value = false;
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
  <div class="space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="page-title !text-[24px]">{{ t('disc.title') }}</h1>
        <p class="mt-1.5 text-[13px] leading-[1.7] text-[#64748B]">{{ t('disc.subtitle') }}</p>
      </div>
      <RouterLink to="/dashboard" class="btn-secondary">
        <ArrowLeft class="h-3.5 w-3.5" :stroke-width="1.75" />
        {{ t('disc.backToDash') }}
      </RouterLink>
    </header>

    <div v-if="!hasPermission" class="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#F4F7FB] px-4 py-3">
      <div class="flex min-w-0 flex-1 items-start gap-2.5">
        <Compass class="mt-0.5 h-4 w-4 shrink-0 text-[#64748B]" :stroke-width="1.8" />
        <p class="min-w-0 text-[12.5px] leading-[1.7] text-[#64748B]">
          <span class="font-medium text-[#1E293B]">{{ t('disc.permTitle') }}</span>
          <span class="mx-1.5 text-[#CBD5E1]">·</span>{{ t('disc.permDesc') }}
        </p>
      </div>
      <button class="inline-flex h-8 shrink-0 items-center rounded-full bg-[#1E293B] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#0F172A] disabled:opacity-60" :disabled="enablingPermission" data-action="enable-discovery" @click="enablePermissionAndDiscover">
        {{ enablingPermission ? t('disc.permBusy') : t('disc.permAction') }}
      </button>
    </div>

    <div class="flex max-w-full items-center gap-1 overflow-x-auto border-b border-[#E8EEF5]" role="tablist" :aria-label="t('disc.tabsAria')">
      <button
        role="tab"
        :aria-selected="activeTab === 'discover'"
        class="relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors"
        :class="activeTab === 'discover' ? 'border-[#3B6EC9] text-[#1E293B]' : 'border-transparent text-[#64748B] hover:text-[#1E293B]'"
        @click="switchTab('discover')"
      >
        {{ t('disc.tabRecommend') }}
        <span
          v-if="recCount > 0"
          class="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
          :class="activeTab === 'discover' ? 'bg-[#EBF3FE] text-[#2F5CB0]' : 'bg-[#E2E8F0] text-[#475569]'"
        >{{ recCount }}</span>
      </button>
      <button
        role="tab"
        :aria-selected="activeTab === 'following'"
        class="relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors"
        :class="activeTab === 'following' ? 'border-[#3B6EC9] text-[#1E293B]' : 'border-transparent text-[#64748B] hover:text-[#1E293B]'"
        @click="switchTab('following')"
      >
        {{ t('disc.tabFollowing') }}
        <span
          v-if="unreadCount > 0"
          class="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
          :class="activeTab === 'following' ? 'bg-[#EBF3FE] text-[#2F5CB0]' : 'bg-[#D8E6F7] text-[#2F5CB0]'"
        >{{ unreadCount }}</span>
      </button>
      <button
        role="tab"
        :aria-selected="activeTab === 'sources'"
        class="relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors"
        :class="activeTab === 'sources' ? 'border-[#3B6EC9] text-[#1E293B]' : 'border-transparent text-[#64748B] hover:text-[#1E293B]'"
        @click="switchTab('sources')"
      >
        {{ t('disc.tabSources') }}
      </button>
    </div>

    <DiscoverySection
      v-if="activeTab === 'discover'"
      :has-permission="hasPermission"
      :refresh-key="discoveryRefreshKey"
      @changed="handleDiscoveryChanged"
      @tracked="handleDiscoveryChanged"
      @open-following="switchTab('following')"
    />

    <FollowingSection
      v-else-if="activeTab === 'following'"
      :default-interval="followingDefaultInterval"
      @changed="loadSummary"
      @tracked-changed="loadSummary"
    />

    <div v-else class="space-y-6">
      <section class="space-y-4" :aria-label="t('disc.sourcesAria')">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 class="section-title">{{ t('disc.tabSources') }}</h2>
            <p class="mt-1 text-[12px] text-[#64748B]">{{ t('disc.sourcesCount', { n: feedsList.length }) }}</p>
          </div>
          <button class="btn-secondary" @click="switchTab('following')">
            <Plus class="h-3.5 w-3.5" :stroke-width="1.75" />
            {{ t('disc.addSource') }}
          </button>
        </div>
        <div v-if="feedsList.length" class="rounded-[12px] border border-[#E8EEF5] bg-white px-5">
          <ul class="divide-y divide-[#E8EEF5]">
            <li v-for="feed in feedsList" :key="feed.id" class="flex flex-wrap items-center justify-between gap-4 py-4">
              <div class="min-w-0 flex-1">
                <div class="truncate text-[14px] font-medium text-[#1E293B]">{{ feed.title || feed.url }}</div>
                <div class="truncate text-[12px] text-[#64748B]">
                  {{ feed.url }} ·
                  {{ feed.scheduleMode === 'manual'
                    ? formatInterval(feed.intervalMinutes ?? 60)
                    : `${t('follow.autoInterval')} · ${formatInterval(feed.effectiveIntervalMinutes ?? feed.intervalMinutes ?? 60)}` }}
                </div>
              </div>
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  :aria-checked="feed.enabled"
                  :aria-label="`${t('disc.tabSources')} ${feed.title || feed.url}`"
                  :disabled="feedsBusy"
                  class="flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
                  :class="feed.enabled ? 'border-[#D8E6F7] bg-[#F4F8FE] text-[#2F5CB0]' : 'border-[#E8EEF5] bg-[#F8FAFC] text-[#64748B]'"
                  @click="toggleFeedSource(feed)"
                >
                  <span class="relative inline-flex h-4 w-7 items-center rounded-full transition-colors" :class="feed.enabled ? 'bg-[#3B6EC9]' : 'bg-[#CBD5E1]'">
                    <span class="inline-block h-3 w-3 transform rounded-full bg-white transition" :class="feed.enabled ? 'translate-x-3.5' : 'translate-x-0.5'" />
                  </span>
                  {{ feed.enabled ? t('disc.enabled') : t('disc.paused') }}
                </button>
                <button
                  class="btn-danger-ghost !h-8 !px-2.5 !text-[12px]"
                  :disabled="feedsBusy"
                  :title="t('disc.remove')"
                  :aria-label="t('disc.removeFeedAria', { title: feed.title || feed.url })"
                  @click="removeFeedSource(feed)"
                >
                  <Trash2 class="h-3.5 w-3.5" :stroke-width="1.75" />
                  {{ t('disc.remove') }}
                </button>
              </div>
            </li>
          </ul>
        </div>
        <div v-else class="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-dashed border-[#D6E0EC] bg-white px-5 py-6 text-[13px] text-[#475569]">
          <span>{{ t('disc.noSources') }}</span>
          <button class="btn-soft !h-8 !text-[12px]" @click="switchTab('following')">{{ t('disc.addSource') }}</button>
        </div>
      </section>

      <DiscoverPreferences @changed="handlePreferencesChanged" />
    </div>
  </div>
</template>
