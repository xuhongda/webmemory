<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { RefreshCw, Upload, ArrowUpRight, Search } from 'lucide-vue-next';
import type { DashboardInsightData, InsightCard as InsightCardModel, TopicBundle } from '../types';
import { insightService } from '../services/insightService';
import { importBrowserHistory } from '../services/browserImportService';
import type { ImportProgress } from '../collectors/historyCollector';
import { isOperationCancelled } from '../utils/abort';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { formatDuration } from '../utils/format';
import { intlLocale, t } from '../i18n';
import InsightCard from '../components/InsightCard.vue';
import TopBar from '../components/TopBar.vue';
import SiteIcon from '../components/ui/SiteIcon.vue';
import ProgressBar from '../components/ProgressBar.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';

const router = useRouter();
const data = ref<DashboardInsightData | null>(null);
const loading = ref(true);
const rebuilding = ref(false);
const dismissedCount = ref(0);

const importModalOpen = ref(false);
const importing = ref(false);
const importResultText = ref('');
const importProgress = ref<ImportProgress | null>(null);
let importController: AbortController | null = null;
const selectedBundle = ref<TopicBundle | null>(null);

const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return t('dash.greetingNight');
  if (h < 11) return t('dash.greetingMorning');
  if (h < 14) return t('dash.greetingNoon');
  if (h < 18) return t('dash.greetingAfternoon');
  return t('dash.greetingEvening');
});

const dateLabel = computed(() =>
  new Intl.DateTimeFormat(intlLocale.value, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()),
);

const hasDwellMetric = computed(() => {
  const activity = data.value?.activity;
  return Boolean(activity && (activity.todayDwellMs > 0 || activity.todayDwellSource === 'daily'));
});

const dwellLabel = computed(() => {
  const activity = data.value?.activity;
  if (!activity) return { value: '', unit: '' };
  if (activity.todayDwellMs > 0) {
    const approximate = activity.todayDwellSource === 'legacy' || activity.todayDwellSource === 'mixed';
    return { value: `${approximate ? '~' : ''}${formatDuration(activity.todayDwellMs)}`, unit: '' };
  }
  if (activity.todayDwellSource === 'daily') return { value: t('dash.lessThanMin'), unit: '' };
  return { value: t('dash.noDwellData'), unit: '' };
});

const statLine = computed(() => {
  const activity = data.value?.activity;
  if (!activity) return [];
  const items = [{ label: t('dash.todayBrowsing'), value: String(activity.todayPageCount), unit: t('dash.pagesUnit') }];
  if (hasDwellMetric.value) items.push({ label: t('dash.todayDwell'), value: dwellLabel.value.value, unit: '' });
  items.push({ label: t('dash.activeTopics7d'), value: String(activity.activeTopicCount), unit: t('dash.topicUnit') });
  return items;
});

const leadCards = computed(() => {
  if (!data.value) return [];
  const nonNoise = data.value.cards.filter((c) => c.type !== 'noise');
  return (nonNoise.length > 0 ? nonNoise : data.value.cards).slice(0, 4);
});

const shiftByKey = computed(() => {
  const map = new Map<string, DashboardInsightData['activity']['interestShifts'][number]>();
  for (const item of data.value?.activity.interestShifts ?? []) map.set(item.topicKey, item);
  return map;
});

const reviewPages = computed(() => {
  if (!data.value) return [];
  const seen = new Set<string>();
  const pages: Array<{ url: string; title: string; domain: string; lastVisitTime: number; valueScore: number }> = [];
  const all = data.value.topics.flatMap((b) => b.pages).sort((a, b) => b.valueScore - a.valueScore || b.lastVisitTime - a.lastVisitTime);
  for (const p of all) {
    if (p.isSearchPage || seen.has(p.canonicalUrl)) continue;
    seen.add(p.canonicalUrl);
    pages.push(p);
    if (pages.length >= 8) break;
  }
  return pages;
});

const attentionMix = computed(() => {
  const topics = [...(data.value?.topics ?? [])];
  if (!topics.length) return [];
  topics.sort((a, b) => b.pages.length - a.pages.length);
  const ranked = topics.slice(0, 5);
  const total = ranked.reduce((sum, bundle) => sum + bundle.pages.length, 0) || 1;
  const max = ranked[0]?.pages.length || 1;
  return ranked.map((bundle) => ({
    key: bundle.topic.key,
    title: bundle.topic.title,
    pages: bundle.pages.length,
    pct: Math.round((bundle.pages.length / total) * 100),
    width: Math.max(4, Math.round((bundle.pages.length / max) * 100)),
  }));
});

function trendText(key: string): { text: string; class: string } {
  const shift = shiftByKey.value.get(key);
  if (!shift) return { text: t('dash.trendKeep'), class: 'text-[#B0B0B5]' };
  if (shift.direction === 'new') return { text: t('dash.trendNew'), class: 'text-[#2E5FE0]' };
  if (shift.direction === 'rising') return { text: t('dash.trendRising'), class: 'text-[#12805C]' };
  if (shift.direction === 'cooling') return { text: t('dash.trendCooling'), class: 'text-[#B0B0B5]' };
  return { text: t('dash.trendKeep'), class: 'text-[#B0B0B5]' };
}

function formatLastVisit(ts: number): string {
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days <= 0) {
    return new Intl.DateTimeFormat(intlLocale.value, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
  }
  if (days === 1) return t('common.yesterday');
  if (days < 30) return t('common.daysAgo', { n: days });
  const d = new Date(ts);
  return t('common.monthDay', { m: d.getMonth() + 1, d: d.getDate() });
}

let requestId = 0;
async function load(forceRebuild = false) {
  const current = ++requestId;
  if (forceRebuild) rebuilding.value = true;
  try {
    const [result, dismissed] = await Promise.all([
      insightService.getDashboardData(forceRebuild),
      insightService.getDismissedCount(),
    ]);
    if (current !== requestId) return;
    data.value = result;
    dismissedCount.value = dismissed;
    if (selectedBundle.value) {
      selectedBundle.value = result.topics.find((b) => b.topic.key === selectedBundle.value!.topic.key) ?? selectedBundle.value;
    }
  } catch (err) {
    if (current === requestId) pushToast('error', t('dash.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    if (current === requestId) {
      loading.value = false;
      rebuilding.value = false;
    }
  }
}

function openTopic(bundle: TopicBundle) {
  selectedBundle.value = data.value?.topics.find((b) => b.topic.key === bundle.topic.key) ?? bundle;
}

function onCardAction(card: InsightCardModel) {
  if (card.type === 'noise') {
    void router.push({ path: '/history', query: { mode: 'topic' } });
    return;
  }
  if (card.urls[0]) openOriginalUrl(card.urls[0].url);
}

async function restoreDismissed() {
  await insightService.restoreDismissedTopics();
  await load(true);
}

async function runImportBrowserHistory() {
  if (importing.value) return;
  importing.value = true;
  importResultText.value = '';
  importProgress.value = { phase: 'search', percent: 2, processed: 0, total: 0 };
  importController = new AbortController();
  try {
    const result = await importBrowserHistory({
      signal: importController.signal,
      onProgress: (progress) => { importProgress.value = progress; },
    });
    importResultText.value = t('dash.importResultSummary', { fetched: result.fetched, valid: result.valid, added: result.added, updated: result.updated, skipped: result.skippedExcluded });
    pushToast('success', t('dash.importToast', { fetched: result.fetched }), 6000);
    await load(true);
  } catch (err) {
    if (isOperationCancelled(err)) {
      importResultText.value = t('dash.importCancelled');
    } else {
      importResultText.value = err instanceof Error ? err.message : String(err);
      pushToast('error', t('dash.importFailed', { msg: importResultText.value }), 6000);
    }
  } finally {
    importing.value = false;
    importProgress.value = null;
    importController = null;
  }
}

function cancelImport() {
  importController?.abort();
}

// 首页主搜索：首屏标题下方的宽搜索胶囊，直接跳进全文检索页
const heroKeyword = ref('');
const heroFocused = ref(false);
const heroSearchRef = ref<HTMLInputElement | null>(null);
const heroShortcutHint = computed(() =>
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K',
);

function submitHeroSearch() {
  const q = heroKeyword.value.trim();
  void router.push({ path: '/search', query: q ? { q } : {} });
}

function onHeroSearchKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    heroSearchRef.value?.focus();
    heroSearchRef.value?.select();
  }
}

watch(refreshTick, () => void load(false));
onMounted(() => {
  void load(false);
  window.addEventListener('keydown', onHeroSearchKeydown);
});
onUnmounted(() => {
  requestId += 1;
  window.removeEventListener('keydown', onHeroSearchKeydown);
});
</script>

<template>
  <div>
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#1D1D1F]">{{ t('dash.title') }}</h1>
        <p class="mt-2 text-[13px] leading-[1.6] text-[#86868B]">{{ t('dash.subtitle', { greeting, date: dateLabel }) }}</p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2.5">
        <div class="flex items-center gap-0.5">
          <Button variant="ghost" size="sm" :disabled="rebuilding" @click="load(true)">
            <RefreshCw class="h-3.5 w-3.5" :stroke-width="1.7" :class="{ 'animate-spin': rebuilding }" />
            {{ rebuilding ? t('dash.analyzing') : t('dash.reanalyze') }}
          </Button>
          <Button variant="ghost" size="sm" @click="importModalOpen = true; importResultText = ''">
            <Upload class="h-3.5 w-3.5" :stroke-width="1.7" />
            {{ t('dash.importHistory') }}
          </Button>
        </div>
        <TopBar :show-search="false" />
      </div>
    </header>

    <form
      class="mt-6 flex h-11 w-full items-center gap-2.5 rounded-full bg-white px-4 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-20px_rgba(0,0,0,0.16)] transition-shadow duration-150 focus-within:shadow-[0_0_0_3px_rgba(46,95,224,0.12),0_8px_24px_-20px_rgba(0,0,0,0.16)]"
      role="search"
      data-action="dashboard-search-form"
      @submit.prevent="submitHeroSearch"
    >
      <Search class="h-4 w-4 shrink-0 text-[#86868B]" :stroke-width="1.8" />
      <input
        ref="heroSearchRef"
        v-model="heroKeyword"
        type="search"
        class="h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-[#1D1D1F] outline-none placeholder:text-[#86868B] [&::-webkit-search-cancel-button]:appearance-none"
        :placeholder="t('topbar.searchPlaceholder')"
        :title="t('topbar.searchPlaceholder')"
        :aria-label="t('topbar.searchAria')"
        data-action="dashboard-search"
        @focus="heroFocused = true"
        @blur="heroFocused = false"
      />
      <kbd
        v-if="!heroKeyword && !heroFocused"
        class="shrink-0 rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 text-[#86868B]"
      >{{ heroShortcutHint }}</kbd>
      <button
        type="submit"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#6E6E73] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F]"
        :aria-label="t('topbar.searchButton')"
        :title="t('topbar.searchButton')"
      >
        <ArrowUpRight class="h-4 w-4" :stroke-width="1.8" />
      </button>
    </form>

    <div v-if="loading && !data" class="py-24 text-center text-[13px] text-[#86868B]">{{ t('dash.loadingFootprints') }}</div>

    <template v-if="data">
      <!-- 今日记忆：一张白卡，左叙事 / 右分布，信息填满不留空档 -->
      <section class="mt-8" :aria-label="t('dash.overviewAria')" data-activity-brief>
        <Card tone="iris" class="px-6 py-6 lg:px-7 lg:py-7">
          <div class="grid grid-cols-1 items-start gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1.3fr)_minmax(248px,0.7fr)]">
            <div class="min-w-0">
              <p class="flex flex-wrap items-baseline gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#86868B]">
                <span>{{ t('dash.todayMemory') }}</span>
                <span v-if="data.stale" class="text-[11px] font-normal normal-case tracking-normal text-[#B0B0B5]">{{ t('dash.staleResult') }}</span>
              </p>
              <p class="mt-3 max-w-[40rem] text-[19px] font-medium leading-[1.65] tracking-[-0.012em] text-[#1D1D1F]">
                {{ data.activity.headline }}
              </p>

              <dl class="mt-6 flex flex-wrap items-baseline gap-x-10 gap-y-5">
                <div v-for="item in statLine" :key="item.label" class="min-w-0">
                  <dt class="text-[11.5px] text-[#86868B]">{{ item.label }}</dt>
                  <dd class="mt-1.5 flex items-baseline gap-1 text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#1D1D1F]">
                    {{ item.value }}<span class="text-[12px] font-normal tracking-normal text-[#86868B]">{{ item.unit }}</span>
                  </dd>
                </div>
              </dl>

              <div class="mt-6 flex flex-wrap items-center gap-4">
                <Button as-child variant="default" size="lg">
                  <RouterLink to="/discover" data-link="open-discover">
                    {{ t('dash.continueResearch') }}
                    <ArrowUpRight class="h-3.5 w-3.5" :stroke-width="1.9" />
                  </RouterLink>
                </Button>
                <p class="text-[12px] leading-[1.6] text-[#A1A1A6]">
                  {{ t('dash.summaryLine', { topics: data.metrics.topicCount, pages: data.metrics.nonSearchCanonicalCount ?? data.metrics.canonicalPageCount }) }}
                </p>
              </div>
            </div>

            <div v-if="attentionMix.length" class="min-w-0">
              <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#86868B]">{{ t('dash.distLabel') }}</p>
              <ul class="mt-4 space-y-[11px]">
                <li v-for="item in attentionMix" :key="item.key" class="flex items-center gap-3">
                  <span class="w-[96px] shrink-0 truncate text-[12px] text-[#1D1D1F]">{{ item.title }}</span>
                  <span class="h-[3px] flex-1 overflow-hidden rounded-full bg-black/[0.055]">
                    <span
                      class="block h-full rounded-full bg-[#1D1D1F]/55"
                      :style="{ width: `${item.width}%` }"
                    />
                  </span>
                  <span class="w-[32px] shrink-0 text-right text-[11.5px] tabular-nums text-[#86868B]">{{ item.pct }}%</span>
                </li>
              </ul>
              <p class="mt-4 text-[11.5px] leading-[1.7] text-[#A1A1A6]">{{ t('dash.distNote') }}</p>
            </div>
          </div>
        </Card>
      </section>

      <div class="mt-14 grid grid-cols-1 gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1.55fr)_minmax(290px,0.85fr)]">
        <section :aria-label="t('dash.topicsAria')">
          <div class="flex items-baseline justify-between gap-4">
            <div class="min-w-0">
              <h2 class="text-[15px] font-semibold tracking-[-0.012em] text-[#1D1D1F]">{{ t('dash.recentTopics') }}</h2>
              <p class="mt-1 text-[12px] leading-[1.6] text-[#86868B]">{{ t('dash.topicSub') }}</p>
            </div>
            <RouterLink
              :to="{ path: '/history', query: { mode: 'topic' } }"
              class="shrink-0 text-[12.5px] font-medium text-[#2E5FE0] hover:underline"
            >{{ t('dash.allTopics') }}</RouterLink>
          </div>

          <Card v-if="data.topics.length" tone="sky" class="mt-3 p-1.5">
            <button
              v-for="bundle in data.topics.slice(0, 4)"
              :key="bundle.topic.key"
              type="button"
              class="flex w-full items-center rounded-[12px] px-3.5 py-3 text-left transition-colors hover:bg-black/[0.035] focus-visible:bg-black/[0.035]"
              :aria-label="t('topicCard.detail')"
              data-topic-card
              data-interest-shift
              @click="openTopic(bundle)"
            >
              <span class="min-w-0 flex-1">
                <span class="flex items-baseline gap-2">
                  <span class="truncate text-[14px] font-semibold text-[#1D1D1F]">{{ bundle.topic.title }}</span>
                  <span class="shrink-0 text-[11px] font-medium" :class="trendText(bundle.topic.key).class">
                    {{ trendText(bundle.topic.key).text }}
                  </span>
                </span>
                <span class="mt-1 block truncate text-[11.5px] leading-[1.5] text-[#86868B]">
                  {{ t('dash.topicPages', { n: bundle.pages.length }) }} · {{ bundle.topic.keywords.slice(0, 4).join(' / ') }}
                </span>
              </span>
            </button>
          </Card>

          <p v-if="dismissedCount > 0" class="mt-3 text-[11.5px] text-[#A1A1A6]">
            {{ t('dash.reducedCount', { n: dismissedCount }) }} ·
            <button class="text-[#2E5FE0] hover:underline" @click="restoreDismissed">{{ t('dash.restoreAll') }}</button>
          </p>

          <div v-if="!data.topics.length" class="mt-3 rounded-[14px] bg-white px-6 py-12 text-center">
            <p class="text-[13px] text-[#86868B]">{{ t('dash.noTopics') }}</p>
            <Button variant="secondary" size="sm" class="mt-4" @click="importModalOpen = true">
              {{ t('dash.importBrowserHistory') }}
            </Button>
          </div>
        </section>

        <aside :aria-label="t('dash.leadsTitleLong')">
          <div>
            <h2 class="text-[15px] font-semibold tracking-[-0.012em] text-[#1D1D1F]">{{ t('dash.leadsTitle') }}</h2>
            <p class="mt-1 text-[12px] leading-[1.6] text-[#86868B]">{{ t('dash.leadsSub') }}</p>
          </div>
          <div v-if="leadCards.length" class="mt-3 space-y-3">
            <InsightCard
              v-for="card in leadCards"
              :key="card.type"
              :card="card"
              @action="onCardAction"
              @changed="load(false)"
            />
          </div>
        </aside>
      </div>

      <section v-if="reviewPages.length" class="mt-14" :aria-label="t('dash.reviewTitleLong')">
        <div class="flex items-baseline justify-between gap-4">
          <h2 class="text-[15px] font-semibold tracking-[-0.012em] text-[#1D1D1F]">{{ t('dash.reviewTitle') }}</h2>
          <RouterLink to="/history" class="text-[12.5px] font-medium text-[#2E5FE0] hover:underline" data-link="open-history">
            {{ t('dash.allRecords') }}
          </RouterLink>
        </div>
        <Card class="mt-3 p-1.5">
          <div class="grid grid-cols-1 gap-x-2 md:grid-cols-2">
            <button
              v-for="page in reviewPages"
              :key="page.url"
              type="button"
              class="group flex w-full items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition-colors hover:bg-[#F5F5F7]"
              :title="page.url"
              @click="openOriginalUrl(page.url)"
            >
              <SiteIcon size="xs" quiet :url="page.url" :domain="page.domain" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] text-[#1D1D1F]">{{ page.title }}</span>
                <span class="mt-0.5 block truncate text-[11.5px] leading-[1.5] text-[#86868B]">{{ page.domain }}</span>
              </span>
              <span class="shrink-0 text-[11.5px] tabular-nums text-[#B0B0B5]">{{ formatLastVisit(page.lastVisitTime) }}</span>
            </button>
          </div>
        </Card>
      </section>
    </template>

    <TopicDetailModal v-if="selectedBundle" :bundle="selectedBundle" @close="selectedBundle = null" @changed="load(true)" />

    <div
      v-if="importModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="t('dash.importBrowserHistory')"
    >
      <Card class="w-full max-w-md p-6 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.35)]">
        <h3 class="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">{{ t('dash.importModalTitle') }}</h3>
        <p class="mt-2 text-[13px] leading-[1.7] text-[#6E6E73]">{{ t('dash.importModalDesc') }}</p>
        <ProgressBar
          v-if="importProgress"
          class="mt-4"
          :percent="importProgress.percent"
          :message="importProgress.phase === 'search' ? t('dash.importPhaseSearch') : t('dash.importPhaseWrite', { done: importProgress.processed, total: importProgress.total })"
        />
        <p v-if="importResultText" class="mt-3 text-[12px] leading-[1.7] text-[#6E6E73]" role="status">{{ importResultText }}</p>
        <div class="mt-6 flex justify-end gap-2">
          <Button v-if="importing" variant="ghost" @click="cancelImport">{{ t('dash.cancelImport') }}</Button>
          <Button v-else variant="ghost" @click="importModalOpen = false">{{ t('common.close') }}</Button>
          <Button variant="default" :disabled="importing" @click="runImportBrowserHistory">
            {{ importing ? t('dash.importing') : t('dash.startImport') }}
          </Button>
        </div>
      </Card>
    </div>
  </div>
</template>
