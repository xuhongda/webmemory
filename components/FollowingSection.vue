<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  RefreshCw,
  Plus,
  Trash2,
  ExternalLink,
  CheckCheck,
  Clock,
  AlertCircle,
  ChevronRight,
  Sparkles,
} from 'lucide-vue-next';
import type { FollowingAddResult, FollowingItem, FollowingOverview, PageUpdateRecord } from '../types';
import { followingService } from '../services/followingService';
import { trackingService } from '../services/trackingService';
import { discoveryService } from '../services/discoveryService';
import { requestCrawlPermissions } from '../services/permissionService';
import { openOriginalUrl, pushToast, refreshData, refreshTick } from '../app/state';
import { formatInterval } from '../utils/trackPage';
import { sendTrackedUpdateNotification } from '../utils/notifications';
import { t } from '../i18n';
import { DEFAULT_DISCOVERY_SOURCES } from '../services/discoverConfig';
import { selectSeedSources, type SeedSource } from '../analysis/sourceSelection';
import type { InterestProfile } from '../analysis/interestProfile';
import UpdateDetailModal from './UpdateDetailModal.vue';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{ refreshSignal?: number; defaultInterval?: number }>();
const emit = defineEmits<{ changed: []; trackedChanged: [] }>();

const overview = ref<FollowingOverview | null>(null);
const loading = ref(true);
const newUrl = ref('');
const adding = ref(false);
const checkingAll = ref(false);
const checkingIds = ref<number[]>([]);
const busyKeys = ref<string[]>([]);
const selectedUpdate = ref<PageUpdateRecord | null>(null);

const showSources = ref(false);
const profileState = ref<InterestProfile | null>(null);
const profileLoaded = ref(false);
const addingSourceUrl = ref<string | null>(null);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** 已订阅源的域名集合：候选源用它判断「已添加」，不靠 URL 全等（抓取后 URL 常被规范化）。 */
const subscribedHosts = computed(() => {
  const hosts = new Set<string>();
  for (const item of overview.value?.items ?? []) {
    if (item.kind !== 'feed') continue;
    const host = (item.domain || hostOf(item.url)).toLowerCase().replace(/^www\./, '');
    if (host) hosts.add(host);
  }
  return hosts;
});

/** 按用户自己的兴趣画像挑候选源；已经订阅过的照常列出但标「已添加」，不再重复添加。 */
const candidateSources = computed(() =>
  showSources.value
    ? selectSeedSources(profileState.value, DEFAULT_DISCOVERY_SOURCES, 8).map((source) => ({
        source,
        subscribed: subscribedHosts.value.has(hostOf(source.url)),
      }))
    : [],
);

const hasRecentUpdates = computed(() => (overview.value?.updates.length ?? 0) > 0);
const defaultIntervalLabel = computed(() => formatInterval(props.defaultInterval ?? 60));

function itemKey(item: FollowingItem): string {
  return `${item.kind}-${item.id}`;
}

function statusText(item: FollowingItem): string {
  if (item.status === 'paused') return t('follow.statusPaused');
  if (item.status === 'error') return t('follow.statusError');
  if (item.status === 'pending') return t('follow.statusPending');
  if (item.status === 'updated') return t('follow.statusUpdated');
  return t('follow.statusOk');
}

function sourceLabel(item: FollowingItem): string {
  return item.kind === 'page' && item.sourceLabel === '网页更新' ? t('follow.pageSource') : item.sourceLabel;
}

function scheduleValue(item: FollowingItem): string {
  return item.scheduleMode === 'manual' ? String(item.intervalMinutes) : 'auto';
}

function scheduleTitle(item: FollowingItem): string | undefined {
  if (item.scheduleMode === 'manual') return undefined;
  const interval = formatInterval(item.effectiveIntervalMinutes ?? item.intervalMinutes);
  return `${t('follow.autoIntervalTitle')}（${interval}）`;
}

function errorDetail(item: FollowingItem): string {
  if (item.status !== 'error') return '';
  const message = item.lastError || t('follow.retryLater');
  if (!item.nextCheckAt || !item.enabled) return message;
  return `${message} · ${t('follow.retryIn', { time: formatRelative(item.nextCheckAt) })}`;
}

let loadToken = 0;

async function load() {
  const token = ++loadToken;
  loading.value = true;
  try {
    const next = await followingService.getOverview(30);
    if (token !== loadToken) return;
    overview.value = next;
    emit('changed');
  } catch (err) {
    if (token === loadToken) pushToast('error', t('follow.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    if (token === loadToken) loading.value = false;
  }
}

async function loadProfileForSources() {
  if (profileLoaded.value) return;
  profileLoaded.value = true;
  try {
    profileState.value = await discoveryService.buildProfile();
  } catch {
    profileState.value = null;
  }
}

/** 候选源只在用户主动点「看看推荐源」时展开，不在聚焦输入框时抢上来。 */
async function toggleSources() {
  showSources.value = !showSources.value;
  if (showSources.value) await loadProfileForSources();
}

/** 粘贴网址和点选候选源共用这一条添加路径，不再维护两套写入逻辑。 */
async function addUrl(rawUrl: string): Promise<FollowingAddResult | null> {
  const url = rawUrl.trim();
  if (!url || adding.value) return null;
  const granted = await requestCrawlPermissions();
  if (!granted) {
    pushToast('error', t('follow.permNeeded'));
    return null;
  }
  adding.value = true;
  try {
    const result = await followingService.addFollow(url);
    await load();
    emit('trackedChanged');
    if (result.kind === 'feed') {
      let extra = '';
      try {
        const refresh = await discoveryService.refreshFeedsAndScore(12, { discoverSources: false });
        extra = t('follow.feedExtra', { n: refresh.scoredSaved });
        refreshData();
      } catch {
        // Feed is already saved; recommendation refresh failure should not block following.
      }
      pushToast('success', t('follow.followFeedToast', { title: result.title.slice(0, 28), source: result.sourceLabel, extra }), 6000);
      await load();
      emit('changed');
    } else if (result.firstStatus === 'error') {
      pushToast('info', t('follow.followFirstErr', { err: result.error ?? t('follow.retryLater') }), 6500);
    } else {
      pushToast('success', t('follow.followPageToast', { title: result.title.slice(0, 28) }), 5000);
    }
    return result;
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err), 6000);
    return null;
  } finally {
    adding.value = false;
  }
}

async function addFollow() {
  const result = await addUrl(newUrl.value);
  if (result) newUrl.value = '';
}

async function addCandidate(source: SeedSource) {
  if (adding.value || addingSourceUrl.value) return;
  addingSourceUrl.value = source.url;
  try {
    await addUrl(source.url);
  } finally {
    addingSourceUrl.value = null;
  }
}

async function checkOne(item: FollowingItem) {
  if (item.kind !== 'page' || checkingIds.value.includes(item.id)) return;
  checkingIds.value.push(item.id);
  try {
    const outcome = await followingService.checkPageNow(item.id, sendTrackedUpdateNotification);
    await load();
    emit('changed');
    if (outcome.status === 'changed') {
      pushToast('success', outcome.notified ? t('follow.updateNotified', { summary: outcome.summary ?? '' }) : t('follow.updateFound', { summary: outcome.summary ?? '' }), 7000);
    } else if (outcome.status === 'unchanged') {
      pushToast('info', t('follow.noChange'));
    } else {
      pushToast('error', t('follow.checkFailed', { err: outcome.error ?? '' }), 6000);
    }
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    checkingIds.value = checkingIds.value.filter((id) => id !== item.id);
  }
}

async function checkAllDue() {
  if (checkingAll.value) return;
  checkingAll.value = true;
  try {
    const [outcomes, feedResult] = await Promise.all([
      trackingService.checkDuePages(20, sendTrackedUpdateNotification),
      discoveryService
        .refreshFeedsAndScore(6, { discoverSources: false, force: false })
        .catch(() => ({ feedsChecked: 0, feedsFailed: 0, scoredSaved: 0, discoveredSources: 0 })),
    ]);
    await load();
    emit('changed');
    const changed = outcomes.filter((o) => o.status === 'changed').length;
    const errors = outcomes.filter((o) => o.status === 'error').length;
    const feedPart = feedResult.feedsChecked > 0 ? t('follow.feedPart', { n: feedResult.feedsChecked }) : '';
    const errPart = errors ? t('follow.checkErrPart', { n: errors }) : '';
    pushToast('success', t('follow.checkDoneToast', { due: outcomes.length, changed, errors: errPart, feeds: feedPart }), 6000);
  } finally {
    checkingAll.value = false;
  }
}

async function markAllRead() {
  if (!overview.value?.unreadCount) return;
  await trackingService.markUpdatesRead();
  await load();
  emit('changed');
  pushToast('success', t('follow.allReadToast'));
}

async function markOneRead(update: PageUpdateRecord) {
  if (update.id === undefined || update.read) return;
  await trackingService.markUpdatesRead([update.id]);
  await load();
  emit('changed');
}

async function toggleItem(item: FollowingItem) {
  const key = itemKey(item);
  if (busyKeys.value.includes(key)) return;
  busyKeys.value.push(key);
  try {
    await followingService.setEnabled(item.kind, item.id, !item.enabled);
    await load();
    emit('changed');
    pushToast('success', item.enabled ? t('follow.pausedToast', { title: item.title.slice(0, 24) }) : t('follow.resumedToast', { title: item.title.slice(0, 24) }));
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    busyKeys.value = busyKeys.value.filter((k) => k !== key);
  }
}

async function changeSchedule(item: FollowingItem, event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  const key = itemKey(item);
  if (busyKeys.value.includes(key)) return;
  if (value === scheduleValue(item)) return;
  busyKeys.value.push(key);
  try {
    if (value === 'auto') {
      await followingService.setAutoInterval(item.kind, item.id);
      pushToast('success', t('follow.autoIntervalToast'));
    } else {
      const minutes = Number(value);
      if (!Number.isFinite(minutes)) return;
      await followingService.setInterval(item.kind, item.id, minutes);
      pushToast('success', t('follow.intervalToast', { interval: formatInterval(minutes) }));
    }
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
    await load();
  } finally {
    busyKeys.value = busyKeys.value.filter((k) => k !== key);
  }
}

async function removeItem(item: FollowingItem) {
  const key = itemKey(item);
  if (busyKeys.value.includes(key)) return;
  busyKeys.value.push(key);
  try {
    await followingService.remove(item.kind, item.id);
    await load();
    emit('changed');
    emit('trackedChanged');
    pushToast('success', t('follow.unfollowToast', { title: item.title.slice(0, 24) }));
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    busyKeys.value = busyKeys.value.filter((k) => k !== key);
  }
}

async function handleUpdateChanged() {
  await load();
  emit('changed');
}

function formatRelative(ts: number): string {
  if (!ts) return t('follow.neverChecked');
  const diff = ts - Date.now();
  const future = diff > 0;
  const abs = Math.abs(diff);
  if (abs < 60_000) return future ? t('follow.relSoon') : t('follow.relJustNow');
  if (abs < 3_600_000) {
    const minutes = Math.max(1, Math.round(abs / 60_000));
    return future ? t('follow.relInMinutes', { n: minutes }) : t('follow.relMinutesAgo', { n: minutes });
  }
  if (abs < 86_400_000) {
    const hours = Math.max(1, Math.round(abs / 3_600_000));
    return future ? t('follow.relInHours', { n: hours }) : t('follow.relHoursAgo', { n: hours });
  }
  const days = Math.max(1, Math.round(abs / 86_400_000));
  return future ? t('follow.relInDays', { n: days }) : t('follow.relDaysAgo', { n: days });
}

function statusPillClass(status: FollowingItem['status']): string {
  if (status === 'updated') return 'text-[#B7864E]';
  if (status === 'ok') return 'text-[#56846B]';
  if (status === 'error') return 'text-[#B65C55]';
  if (status === 'pending') return 'text-[#475569]';
  return 'text-[#64748B]';
}

function statusDotClass(status: FollowingItem['status']): string {
  if (status === 'updated') return 'bg-amber-500';
  if (status === 'ok') return 'bg-emerald-500';
  if (status === 'error') return 'bg-red-500';
  return 'bg-slate-300';
}

watch(() => props.refreshSignal, () => void load());
watch(refreshTick, () => void load());
onMounted(load);
defineExpose({ reload: load });
</script>

<template>
  <section class="space-y-4" :aria-label="t('follow.aria')">
    <p class="text-xs leading-relaxed text-slate-500">{{ t('follow.intro') }}</p>

    <div class="space-y-5">
      <form class="rounded-[12px] border border-[#E8EEF5] bg-white p-5" @submit.prevent="addFollow">
        <div class="flex flex-wrap items-center gap-2.5">
          <input
            v-model="newUrl"
            class="input flex-1 !min-w-[260px] !text-[13px]"
            style="min-height: 38px"
            :placeholder="t('follow.urlPlaceholder')"
            :aria-label="t('follow.urlAria')"
          />
          <button type="submit" class="btn-primary !h-[38px] !px-4" :disabled="adding" data-action="add-follow">
            <Plus class="h-4 w-4" />{{ adding ? t('follow.adding') : t('follow.add') }}
          </button>
        </div>
        <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 text-[12px] leading-relaxed text-[#64748B]">
            {{ t('follow.autoHint', { interval: defaultIntervalLabel }) }}
          </p>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-[#2F5CB0] transition-colors hover:text-[#1E293B]"
            :aria-expanded="showSources"
            data-action="toggle-source-market"
            @click="toggleSources"
          >
            <Sparkles class="h-3.5 w-3.5" :stroke-width="1.8" />{{ showSources ? t('follow.marketHide') : t('follow.marketShow') }}
          </button>
        </div>
      </form>

      <section v-if="showSources" class="rounded-[12px] border border-[#E8EEF5] bg-white p-4" data-source-market>
        <p class="text-[12px] leading-relaxed text-[#64748B]">{{ t('follow.marketIntro') }}</p>
        <ul v-if="candidateSources.length" class="mt-2 divide-y divide-[#E8EEF5]">
          <li
            v-for="entry in candidateSources"
            :key="entry.source.url"
            class="flex flex-wrap items-center justify-between gap-3 py-2.5"
            data-source-candidate
          >
            <div class="min-w-0 flex-1">
              <div class="truncate text-[13px] font-medium text-[#1E293B]">{{ entry.source.title }}</div>
              <div class="truncate text-[11.5px] text-[#64748B]">{{ entry.source.url }}</div>
            </div>
            <span v-if="entry.subscribed" class="shrink-0 text-[12px] text-[#94A3B8]">{{ t('follow.marketAdded') }}</span>
            <button
              v-else
              type="button"
              class="btn-secondary !h-7 shrink-0 !px-2.5 !text-[12px]"
              :disabled="adding"
              data-action="add-source-candidate"
              @click="addCandidate(entry.source)"
            >{{ addingSourceUrl === entry.source.url ? t('follow.adding') : t('follow.marketAdd') }}</button>
          </li>
        </ul>
        <p v-else class="mt-2 text-[12px] leading-relaxed text-[#64748B]">{{ t('follow.marketEmpty') }}</p>
      </section>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="text-[13px] text-[#475569]">
          {{ t('follow.followingCount', { n: overview?.items.length ?? 0 }) }}
        </div>
        <div v-if="overview?.items.length || overview?.unreadCount" class="flex flex-wrap gap-2">
          <button
            v-if="overview?.items.length"
            class="btn-secondary"
            :disabled="checkingAll"
            data-action="check-tracked-due"
            @click="checkAllDue"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': checkingAll }" />
            {{ checkingAll ? t('follow.checking') : t('follow.checkDue') }}
          </button>
          <button v-if="overview?.unreadCount" class="btn-secondary" data-action="mark-all-updates-read" @click="markAllRead">
            <CheckCheck class="h-3.5 w-3.5" />{{ t('follow.markAllRead') }}
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-6" :class="hasRecentUpdates ? 'xl:grid-cols-5' : ''">
        <div :class="hasRecentUpdates ? 'xl:col-span-3' : ''">
          <h2 class="mb-2.5 text-sm font-semibold text-slate-700">{{ t('follow.listTitle') }}</h2>
          <div v-if="loading && !overview" class="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">{{ t('follow.loadingList') }}</div>
          <div v-else-if="overview?.items.length" class="border-b border-[#E8EEF5]">
            <div
              v-for="item in overview.items"
              :key="itemKey(item)"
              class="border-t border-[#E8EEF5] py-4"
              data-follow-item
              :data-follow-kind="item.kind"
              :data-tracked-page-row="item.kind === 'page' ? '' : undefined"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2 text-[12px]">
                    <span class="font-normal text-[#475569]">{{ sourceLabel(item) }}</span>
                    <span class="text-[#64748B]">· {{ item.domain }}</span>
                  </div>
                  <button
                    class="mt-1.5 block max-w-full truncate text-left text-sm font-semibold text-slate-800 hover:text-blue-600"
                    :title="item.url"
                    @click="openOriginalUrl(item.url)"
                  >{{ item.title }}</button>
                  <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-400">
                    <span>{{ t('follow.lastChecked', { time: formatRelative(item.lastCheckedAt) }) }}</span>
                    <span v-if="item.enabled && item.nextCheckAt" class="inline-flex items-center gap-1">
                      <Clock class="h-3 w-3" />{{ t('follow.nextCheck', { time: formatRelative(item.nextCheckAt) }) }}
                    </span>
                    <span v-if="item.kind === 'page' && item.changeCount">{{ t('follow.capturedChanges', { n: item.changeCount }) }}</span>
                    <span v-if="item.kind === 'feed' && item.itemCount !== undefined">{{ t('follow.readItems', { n: item.itemCount }) }}</span>
                    <ShareUrlButton
                      :url="item.url"
                      :title="item.title"
                      :domain="item.domain"
                      variant="sm"
                      data-action="share-follow-url"
                      class="rounded p-1 text-slate-400 transition hover:bg-white hover:text-blue-600"
                    />
                    <span class="ml-auto inline-flex items-center gap-2">
                      <button
                        role="switch"
                        :aria-label="item.enabled ? t('follow.pauseAria', { title: item.title }) : t('follow.resumeAria', { title: item.title })"
                        :aria-checked="item.enabled"
                        class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50"
                        :class="item.enabled ? 'bg-blue-600' : 'bg-slate-300'"
                        :disabled="busyKeys.includes(itemKey(item))"
                        data-action="toggle-follow"
                        @click="toggleItem(item)"
                      >
                        <span class="inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition" :class="item.enabled ? 'translate-x-4' : 'translate-x-0.5'" />
                      </button>
                      <select
                        :value="scheduleValue(item)"
                        :title="scheduleTitle(item)"
                        class="max-w-[112px] rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-600"
                        :aria-label="t('follow.intervalAria', { title: item.title })"
                        @change="changeSchedule(item, $event)"
                      >
                        <option value="auto">{{ t('follow.autoInterval') }}</option>
                        <option :value="15">{{ t('follow.every15m') }}</option>
                        <option :value="30">{{ t('follow.every30m') }}</option>
                        <option :value="60">{{ t('follow.every1h') }}</option>
                        <option :value="360">{{ t('follow.every6h') }}</option>
                        <option :value="1440">{{ t('follow.every24h') }}</option>
                        <option :value="10080">{{ t('follow.every7d') }}</option>
                      </select>
                    </span>
                  </div>
                  <p
                    v-if="errorDetail(item)"
                    class="mt-1.5 flex items-start gap-1 text-[11px] leading-relaxed text-red-500"
                    :title="item.lastError"
                  >
                    <AlertCircle class="mt-px h-3 w-3 shrink-0" />
                    <span class="min-w-0 truncate">{{ errorDetail(item) }}</span>
                  </p>
                </div>
                <div class="flex shrink-0 flex-col items-end gap-1.5">
                  <span
                    class="inline-flex items-center gap-1.5 text-[12px]"
                    :class="statusPillClass(item.status)"
                    :title="item.status === 'ok' ? statusText(item) : undefined"
                  >
                    <span class="h-1.5 w-1.5 rounded-full" :class="statusDotClass(item.status)" />
                    <span v-if="item.status !== 'ok'">{{ statusText(item) }}</span>
                    <span v-if="item.unreadUpdates > 0" class="font-medium text-[#3B6EC9]">({{ item.unreadUpdates }})</span>
                  </span>
                  <div class="flex items-center gap-1">
                    <button
                      v-if="item.kind === 'page'"
                      class="btn-secondary !h-8 !px-2.5 !text-[12px]"
                      :disabled="checkingIds.includes(item.id)"
                      :aria-label="t('follow.checkNowAria', { title: item.title })"
                      data-action="check-follow-page"
                      @click="checkOne(item)"
                    >{{ checkingIds.includes(item.id) ? t('follow.checkingBtn') : t('follow.checkBtn') }}</button>
                    <button
                      class="btn-icon !h-8 !w-8 hover:!text-[#B65C55]"
                      :disabled="busyKeys.includes(itemKey(item))"
                      :aria-label="t('follow.removeAria', { title: item.title })"
                      data-action="remove-follow"
                      @click="removeItem(item)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs leading-relaxed text-slate-400">
            {{ t('follow.emptyList') }}
          </div>
        </div>

        <aside v-if="hasRecentUpdates" class="xl:col-span-2">
          <h2 class="mb-2.5 text-sm font-semibold text-slate-700">{{ t('follow.recentTitle') }}</h2>
          <div class="max-h-[480px] overflow-y-auto border-b border-[#E8EEF5]">
            <div
              v-for="update in overview?.updates ?? []"
              :key="update.id"
              class="border-t border-[#E8EEF5] py-3.5"
              data-page-update-item
            >
              <div class="flex items-center justify-between gap-2 text-[12px]">
                <span :class="update.read ? 'text-[#64748B]' : 'text-[#3B6EC9]'">
                  {{ update.read ? t('follow.read') : t('follow.newUpdate') }} · {{ formatRelative(update.changedAt) }}
                </span>
                <div class="flex items-center gap-3">
                  <span class="text-[12px] text-[#64748B]">{{ update.important === false ? t('follow.normalUpdate') : t('follow.importantUpdate') }}</span>
                  <button v-if="!update.read" class="text-slate-400 hover:text-blue-600" data-action="mark-update-read" @click="markOneRead(update)">{{ t('follow.markRead') }}</button>
                  <ShareUrlButton
                    :url="update.url"
                    :title="update.title"
                    variant="xs"
                    data-action="share-update-url"
                    class="rounded p-1 text-slate-400 transition hover:bg-white hover:text-blue-600"
                  />
                  <button class="text-slate-400 hover:text-blue-600" :aria-label="t('follow.openUpdateAria', { title: update.title })" @click="openOriginalUrl(update.url)">
                    <ExternalLink class="h-3 w-3" />
                  </button>
                </div>
              </div>
              <button
                class="mt-1 block max-w-full truncate text-left text-xs font-semibold text-slate-800 hover:text-blue-600"
                :title="t('follow.diffTitle', { title: update.title })"
                data-action="open-update-detail"
                @click="selectedUpdate = update"
              >{{ update.title }}</button>
              <p class="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">{{ update.summary }}</p>
              <button
                class="btn-soft mt-2 !h-7 !px-2.5 !text-[12px]"
                :aria-label="t('follow.viewDiffAria', { title: update.title })"
                @click="selectedUpdate = update"
              >{{ t('follow.viewDiff') }}<ChevronRight class="h-3 w-3" /></button>
            </div>
          </div>
        </aside>
      </div>
    </div>

    <UpdateDetailModal
      v-if="selectedUpdate"
      :update="selectedUpdate"
      @close="selectedUpdate = null"
      @changed="handleUpdateChanged"
    />
  </section>
</template>
